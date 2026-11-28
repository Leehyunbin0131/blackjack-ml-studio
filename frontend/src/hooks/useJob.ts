import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, errMsg } from "../api/client";
import type { JobLog, JobStatus } from "../api/types";

export const isTerminal = (s: JobStatus["state"]) => s === "succeeded" || s === "failed" || s === "cancelled";

/** Korean notice when POST /jobs/{id}/cancel did not take effect; null when the cancel was accepted. */
export const cancelNotice = (j: JobStatus): string | null =>
  isTerminal(j.state) && j.cancel_accepted === false ? "작업이 이미 종료되어 취소가 적용되지 않았습니다."
    : j.already_committing ? (j.kind === "arena"
      ? "이미 결과 집계 단계에 진입하여 취소가 적용되지 않았습니다."
      : "이미 최종 배포 단계에 진입하여 취소가 적용되지 않았습니다.")
    : j.cancel_accepted === false ? "작업이 이미 종료되어 취소가 적용되지 않았습니다."
    : null;

const POLL_MS = 500;
const MAX_BACKOFF_MS = 5000;

/**
 * Polls /api/jobs/{id} every 500 ms, accumulating logs via log_since; stops on a terminal state or a permanent
 * 404 (job unknown, e.g. after a backend restart) — which also clears `job`, so callers stop showing "running". Transient failures back off 500 → 1000 → 2000 … ≤ 5 s.
 */
export function useJob(jobId: string | null, onDone?: (job: JobStatus) => void) {
  const [job, setJob] = useState<JobStatus | null>(null);
  const [logs, setLogs] = useState<JobLog[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  // Reset during render (not in the effect) so a previous terminal job never shows for a new jobId, even for one frame.
  const [forId, setForId] = useState(jobId);
  if (forId !== jobId) { setForId(jobId); setJob(null); setLogs([]); setError(null); setGone(false); }
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const jobIdRef = useRef(jobId);
  jobIdRef.current = jobId;
  // Tracks the jobId that has already reached a terminal state (via polling or cancel response) so stale in-flight GETs cannot revive it.
  const terminalForRef = useRef<string | null>(null);
  const timerRef = useRef<number | undefined>(undefined);

  const finishJob = useCallback((j: JobStatus) => {
    if (terminalForRef.current === j.job_id) return;
    terminalForRef.current = j.job_id;
    window.clearTimeout(timerRef.current);
    timerRef.current = undefined;
    setJob(j);
    setError(null);
    doneRef.current?.(j);
  }, []);

  /** Applies an authoritative status returned by POST /jobs/{id}/cancel immediately. */
  const applyStatus = useCallback((j: JobStatus) => {
    if (!j || j.job_id !== jobIdRef.current) return;
    if (isTerminal(j.state)) {
      finishJob(j);
    } else if (terminalForRef.current !== j.job_id) {
      setJob((prev) => (prev && isTerminal(prev.state) ? prev : j));
    }
  }, [finishJob]);

  useEffect(() => {
    if (!jobId) return;
    if (terminalForRef.current !== jobId) terminalForRef.current = null;
    let cancelled = false;
    let since = 0;
    let failures = 0;
    const tick = async () => {
      try {
        const j = await api.job(jobId, since);
        if (cancelled || terminalForRef.current === jobId) return;
        failures = 0;
        since = j.log_next;
        if (j.logs.length) setLogs((prev) => {
          const seen = prev.length ? prev[prev.length - 1].seq : -1;
          const fresh = j.logs.filter((l) => l.seq > seen);
          return fresh.length ? [...prev, ...fresh].slice(-2000) : prev;
        });
        if (isTerminal(j.state)) { finishJob(j); return; }
        setJob(j);
        setError(null);
      } catch (e) {
        if (cancelled || terminalForRef.current === jobId) return;
        if (e instanceof ApiError && (e.status === 404 || e.code === "JOB_NOT_FOUND")) {
          setJob(null);
          setGone(true);
          setError("진행 중이던 작업을 찾을 수 없습니다 (서버 재시작 또는 만료)");
          return;
        }
        setError(errMsg(e));
        failures++;
      }
      if (cancelled || terminalForRef.current === jobId) return;
      timerRef.current = window.setTimeout(tick, failures ? Math.min(MAX_BACKOFF_MS, POLL_MS * 2 ** (failures - 1)) : POLL_MS);
    };
    void tick();
    return () => { cancelled = true; window.clearTimeout(timerRef.current); timerRef.current = undefined; };
  }, [jobId, finishJob]);

  /** True from the moment a jobId is set until its job is terminal or confirmed gone (404) — including before the first status arrives. */
  const active = !!jobId && !gone && (!job || !isTerminal(job.state));
  return { job, logs, error, active, applyStatus };
}
