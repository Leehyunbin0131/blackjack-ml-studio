"""FastAPI app: REST routes, unified ApiErrorBody, CORS, static frontend/dist. Run with workers=1."""
from __future__ import annotations

import functools
import platform
from pathlib import Path
from typing import Literal, Optional

import sklearn
from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict
from starlette.exceptions import HTTPException as StarletteHTTPException

from .arena import ArenaParams, run_arena
from .game import ApiError, SessionStore
from .jobs import JobBusy, JobManager
from .models import COLOR, KIND, MODEL_IDS, NAME_KO
from .pipeline import BOUNDS, PipelineParams, run_pipeline
from .registry import ARTIFACTS, ROOT, Registry, to_jsonable

DIST = ROOT / "frontend" / "dist"


def J(obj, status: int = 200, headers: dict | None = None) -> JSONResponse:
    return JSONResponse(to_jsonable(obj), status_code=status, headers=headers)


def JV(obj, pol) -> JSONResponse:
    """Response tagged with the bundle generation it was built from (atomic client refresh)."""
    return J(obj, headers={"X-Bundle-Version": pol.version or ""})


def err(status: int, code: str, message: str, details=None) -> JSONResponse:
    body = {"code": code, "message": message}
    if details is not None:
        body["details"] = details
    return J({"error": body}, status)


@functools.cache
def system_info() -> dict:
    info = {"python": platform.python_version(), "sklearn": sklearn.__version__, "torch": None,
            "cuda_available": False, "cuda_device_name": None, "cuda_version": None}
    try:
        import torch
        info.update(torch=torch.__version__, cuda_version=torch.version.cuda, cuda_available=torch.cuda.is_available())
        if info["cuda_available"]:
            info["cuda_device_name"] = torch.cuda.get_device_name(0)
    except Exception:  # noqa: BLE001
        pass
    return info


class RevisionBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int  # required: session revision the client acted on; missing/null -> 422, stale -> 409


class DealBody(RevisionBody):
    bet: float


class ActionBody(RevisionBody):
    source: Literal["human", "autopilot"] = "human"


