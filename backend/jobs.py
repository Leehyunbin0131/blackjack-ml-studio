"""Background jobs: staged progress, logs, cooperative cancellation. A Job doubles as the pipeline reporter."""
from __future__ import annotations

import copy
import threading
import time
import traceback
import uuid
from datetime import datetime, timezone

PIPELINE_STAGES = [
    ("optimal", "최적 전략 계산(몬테카를로)", .05), ("generate", "데이터 생성", .10),
    ("preprocess", "전처리(결측치·인코딩)", .05), ("scaling", "스케일러 비교", .07), ("pca", "PCA 차원 축소", .04),
    ("regression", "선형 회귀", .03), ("classifiers", "분류 모델 학습", .27), ("qlearning", "Q-러닝", .11),
    ("mlp", "PyTorch MLP", .16), ("betting", "동적 베팅 모델 학습", .07), ("evaluate", "평가·전략 맵", .04),
    ("deploy", "핫스왑 배포", .01)]
ARENA_STAGES = [("arena", "AI 아레나 대전", 1.0)]
TERMINAL = ("succeeded", "failed", "cancelled")


class Cancelled(Exception):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


class Job:
    def __init__(self, kind: str, params: dict, echo: bool = False):
        self.id, self.kind, self.params, self.echo = uuid.uuid4().hex[:12], kind, params, echo
        self.state, self.error, self.result, self.partial = "queued", None, None, None
        self.started_at = self.finished_at = None
        spec = PIPELINE_STAGES if kind == "pipeline" else ARENA_STAGES
        self.weights = {sid: w for sid, _, w in spec}
        self.stages = [{"id": sid, "label_ko": lab, "state": "pending", "seconds": None, "progress": 0.0}
                       for sid, lab, _ in spec]
        self.logs: list[dict] = []
        self.current: dict | None = None
        self._t0 = 0.0
        self.cancel_event = threading.Event()
        self.committing = False
        self.lock = threading.Lock()

    # ---- reporter API (called from the worker thread) ----
    def check(self) -> None:
        if self.cancel_event.is_set():
            raise Cancelled()

    # ---- cancel vs deploy: one synchronized commit boundary ----
    def begin_commit(self) -> None:
        """Worker: cross the point of no return. Raises Cancelled if a cancel won the race."""
        with self.lock:
            if self.cancel_event.is_set():
                raise Cancelled()
            self.committing = True

    def request_cancel(self) -> bool:
        """Client: True if the cancel was accepted; False once deployment is committing or the job ended."""
        with self.lock:
            if self.committing or self.state in TERMINAL:
                return False
            self.cancel_event.set()
            return True

    def log(self, msg: str, level: str = "info") -> None:
        with self.lock:
            self.logs.append({"seq": len(self.logs), "t": _now(), "level": level, "msg": msg})
        if self.echo:
            print(f"  {'!' if level != 'info' else ' '} {msg}", flush=True)

    def stage(self, sid: str) -> None:
        self.check()
        with self.lock:
            self._close_stage("done")
            self.current = next(s for s in self.stages if s["id"] == sid)
            self.current.update(state="running", progress=0.0)
            self._t0 = time.perf_counter()
        if self.echo:
            print(f"[{self.progress * 100:5.1f}%] ▶ {self.current['label_ko']} ({sid})", flush=True)
        self.log(f"단계 시작: {self.current['label_ko']}")

    def set_progress(self, frac: float) -> None:
        with self.lock:
            if self.current:
                self.current["progress"] = float(min(max(frac, 0.0), 1.0))

    def set_partial(self, partial) -> None:
        with self.lock:
            self.partial = partial

    def _close_stage(self, state: str) -> None:
        if self.current and self.current["state"] == "running":
            self.current.update(state=state, seconds=round(time.perf_counter() - self._t0, 3),
                                progress=1.0 if state == "done" else self.current["progress"])

    def durations(self) -> dict:
        return {s["id"]: s["seconds"] for s in self.stages if s["seconds"] is not None}

    @property
    def progress(self) -> float:
        p = sum(self.weights[s["id"]] * (1.0 if s["state"] == "done" else s["progress"] if s["state"] == "running" else 0.0)
                for s in self.stages)
        return min(1.0, p)

    def finish(self, state: str, result=None, error: str | None = None) -> None:
        with self.lock:
            self._close_stage("done" if state == "succeeded" else "failed")
            for s in self.stages:
                if s["state"] == "pending":
                    s["state"] = "skipped" if state != "succeeded" else "done"
            self.state, self.result, self.error, self.finished_at = state, result, error, _now()

    def snapshot(self, log_since: int = 0) -> dict:
        with self.lock:
            cur = self.current if self.state == "running" else None
            return copy.deepcopy({
                "job_id": self.id, "kind": self.kind, "state": self.state, "progress": round(self.progress, 4),
                "stage": cur["id"] if cur else None, "stage_label_ko": cur["label_ko"] if cur else None,
                "stages": self.stages, "logs": self.logs[max(0, log_since):], "log_next": len(self.logs),
                "started_at": self.started_at, "finished_at": self.finished_at, "error": self.error,
                "params": self.params, "partial": self.partial, "result": self.result})


class JobBusy(Exception):
    pass


class JobManager:
    """One running job per kind; each in a daemon thread. Keeps the latest MAX_TERMINAL finished jobs per kind."""
    MAX_TERMINAL = 30

    def __init__(self):
        self._lock = threading.Lock()
        self.jobs: dict[str, Job] = {}
        self.latest: dict[str, Job] = {}

    def start(self, kind: str, params: dict, target) -> Job:
        with self._lock:
            cur = self.latest.get(kind)
            if cur and cur.state not in TERMINAL:
                raise JobBusy(cur.id)
            job = Job(kind, params)
            self.jobs[job.id] = self.latest[kind] = job
        threading.Thread(target=self._run, args=(job, target), daemon=True, name=f"job-{kind}").start()
        return job

    def _run(self, job: Job, target) -> None:
        job.state, job.started_at = "running", _now()
        try:
            result = target(job)
            job.finish("succeeded", result)
        except Cancelled:
            job.log("사용자 요청으로 작업이 취소되었습니다", "warn")
            job.finish("cancelled")
        except Exception as e:  # noqa: BLE001
            job.log(f"작업 실패: {e}\n{traceback.format_exc(limit=5)}", "error")
            job.finish("failed", error=str(e))
        self._prune(job.kind)

    def _prune(self, kind: str) -> None:
        """Drop the oldest finished jobs of a kind beyond MAX_TERMINAL; the current job is always kept."""
        with self._lock:
            cur = self.latest.get(kind)
            done = [j for j in self.jobs.values() if j.kind == kind and j.state in TERMINAL and j is not cur]
            keep = self.MAX_TERMINAL - (cur is not None and cur.state in TERMINAL)
            for j in done[:max(0, len(done) - keep)]:
                del self.jobs[j.id]

    def get(self, job_id: str) -> Job | None:
        return self.jobs.get(job_id)

    def current(self, kind: str) -> Job | None:
        return self.latest.get(kind)
