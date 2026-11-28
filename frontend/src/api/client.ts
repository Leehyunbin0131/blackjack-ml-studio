import type {
  Action, Advice, ApiErrorBody, ArenaParams, BetAdvice, BetPolicy, ErrorCode, GameState, HealthResponse,
  JobStatus, ModelId, ModelsInfo, PipelineDefaults, PipelineParams, PipelineReport, StrategyMap,
} from "./types";

const BASE: string = import.meta.env.VITE_API_BASE ?? "";

export class ApiError extends Error {
  status: number;
  code: ErrorCode | "NETWORK_ERROR";
  details?: unknown;
  constructor(status: number, code: ErrorCode | "NETWORK_ERROR", message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function send(path: string, init?: { method?: string; body?: unknown }): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method: init?.method ?? "GET",
      headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "서버에 연결할 수 없습니다. 백엔드(127.0.0.1:8000)가 실행 중인지 확인하세요.");
  }
  if (!res.ok) {
    let body: Partial<ApiErrorBody> | null = null;
    try { body = (await res.json()) as ApiErrorBody; } catch { /* non-JSON error */ }
    const e = body?.error;
    throw new ApiError(res.status, e?.code ?? "INTERNAL_ERROR", e?.message ?? `요청 실패 (HTTP ${res.status})`, e?.details);
  }
  return res;
}

async function request<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  return (await (await send(path, init)).json()) as T;
}

/** version: `X-Bundle-Version` header ("" → null); undefined when the server did not send the header. */
export interface Versioned<T> { data: T; version: string | null | undefined }
async function versioned<T>(path: string): Promise<Versioned<T>> {
  const res = await send(path);
  const h = res.headers.get("X-Bundle-Version");
  return { data: (await res.json()) as T, version: h === null ? undefined : h || null };
}

const post = <T,>(path: string, body: unknown = {}) => request<T>(path, { method: "POST", body });

export const api = {
  health: () => request<HealthResponse>("/health"),
  models: () => versioned<ModelsInfo>("/models"),
  reloadModels: () => post<ModelsInfo>("/models/reload"),
  strategyMaps: (models?: ModelId[]) =>
    versioned<Partial<Record<ModelId, StrategyMap>>>(`/strategy/maps${models?.length ? `?models=${models.join(",")}` : ""}`),
  report: () => versioned<PipelineReport>("/report"),

  pipelineDefaults: () => request<PipelineDefaults>("/pipeline/defaults"),
  runPipeline: (params: Partial<PipelineParams>) => post<{ job_id: string }>("/pipeline/run", params),
  runArena: (params: ArenaParams) => post<{ job_id: string }>("/arena/run", params),
  currentJob: (kind: "pipeline" | "arena") => request<JobStatus | null>(`/jobs/current?kind=${kind}`),
  job: (id: string, logSince = 0) => request<JobStatus>(`/jobs/${id}?log_since=${logSince}`),
  cancelJob: (id: string) => post<JobStatus>(`/jobs/${id}/cancel`),

  createSession: () => post<GameState>("/game/sessions", {}),
  getSession: (sid: string) => request<GameState>(`/game/sessions/${sid}`),
  // Every mutation carries the revision the client last saw (required by the server: missing → 422, stale → 409).
  deal: (sid: string, bet: number, expected_revision: number) => post<GameState>(`/game/sessions/${sid}/deal`, { bet, expected_revision }),
  act: (sid: string, action: Action, source: "human" | "autopilot", expected_revision: number) =>
    post<GameState>(`/game/sessions/${sid}/${action}`, { source, expected_revision }),
  rebuy: (sid: string, expected_revision: number) => post<GameState>(`/game/sessions/${sid}/rebuy`, { expected_revision }),
  advice: (sid: string, model: ModelId) => request<Advice>(`/game/sessions/${sid}/advice?model=${model}`),
  betAdvice: (sid: string, baseBet: number, policy: BetPolicy) =>
    request<BetAdvice>(`/game/sessions/${sid}/bet-advice?base_bet=${baseBet}&policy=${policy}`),
};

export const isConflict = (e: unknown) => e instanceof ApiError && e.status === 409;
export const isBundleNotReady = (e: unknown) => e instanceof ApiError && e.code === "BUNDLE_NOT_READY";
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