def create_app(artifacts_dir: Path = ARTIFACTS, dist_dir: Path = DIST, autoload: bool = True) -> FastAPI:
    app = FastAPI(title="Blackjack ML Lab API", version="3.0")
    registry, store, jobs = Registry(artifacts_dir, autoload), SessionStore(), JobManager()
    app.state.registry, app.state.store, app.state.jobs = registry, store, jobs
    app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
                       allow_methods=["*"], allow_headers=["*"], expose_headers=["X-Bundle-Version"])

    # ---------------------------------------------------------------- errors
    @app.exception_handler(ApiError)
    async def _api_error(_: Request, e: ApiError):
        return err(e.status, e.code, e.message, e.details)

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, e: RequestValidationError):
        details = [{"loc": list(x.get("loc", [])), "msg": str(x.get("msg")), "type": str(x.get("type"))} for x in e.errors()]
        return err(422, "VALIDATION_ERROR", "요청 값이 올바르지 않습니다", details)

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, e: StarletteHTTPException):
        msg = "요청한 경로를 찾을 수 없습니다" if e.status_code == 404 else str(e.detail)
        return err(e.status_code, "INTERNAL_ERROR" if e.status_code >= 500 else "VALIDATION_ERROR", msg)

    @app.exception_handler(Exception)
    async def _internal(_: Request, e: Exception):
        return err(500, "INTERNAL_ERROR", f"서버 내부 오류: {e}")

    # ---------------------------------------------------------------- system & models
    def models_info(pol) -> dict:
        b = pol.bundle
        rep = b.report if b is not None else {}
        acc = {c["model_id"]: c["accuracy"] for c in rep.get("classifiers", []) + rep.get("baselines", [])}
        avail = pol.available()
        return {"bundle_version": pol.version, "trained_at": b.trained_at if b is not None else None,
                "device": b.device_info if b is not None else None, "system": system_info(),
                "models": [{"id": m, "name_ko": NAME_KO[m], "kind": KIND[m], "available": m in avail,
                            "test_accuracy": acc.get(m),
                            "agreement_with_optimal": pol.strategy_map(m)["agreement_with_optimal"] if m in avail else None,
                            "color": COLOR[m]} for m in MODEL_IDS]}

    @app.get("/api/health")
    def health():
        return J({"status": "ok", "bundle_version": registry.get().version, "system": system_info()})

    @app.get("/api/models")
    def get_models():
        pol = registry.get()
        return JV(models_info(pol), pol)

    @app.post("/api/models/reload")
    def reload_models():
        if not registry.load():
            raise ApiError(404, "BUNDLE_NOT_READY", "저장된 번들이 없습니다. 먼저 파이프라인을 실행하세요")
        return J(models_info(registry.get()))

    @app.get("/api/strategy/maps")
    def strategy_maps(models: Optional[str] = None):
        pol = registry.get()
        want = [m.strip() for m in models.split(",") if m.strip()] if models else pol.available()
        bad = [m for m in want if m not in pol.available()]
        if bad:
            raise ApiError(400, "MODEL_UNAVAILABLE", f"사용할 수 없는 모델: {', '.join(bad)}", {"models": bad})
        return JV({m: pol.strategy_map(m) for m in want}, pol)

    @app.get("/api/report")
    def report():
        pol = registry.get()
        if pol.bundle is None:
            raise ApiError(404, "BUNDLE_NOT_READY", "학습된 번들이 없습니다. 파이프라인을 먼저 실행하세요")
        return JV(pol.bundle.report, pol)

    # ---------------------------------------------------------------- pipeline / arena jobs
    @app.get("/api/pipeline/defaults")
    def pipeline_defaults():
        return J({"defaults": PipelineParams().model_dump(), "bounds": BOUNDS})

    @app.post("/api/pipeline/run", status_code=202)
    def pipeline_run(params: Optional[PipelineParams] = None):
        params = params or PipelineParams()
        target = lambda job: run_pipeline(params, job, registry.dir, publish=registry.publish)[1]
        try:
            job = jobs.start("pipeline", params.model_dump(), target)
        except JobBusy as e:
            raise ApiError(409, "JOB_RUNNING", "이미 파이프라인 작업이 실행 중입니다", {"job_id": str(e)}) from e
        return J({"job_id": job.id}, 202)

    @app.post("/api/arena/run", status_code=202)
    def arena_run(params: Optional[ArenaParams] = None):
        params = params or ArenaParams()
        pol = registry.get()  # snapshot: hot-swaps mid-run do not affect the race
        bad = [m for m in params.models if m not in pol.available()]
        if bad:
            raise ApiError(400, "MODEL_UNAVAILABLE", f"사용할 수 없는 모델: {', '.join(bad)}", {"models": bad})
        try:
            job = jobs.start("arena", params.model_dump(), lambda j: run_arena(params, pol, j))
        except JobBusy as e:
            raise ApiError(409, "JOB_RUNNING", "이미 아레나 작업이 실행 중입니다", {"job_id": str(e)}) from e
        return J({"job_id": job.id}, 202)

    @app.get("/api/jobs/current")
    def job_current(kind: Literal["pipeline", "arena"] = "pipeline"):
        job = jobs.current(kind)
        return J(job.snapshot() if job else None)

    def _job(job_id: str):
        job = jobs.get(job_id)
        if job is None:
            raise ApiError(404, "JOB_NOT_FOUND", "작업을 찾을 수 없습니다")
        return job

    @app.get("/api/jobs/{job_id}")
    def job_status(job_id: str, log_since: int = Query(0, ge=0)):
        return J(_job(job_id).snapshot(log_since))

    @app.post("/api/jobs/{job_id}/cancel")
    def job_cancel(job_id: str):
        job = _job(job_id)
        accepted = job.request_cancel()  # False once deployment is committing (or the job already ended)
        snap = job.snapshot()
        return J({**snap, "cancel_accepted": accepted,
                  "already_committing": bool(job.committing and snap["state"] == "running")})

    # ---------------------------------------------------------------- game
    @app.post("/api/game/sessions")
    def create_session(body: Optional[dict] = None):
        return J(store.create().state())

    @app.get("/api/game/sessions/{sid}")
    def get_session(sid: str):
        s = store.get(sid)
        with s.lock:  # consistent snapshot: never observe a half-applied mutation
            return J(s.state())

    @app.post("/api/game/sessions/{sid}/deal")
    def deal(sid: str, body: DealBody):
        s = store.get(sid)
        with s.lock:
            s.check_revision(body.expected_revision)
            return J(s.state(s.deal(body.bet)))

    def _act(sid: str, action: str, body: ActionBody):
        s = store.get(sid)
        with s.lock:
            s.check_revision(body.expected_revision)
            ev = s.act(action, body.source, registry.get().optimal)
            return J(s.state(ev))

    @app.post("/api/game/sessions/{sid}/hit")
    def hit(sid: str, body: ActionBody):
        return _act(sid, "hit", body)

    @app.post("/api/game/sessions/{sid}/stand")
    def stand(sid: str, body: ActionBody):
        return _act(sid, "stand", body)

    @app.post("/api/game/sessions/{sid}/double")
    def double(sid: str, body: ActionBody):
        return _act(sid, "double", body)

    @app.post("/api/game/sessions/{sid}/rebuy")
    def rebuy(sid: str, body: RevisionBody):
        s = store.get(sid)
        with s.lock:
            s.check_revision(body.expected_revision)
            s.rebuy()
            return J(s.state())

    @app.get("/api/game/sessions/{sid}/advice")
    def advice(sid: str, model: str = "optimal"):
        s = store.get(sid)
        with s.lock:
            return J(s.advice(registry.get(), model))

    @app.get("/api/game/sessions/{sid}/bet-advice")
    def bet_advice(sid: str, base_bet: int = Query(10, ge=10, le=5000),
                   policy: Literal["flat", "ml_kelly", "q_bet"] = "ml_kelly"):
        s = store.get(sid)
        with s.lock:
            return J(s.bet_advice(registry.get(), policy, base_bet))

    # ---------------------------------------------------------------- static frontend (registered last)
    dist = Path(dist_dir)
    if (dist / "index.html").exists():
        if (dist / "assets").is_dir():
            app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")
        root = dist.resolve()

        @app.get("/{path:path}", include_in_schema=False)
        def spa(path: str):
            if path.startswith("api/") or path == "api":
                raise ApiError(404, "VALIDATION_ERROR", "요청한 API 경로를 찾을 수 없습니다")
            f = (root / path).resolve()
            if path and f.is_file() and f.is_relative_to(root):
                return FileResponse(f)
            return FileResponse(root / "index.html")

    return app


app = create_app()
