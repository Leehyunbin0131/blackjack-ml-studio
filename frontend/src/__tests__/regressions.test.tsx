// Regression tests for the frontend findings of adversarial review #1 (findings #1, #9, #19, #20, #21, #23)
// and fix cycle 2 (#6, #16, #17, #18, #19, #23 — see the "fix cycle 2" block at the bottom; #15 is the typed fixture).
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { StrictMode, useEffect, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import App from "../App";
import type { Action, Advice, BetAdvice, GameState, JobStatus, ModelId, ModelsInfo } from "../api/types";
import { AnalyticsDashboard } from "../components/analytics/AnalyticsDashboard";
import { Scatter3D, type Scatter3DData } from "../components/analytics/Scatter3D";
import { AIArena } from "../components/arena/AIArena";
import { PipelineLab } from "../components/lab/PipelineLab";
import { ModelsProvider, useModels } from "../context/ModelsContext";
import { useGameSession } from "../hooks/useGameSession";
import { useHotkeys } from "../hooks/useHotkeys";
import { useJob } from "../hooks/useJob";
import { report } from "./fixtures/report-empty-bucket"; // typed PipelineReport: tsc validates the fixture itself

// ---------- three.js: a controllable WebGLRenderer (jsdom has no WebGL) ----------
const gl = vi.hoisted(() => ({ fail: false, created: 0, disposed: 0 }));
vi.mock("three", async (importOriginal) => {
  const THREE = await importOriginal<typeof import("three")>();
  class FakeWebGLRenderer {
    domElement = document.createElement("canvas");
    constructor() {
      if (gl.fail) throw new Error("Error creating WebGL context.");
      gl.created++;
    }
    setPixelRatio() {}
    setSize() {}
    render() {}
    dispose() { gl.disposed++; }
    forceContextLoss() {}
  }
  return { ...THREE, WebGLRenderer: FakeWebGLRenderer };
});

// ---------- fixtures ----------
const VERSION = report.bundle_version;
const IDS: ModelId[] = ["random", "simple17", "optimal", "logistic", "knn", "svc", "rf"];
const system = { python: "3.12", sklearn: "1.7" };
const modelsInfo: ModelsInfo = {
  bundle_version: VERSION, trained_at: report.trained_at, system,
  models: IDS.map((id) => ({ id, name_ko: id, kind: "baseline", available: true, test_accuracy: null, agreement_with_optimal: null, color: "#fff" })),
};
const emptyHand = { cards: [], total: 0, soft: false, blackjack: false, busted: false };
const gameState = (over: Partial<GameState> = {}): GameState => ({
  session_id: "s1", revision: 0, phase: "betting", round: 0, bankroll: 1000, bet: 0, last_bet: 0, min_bet: 10, max_bet: 500,
  doubled: false, player: emptyHand, dealer: emptyHand, outcome: null, net: 0, allowed_actions: ["deal"], can_rebuy: false,
  shoe: { decks: 6, total_cards: 312, remaining: 312, dealt: 0, cut_index: 234, penetration: 0, cut_card_reached: false, running_count: 0, true_count: 0, decks_remaining: 6 },
  stats: { hands: 0, wins: 0, losses: 0, pushes: 0, blackjacks: 0, busts: 0, net: 0, peak_bankroll: 1000, win_streak: 0, best_streak: 0, rebuys: 0, human_decisions: 0, optimal_agreements: 0, agreement_rate: null },
  history: [], events: [], ...over,
});
const betAdvice = (base: number): BetAdvice => ({
  bundle_version: VERSION, policy: "ml_kelly", base_bet: base, shoe_true_count: 0, decks_remaining: 6, penetration: 0, predicted_edge: -0.005,
  recommended_multiplier: 1, recommended_bet: base, ml_kelly: { multiplier: 1, bet: base, predicted_edge: -0.005 },
  reason_ko: "테스트",
});

// ---------- fetch mock ----------
type Route = (url: URL, method: string) => unknown | Promise<unknown>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "X-Bundle-Version": VERSION } });
const notFound = (code: string) => json({ error: { code, message: "없음" } }, 404);

/** Default backend for a full App mount; `override` may answer first (return undefined to fall through). */
function mockBackend(override?: Route) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    const o = await override?.(url, method);
    if (o instanceof Response) return o;
    if (o !== undefined) return json(o);
    const p = url.pathname;
    if (p === "/api/models") return json(modelsInfo);
    if (p === "/api/report") return json(report);
    if (p === "/api/strategy/maps") return json({});
    if (p === "/api/jobs/current") return json(null);
    if (p === "/api/game/sessions" && method === "POST") return json(gameState());
    if (p.endsWith("/bet-advice")) return json(betAdvice(Number(url.searchParams.get("base_bet"))));
    return notFound("INTERNAL_ERROR");
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe("#1 empty true-count bucket", () => {
  it("mounts the whole app with a null mean_ev / win_rate bucket and renders dashes", async () => {
    const fetchMock = mockBackend();
    render(<StrictMode><App /></StrictMode>);
    // Analytics is mounted (hidden) behind the table, so this is exactly the path that used to unmount everything.
    const cell = await screen.findByText("+5", { selector: "td" });
    const row = cell.closest("tr")!;
    expect(within(row).getAllByText("—")).toHaveLength(2); // empirical EV and win rate
    expect(within(row).getByText("0")).toBeInTheDocument(); // n_hands
    expect(screen.getByText("ROYAL 21 · ML")).toBeInTheDocument();
    expect(await screen.findByText("추천 베팅 적용")).toBeInTheDocument(); // casino table still alive
    expect(screen.getByText("ML 켈리 추천 베팅액")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input]) => {
      const url = new URL(String(input), "http://localhost");
      return url.pathname.endsWith("/bet-advice") && url.searchParams.get("policy") === "ml_kelly";
    })).toBe(true);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument(); // no panel boundary tripped
  });
});

describe("#9 Scatter3D WebGL", () => {
  const data: Scatter3DData = { kind: "points", axes: ["x", "y", "z"], points: [{ x: 0, y: 0, z: 0, color: "#fff", tip: "p" }, { x: 1, y: 1, z: 1, color: "#000", tip: "q" }] };
  const stub2d = () => {
    const ctx = { measureText: () => ({ width: 40 }), fillText() {}, beginPath() {}, arc() {}, fill() {}, createRadialGradient: () => ({ addColorStop() {} }) };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ctx) as unknown as HTMLCanvasElement["getContext"]);
  };

  it("does not create a WebGL context while the panel has never been visible", () => {
    gl.fail = false; gl.created = 0; gl.disposed = 0;
    render(<Scatter3D data={data} active={false} />);
    expect(gl.created).toBe(0);
  });

  it("renders a Korean fallback instead of crashing when WebGLRenderer throws", () => {
    gl.fail = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    render(<StrictMode><main><h1>페이지</h1><Scatter3D data={data} active /></main></StrictMode>);
    expect(screen.getByText(/WebGL을 사용할 수 없어 3D 시각화를 표시할 수 없습니다/)).toBeInTheDocument();
    expect(screen.getByText(/2D 차트와 다른 분석 지표는 계속 이용할 수 있습니다/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "페이지" })).toBeInTheDocument();
    gl.fail = false;
  });

  it("disposes every renderer across a StrictMode mount/unmount cycle", () => {
    gl.fail = false; gl.created = 0; gl.disposed = 0;
    stub2d();
    const { container, unmount } = render(<StrictMode><Scatter3D data={data} active /></StrictMode>);
    expect(gl.created).toBe(2); // StrictMode: mount → cleanup → mount
    expect(gl.disposed).toBe(1);
    expect(container.querySelectorAll("canvas")).toHaveLength(1); // the first canvas was removed
    expect(screen.queryByText(/WebGL을 사용할 수 없어/)).not.toBeInTheDocument();
    unmount();
    expect(gl.disposed).toBe(gl.created);
    expect(container.querySelectorAll("canvas")).toHaveLength(0);
  });
});

describe("#21 hotkeys", () => {
  function Harness({ onDeal }: { onDeal: () => void }) {
    useHotkeys({ Space: onDeal });
    return <button type="button">음소거</button>;
  }

  it("does not fire Space when a button has focus, but does from the table background", () => {
    const onDeal = vi.fn();
    render(<Harness onDeal={onDeal} />);
    const btn = screen.getByRole("button", { name: "음소거" });
    btn.focus();
    const ev = new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true, cancelable: true });
    btn.dispatchEvent(ev);
    expect(onDeal).not.toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(false); // native button activation is preserved
    btn.blur();
    fireEvent.keyDown(document.body, { code: "Space", key: " " });
    expect(onDeal).toHaveBeenCalledTimes(1);
  });
});

describe("#19 StrictMode session init", () => {
  it("issues exactly one POST /api/game/sessions with empty localStorage", async () => {
    localStorage.clear();
    const gate = deferred<void>();
    const fetchMock = mockBackend(async (url, method) => {
      if (url.pathname === "/api/game/sessions" && method === "POST") { await gate.promise; return gameState({ session_id: "only-one" }); }
      return undefined;
    });
    // A real component under <StrictMode> (renderHook's wrapper does not double-invoke effects).
    function Probe() { const { state } = useGameSession(); return <p>{state?.session_id ?? "loading"}</p>; }
    let effectRuns = 0;
    function CountEffects({ children }: { children: ReactNode }) { useEffect(() => { effectRuns++; }, []); return children; }
    render(<StrictMode><CountEffects><Probe /></CountEffects></StrictMode>);
    expect(effectRuns).toBe(2); // StrictMode really did mount → unmount → mount
    await act(async () => { gate.resolve(); });
    expect(await screen.findByText("only-one")).toBeInTheDocument();
    const posts = fetchMock.mock.calls.filter(([u, init]) => String(u).endsWith("/api/game/sessions") && init?.method === "POST");
    expect(posts).toHaveLength(1);
    expect(localStorage.getItem("bj_session_id")).toBe("only-one");
  });
});

describe("#20 stale bet recommendation", () => {
  it("disables 추천 베팅 적용 until advice for the new unit arrives", async () => {
    const slow = deferred<void>();
    mockBackend(async (url) => {
      if (url.pathname.endsWith("/bet-advice") && url.searchParams.get("base_bet") === "100") { await slow.promise; return betAdvice(100); }
      return undefined;
    });
    render(<App />);
    const apply = await screen.findByRole("button", { name: /추천 베팅 적용/ });
    await waitFor(() => expect(apply).toBeEnabled());
    const unit = screen.getAllByRole("button", { name: "$100" }).find((b) => b.parentElement?.textContent?.includes("$25"))!;
    fireEvent.click(unit);
    await waitFor(() => expect(screen.getByRole("button", { name: /추천 베팅 적용/ })).toBeDisabled());
    await act(async () => { slow.resolve(); });
    await waitFor(() => expect(screen.getByRole("button", { name: /추천 베팅 적용/ })).toBeEnabled());
  });
});

describe("#23 job polling", () => {
  it("stops polling immediately on 404 JOB_NOT_FOUND", async () => {
    const fetchMock = vi.fn(async () => notFound("JOB_NOT_FOUND"));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useJob("gone"));
    await waitFor(() => expect(result.current.error).toMatch(/진행 중이던 작업을 찾을 수 없습니다/));
    expect(result.current.job).toBeNull();
    await act(() => new Promise((r) => setTimeout(r, 1200))); // > 2 normal 500 ms poll intervals
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// ======================================= fix cycle 2 =======================================
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const jsonV = (body: unknown, v: string, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "X-Bundle-Version": v } });
const apiError = (status: number, code: string) => json({ error: { code, message: "거부되었습니다" } }, status);
const card = (id: string, rank: "10" | "2" | "K") => ({ id, hidden: false as const, rank, suit: "S" as const });
const playerTurn = (over: Partial<GameState> = {}) => gameState({
  phase: "player_turn", round: 1, bet: 10, last_bet: 10, bankroll: 990, allowed_actions: ["hit", "stand"],
  player: { cards: [card("p1", "10"), card("p2", "2")], total: 12, soft: false, blackjack: false, busted: false },
  dealer: { cards: [card("d1", "K"), { id: "d2", hidden: true }], total: 10, soft: false, blackjack: false, busted: false },
  ...over,
});
const adviceFor = (v: string | null, action: Action = "hit"): Advice => ({
  bundle_version: v, can_double: false,
  state: { player_total: 12, soft: false, dealer_up: 10, num_cards: 2, true_count: 0 },
  optimal: { action, ev_stand: -0.54, ev_hit: -0.47, ev_double: null, p_win_stand: 0.21 },
  selected: "optimal",
  models: [{ model_id: "optimal", name_ko: "최적 전략", action, p_stand: 0.1, p_hit: 0.9, p_double: 0, confidence: 0.9, latency_ms: 0.1 }],
  consensus: null,
  matrix_cell: { hand_type: "hard", row_total: 12, col_up: 10 },
});
const jobStatus = (kind: "pipeline" | "arena", state: JobStatus["state"], over: Partial<JobStatus> = {}): JobStatus => ({
  job_id: "j1", kind, state, progress: 0.3, stage: null, stage_label_ko: null, stages: [], logs: [], log_next: 0,
  started_at: null, finished_at: null, error: null, params: report.params, partial: null, result: null, ...over,
});
const posts = (fetchMock: ReturnType<typeof mockBackend>, suffix: string) =>
  fetchMock.mock.calls.filter(([u, init]) => new URL(String(u), "http://localhost").pathname.endsWith(suffix) && init?.method === "POST");
const startAutopilotAt4x = () => {
  fireEvent.change(screen.getByLabelText(/진행 속도/), { target: { value: "4" } });
  fireEvent.click(screen.getByRole("button", { name: "시작" }));
  expect(screen.getByRole("button", { name: "중지" })).toBeInTheDocument();
};

describe("#16 autopilot stops on a rejected mutation (no retry loop)", () => {
  it("flat autopilot at 4x: Deal rejected after 40 ms → exactly one POST, autopilot OFF", async () => {
    const fetchMock = mockBackend(async (url, method) => {
      if (url.pathname.endsWith("/deal") && method === "POST") { await sleep(40); return apiError(400, "INVALID_BET"); }
      return undefined;
    });
    render(<App />);
    await screen.findByText("추천 베팅 적용");
    startAutopilotAt4x();
    await waitFor(() => expect(posts(fetchMock, "/deal")).toHaveLength(1));
    await act(() => sleep(1200)); // ≈ 5 loop periods at 4x (850 ms / 4)
    expect(posts(fetchMock, "/deal")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "시작" })).toBeInTheDocument();
    expect(screen.getByText(/딜 요청이 실패하여 오토파일럿을 중지했습니다/)).toBeInTheDocument();
    // #6: the mutation carried the revision it acted on
    expect(JSON.parse(String(posts(fetchMock, "/deal")[0][1]?.body))).toEqual({ bet: 10, expected_revision: 0 });
  });

  it("autopilot in a hand: Hit rejected after 40 ms → exactly one POST, autopilot OFF", async () => {
    const fetchMock = mockBackend(async (url, method) => {
      if (url.pathname === "/api/game/sessions" && method === "POST") return playerTurn({ revision: 3 });
      if (url.pathname.endsWith("/advice")) return adviceFor(VERSION, "hit");
      if (url.pathname.endsWith("/hit") && method === "POST") { await sleep(40); return apiError(400, "INVALID_ACTION"); }
      return undefined;
    });
    render(<App />);
    await screen.findByText("최적 전략 추천");
    startAutopilotAt4x();
    await waitFor(() => expect(posts(fetchMock, "/hit")).toHaveLength(1));
    await act(() => sleep(1200));
    expect(posts(fetchMock, "/hit")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "시작" })).toBeInTheDocument();
    expect(screen.getByText(/행동 요청이 거부되어 오토파일럿을 중지했습니다/)).toBeInTheDocument();
    expect(JSON.parse(String(posts(fetchMock, "/hit")[0][1]?.body))).toEqual({ source: "autopilot", expected_revision: 3 });
  });
});

describe("#17 bundle generations", () => {
  it("a version noted during the initial in-flight fetch triggers a follow-up and commits it", async () => {
    const gate = deferred<void>();
    let modelsCalls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const p = new URL(String(input), "http://localhost").pathname;
      if (p === "/api/models") {
        const n = ++modelsCalls;
        const v = n === 1 ? "A" : "B";
        if (n === 1) await gate.promise;
        return jsonV({ ...modelsInfo, bundle_version: v }, v);
      }
      const v = modelsCalls <= 1 ? "A" : "B";
      if (p === "/api/report") return jsonV({ ...report, bundle_version: v }, v);
      return jsonV({}, v); // strategy maps
    }));
    let note: (v: string | null | undefined) => void = () => {};
    function Probe() { const m = useModels(); note = m.noteBundleVersion; return <p data-testid="ver">{m.bundleVersion ?? "none"}</p>; }
    render(<ModelsProvider activeTab="table" goTab={() => {}}><Probe /></ModelsProvider>);
    act(() => note("B")); // e.g. an advice response from the new generation, before anything has committed
    await act(async () => { gate.resolve(); });
    await waitFor(() => expect(screen.getByTestId("ver")).toHaveTextContent("B"));
    expect(modelsCalls).toBe(2);
  });

  it("withholds advice answered by another generation and refreshes the bundle", async () => {
    const gate = deferred<void>();
    let modelsCalls = 0;
    mockBackend(async (url, method) => {
      const p = url.pathname;
      if (p === "/api/models") {
        const n = ++modelsCalls;
        const v = n === 1 ? "A" : "B";
        if (n === 2) await gate.promise;
        return jsonV({ ...modelsInfo, bundle_version: v }, v);
      }
      const v = modelsCalls <= 1 ? "A" : "B";
      if (p === "/api/report") return jsonV({ ...report, bundle_version: v }, v);
      if (p === "/api/strategy/maps") return jsonV({}, v);
      if (p === "/api/game/sessions" && method === "POST") return playerTurn();
      if (p.endsWith("/advice")) return adviceFor("B"); // the server already serves bundle B
      return undefined;
    });
    render(<App />);
    await waitFor(() => expect(modelsCalls).toBe(2)); // the mismatched advice asked for a refresh
    await act(() => sleep(150));
    expect(screen.queryByText("최적 전략 추천")).not.toBeInTheDocument(); // never shown under generation A
    expect(screen.getByText("모델 추론 중…")).toBeInTheDocument();
    await act(async () => { gate.resolve(); });
    expect(await screen.findByText("최적 전략 추천")).toBeInTheDocument(); // B committed → matching advice shown
  });
});

describe("#6 expected_revision on rebuy", () => {
  it("sends the revision and resyncs via GET on 409", async () => {
    const fetchMock = mockBackend(async (url, method) => {
      if (url.pathname === "/api/game/sessions" && method === "POST") return gameState({ revision: 7, bankroll: 5, can_rebuy: true, allowed_actions: ["rebuy"] });
      if (url.pathname.endsWith("/rebuy")) return apiError(409, "INVALID_ACTION");
      if (url.pathname === "/api/game/sessions/s1" && method === "GET") return gameState({ revision: 8 });
      return undefined;
    });
    render(<App />);
    fireEvent.click((await screen.findAllByRole("button", { name: /리바이 \$1,000/ }))[0]);
    expect(await screen.findByText(/최신 상태로 동기화했습니다/)).toBeInTheDocument();
    expect(JSON.parse(String(posts(fetchMock, "/rebuy")[0][1]?.body))).toEqual({ expected_revision: 7 });
    expect(fetchMock.mock.calls.some(([u, init]) => String(u).endsWith("/api/game/sessions/s1") && (init?.method ?? "GET") === "GET")).toBe(true);
  });
});

describe("#18 cancellation disposition", () => {
  it("shows a notice when the pipeline is already committing its deployment", async () => {
    mockBackend(async (url, method) => {
      const p = url.pathname;
      if (p === "/api/pipeline/defaults") return { defaults: report.params, bounds: {} };
      if (p === "/api/jobs/current") return jobStatus("pipeline", "running");
      if (p === "/api/jobs/j1/cancel" && method === "POST") return jobStatus("pipeline", "running", { cancel_accepted: false, already_committing: true });
      if (p === "/api/jobs/j1") return jobStatus("pipeline", "running");
      return undefined;
    });
    render(<ModelsProvider activeTab="lab" goTab={() => {}}><PipelineLab /></ModelsProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "취소" }));
    expect(await screen.findByText("이미 최종 배포 단계에 진입하여 취소가 적용되지 않았습니다.")).toBeInTheDocument();
  });
});

describe("#19 expired stored session under StrictMode", () => {
  it("staggered 404s create exactly one session and persist that id", async () => {
    localStorage.setItem("bj_session_id", "expired");
    let gets = 0;
    let created = 0;
    const fetchMock = mockBackend(async (url, method) => {
      if (url.pathname === "/api/game/sessions/expired") { await sleep(++gets === 1 ? 30 : 120); return notFound("SESSION_NOT_FOUND"); }
      if (url.pathname === "/api/game/sessions" && method === "POST") return gameState({ session_id: `fresh-${++created}` });
      return undefined;
    });
    function Probe() { const { state } = useGameSession(); return <p>{state?.session_id ?? "loading"}</p>; }
    render(<StrictMode><Probe /></StrictMode>);
    expect(await screen.findByText("fresh-1")).toBeInTheDocument();
    await act(() => sleep(250)); // past the slower 404
    expect(posts(fetchMock, "/api/game/sessions")).toHaveLength(1);
    expect(screen.getByText("fresh-1")).toBeInTheDocument();
    expect(localStorage.getItem("bj_session_id")).toBe("fresh-1");
  });
});

describe("#23 job vanishes mid-run", () => {
  it("running snapshot then 404 → polling stops and the Start button is enabled again", async () => {
    let jobCalls = 0;
    mockBackend(async (url) => {
      if (url.pathname === "/api/jobs/current") return url.searchParams.get("kind") === "arena" ? jobStatus("arena", "running") : null;
      if (url.pathname === "/api/jobs/j1") return ++jobCalls === 1 ? jobStatus("arena", "running") : notFound("JOB_NOT_FOUND");
      return undefined;
    });
    render(<ModelsProvider activeTab="arena" goTab={() => {}}><AIArena /></ModelsProvider>);
    expect(await screen.findByRole("button", { name: "취소" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: /대결 시작/ })).toBeEnabled(), { timeout: 2000 });
    expect(screen.getByText("진행 중이던 작업을 찾을 수 없습니다 (서버 재시작 또는 만료)")).toBeInTheDocument();
    await act(() => sleep(1200));
    expect(jobCalls).toBe(2);
  });
});


describe("Fix Cycle 3 regressions (#16, #17, #18)", () => {
  it("#16: SESSION_NOT_FOUND + failed replacement session POST still stops autopilot after 1 deal", async () => {
    let sessionPosts = 0;
    const fetchMock = mockBackend(async (url, method) => {
      if (url.pathname === "/api/game/sessions" && method === "POST") {
        if (++sessionPosts === 1) return gameState({ session_id: "s1", revision: 0 });
        return apiError(500, "INTERNAL_ERROR");
      }
      if (url.pathname.endsWith("/deal") && method === "POST") return notFound("SESSION_NOT_FOUND");
      return undefined;
    });
    render(<App />);
    await screen.findByText("추천 베팅 적용");
    startAutopilotAt4x();
    await waitFor(() => expect(posts(fetchMock, "/deal")).toHaveLength(1));
    await act(() => sleep(900));
    expect(posts(fetchMock, "/deal")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "시작" })).toBeInTheDocument();
  });

  it("#17: delayed A notice after B during in-flight A does not suppress follow-up refresh to B", async () => {
    const gate = deferred<void>();
    let modelsCalls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const p = new URL(String(input), "http://localhost").pathname;
      if (p === "/api/models") {
        const n = ++modelsCalls;
        const v = n === 1 ? "A" : "B";
        if (n === 1) await gate.promise;
        return jsonV({ ...modelsInfo, bundle_version: v }, v);
      }
      const v = modelsCalls <= 1 ? "A" : "B";
      if (p === "/api/report") return jsonV({ ...report, bundle_version: v }, v);
      return jsonV({}, v);
    }));
    let note: (v: string | null | undefined) => void = () => {};
    function Probe() { const m = useModels(); note = m.noteBundleVersion; return <p data-testid="ver">{m.bundleVersion ?? "none"}</p>; }
    render(<ModelsProvider activeTab="table" goTab={() => {}}><Probe /></ModelsProvider>);
    act(() => { note("B"); note("A"); }); // delayed A after B must NOT cancel B
    await act(async () => { gate.resolve(); });
    await waitFor(() => expect(screen.getByTestId("ver")).toHaveTextContent("B"));
    expect(modelsCalls).toBe(2);
  });

  it("#18: finished arena cancel shows completed message, not deployment message", async () => {
    const { cancelNotice } = await import("../hooks/useJob");
    expect(cancelNotice(jobStatus("arena", "succeeded", { cancel_accepted: false, already_committing: true }))).toBe(
      "작업이 이미 종료되어 취소가 적용되지 않았습니다.",
    );
    expect(cancelNotice(jobStatus("arena", "running", { cancel_accepted: false, already_committing: true }))).toBe(
      "이미 결과 집계 단계에 진입하여 취소가 적용되지 않았습니다.",
    );
  });
});

// ======================================= UX simplification (non-game tabs) =======================================
describe("UX: PipelineLab 1-click launch", () => {
  it("shows both 1-click buttons, hides advanced params until expanded, and quick-launches with the preset", async () => {
    const fetchMock = mockBackend(async (url, method) => {
      const p = url.pathname;
      if (p === "/api/pipeline/defaults") return { defaults: report.params, bounds: {} };
      if (p === "/api/pipeline/run" && method === "POST") return { job_id: "j1" };
      if (p === "/api/jobs/j1") return jobStatus("pipeline", "running");
      return undefined;
    });
    render(<ModelsProvider activeTab="lab" goTab={() => {}}><PipelineLab /></ModelsProvider>);
    const quick = await screen.findByRole("button", { name: /빠른 테스트 학습/ });
    await waitFor(() => expect(quick).toBeEnabled());
    expect(screen.getByRole("button", { name: /표준 학습 시작/ })).toBeEnabled();
    expect(screen.queryByText("랜덤 시드")).not.toBeInTheDocument();
    const adv = screen.getByRole("button", { name: /고급 설정/ });
    expect(adv).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(adv);
    expect(screen.getByText("랜덤 시드")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /현재 설정으로 학습 시작/ })).toBeInTheDocument();
    fireEvent.click(quick);
    await waitFor(() => expect(posts(fetchMock, "/api/pipeline/run")).toHaveLength(1));
    const body = JSON.parse(String(posts(fetchMock, "/api/pipeline/run")[0][1]?.body));
    expect(body).toEqual({ ...report.params, n_hands: 5000, dealer_rollouts: 100000 });
    expect(await screen.findByRole("button", { name: "취소" })).toBeInTheDocument(); // launch buttons swapped for cancel
    expect(screen.queryByRole("button", { name: /빠른 테스트 학습/ })).not.toBeInTheDocument();
  });
});

describe("UX: AnalyticsDashboard sub-tabs", () => {
  it("defaults to 핵심 요약, switches sub-tabs, and creates WebGL only on the 3D sub-tab", async () => {
    gl.fail = false; gl.created = 0; gl.disposed = 0;
    const ctx = { measureText: () => ({ width: 40 }), fillText() {}, beginPath() {}, arc() {}, fill() {}, createRadialGradient: () => ({ addColorStop() {} }) };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ctx) as unknown as HTMLCanvasElement["getContext"]);
    mockBackend();
    render(<ModelsProvider activeTab="analytics" goTab={() => {}}><AnalyticsDashboard /></ModelsProvider>);
    expect(await screen.findByRole("heading", { name: "AI 모델 분석" })).toBeInTheDocument();
    expect(screen.getByText("AI 모델 리더보드")).toBeVisible();
    expect(screen.getByText("인터랙티브 3D 시각화")).not.toBeVisible();
    expect(gl.created).toBe(0);
    // 상세 지표 toggle reveals the extra leaderboard columns
    expect(screen.queryByText("F1 (macro)")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "상세 지표" }));
    expect(screen.getByText("F1 (macro)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "동적 베팅" }));
    expect(screen.getByText("+5", { selector: "td" })).toBeVisible();
    expect(gl.created).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "데이터·전처리 상세" }));
    expect(screen.getByText("데이터셋 개요")).toBeVisible();
    expect(screen.getByText("단계별 소요 시간")).toBeVisible();
    expect(screen.getByText("동적 베팅 모델 학습")).toBeVisible();
    expect(screen.queryByText("컬럼 사전")).not.toBeInTheDocument(); // heavy tables collapsed
    expect(gl.created).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "3D 시각화" }));
    expect(screen.getByText("인터랙티브 3D 시각화")).toBeVisible();
    await waitFor(() => expect(gl.created).toBeGreaterThan(0));
  });

  it("does not create WebGL on the 3D sub-tab while another top-level tab is active", async () => {
    gl.fail = false; gl.created = 0; gl.disposed = 0;
    mockBackend();
    render(<ModelsProvider activeTab="table" goTab={() => {}}><AnalyticsDashboard /></ModelsProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "3D 시각화" }));
    await act(() => sleep(50));
    expect(gl.created).toBe(0);
  });
});

describe("UX: AIArena quick launch", () => {
  const standing = (model_id: ModelId, final_bankroll: number) => ({
    model_id, name_ko: model_id, final_bankroll, net: final_bankroll - 1000, roi: 0, win_rate: 0.43, push_rate: 0.09, loss_rate: 0.48,
    blackjacks: 1, busts: 2, max_drawdown: 50, broke_at_hand: null, agreement_with_optimal: 1, avg_bet: 10, total_wagered: 100, roi_on_wagered: 0,
    doubles: 3, bet_mode: "flat" as const,
  });

  it("1-click mode + 대결 시작, 세부 설정 collapsed, leaderboard columns expand", async () => {
    const fetchMock = mockBackend(async (url, method) => {
      if (url.pathname === "/api/arena/run" && method === "POST") return { job_id: "j1" };
      if (url.pathname === "/api/jobs/j1") return jobStatus("arena", "succeeded", { progress: 1, result: {
        hands_played: 10, hands_total: 10, bet: 10, starting_bankroll: 1000, bundle_version: VERSION, bet_policy: "ml_kelly",
        series: { hand: [0, 10], bankrolls: { optimal: [1000, 1010], random: [1000, 950] } },
        standings: [standing("optimal", 1010), standing("random", 950)],
      } });
      return undefined;
    });
    render(<ModelsProvider activeTab="arena" goTab={() => {}}><AIArena /></ModelsProvider>);
    expect(screen.getByRole("button", { name: "고정 베팅" })).toBeInTheDocument();
    expect(screen.queryByText("핸드 수")).not.toBeInTheDocument();
    const more = screen.getByRole("button", { name: /세부 설정/ });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(screen.getByText("핸드 수")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "ML 켈리" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /대결 시작/ })).toBeEnabled()); // participants loaded
    fireEvent.click(screen.getByRole("button", { name: /대결 시작/ }));
    await waitFor(() => expect(posts(fetchMock, "/api/arena/run")).toHaveLength(1));
    expect(JSON.parse(String(posts(fetchMock, "/api/arena/run")[0][1]?.body)).bet_policy).toBe("ml_kelly");
    expect(await screen.findByText("리더보드")).toBeInTheDocument();
    expect(screen.getByText("승률")).toBeInTheDocument();
    expect(screen.queryByText("최대 낙폭")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "상세 지표 보기" }));
    expect(screen.getByText("최대 낙폭")).toBeInTheDocument();
    expect(screen.getByText("승/무/패")).toBeInTheDocument();
  });
});

// ======================================= senior review fix cycle 1 =======================================
const launchLocked = (name: RegExp) => {
  const b = screen.queryByRole("button", { name }) as HTMLButtonElement | null;
  if (b && !b.disabled) fireEvent.click(b); // try to double-launch; a locked UI must ignore it
  return !b || b.disabled;
};
const someAvailable = (ids: ModelId[]): ModelsInfo => ({ ...modelsInfo, models: modelsInfo.models.map((m) => ({ ...m, available: ids.includes(m.id) })) });

describe("Major #1 launch stays locked until the first job status arrives", () => {
  it("PipelineLab: deferred GET /jobs/{id} → no second POST; terminal → Start re-enabled", async () => {
    const first = deferred<void>();
    const fetchMock = mockBackend(async (url, method) => {
      const p = url.pathname;
      if (p === "/api/pipeline/defaults") return { defaults: report.params, bounds: {} };
      if (p === "/api/pipeline/run" && method === "POST") return { job_id: "j1" };
      if (p === "/api/jobs/j1") { await first.promise; return jobStatus("pipeline", "failed", { error: "x" }); }
      return undefined;
    });
    render(<ModelsProvider activeTab="lab" goTab={() => {}}><PipelineLab /></ModelsProvider>);
    const quick = await screen.findByRole("button", { name: /빠른 테스트 학습/ });
    await waitFor(() => expect(quick).toBeEnabled());
    fireEvent.click(quick);
    await waitFor(() => expect(posts(fetchMock, "/api/pipeline/run")).toHaveLength(1));
    await act(() => sleep(50)); // POST resolved, first GET still pending
    expect(launchLocked(/빠른 테스트 학습/)).toBe(true);
    expect(launchLocked(/표준 학습 시작/)).toBe(true);
    expect(screen.getByRole("button", { name: "취소" })).toBeInTheDocument();
    await act(() => sleep(20));
    expect(posts(fetchMock, "/api/pipeline/run")).toHaveLength(1);
    await act(async () => { first.resolve(); });
    await waitFor(() => expect(screen.getByRole("button", { name: /빠른 테스트 학습/ })).toBeEnabled());
  });

  it("AIArena: deferred GET /jobs/{id} → no second POST; 404 → Start re-enabled", async () => {
    const first = deferred<void>();
    const fetchMock = mockBackend(async (url, method) => {
      if (url.pathname === "/api/arena/run" && method === "POST") return { job_id: "j1" };
      if (url.pathname === "/api/jobs/j1") { await first.promise; return notFound("JOB_NOT_FOUND"); }
      return undefined;
    });
    render(<ModelsProvider activeTab="arena" goTab={() => {}}><AIArena /></ModelsProvider>);
    await waitFor(() => expect(screen.getByRole("button", { name: /대결 시작/ })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /대결 시작/ }));
    await waitFor(() => expect(posts(fetchMock, "/api/arena/run")).toHaveLength(1));
    await act(() => sleep(50));
    expect(launchLocked(/대결 시작/)).toBe(true);
    expect(screen.getByRole("button", { name: "취소" })).toBeInTheDocument();
    await act(() => sleep(20));
    expect(posts(fetchMock, "/api/arena/run")).toHaveLength(1);
    await act(async () => { first.resolve(); });
    await waitFor(() => expect(screen.getByRole("button", { name: /대결 시작/ })).toBeEnabled());
  });

  it("useJob resets a previous terminal job immediately when jobId changes", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes("/jobs/a") ? json(jobStatus("arena", "succeeded", { job_id: "a" })) : new Promise<Response>(() => {})));
    const { result, rerender } = renderHook(({ id }) => useJob(id), { initialProps: { id: "a" } });
    await waitFor(() => expect(result.current.job?.state).toBe("succeeded"));
    expect(result.current.active).toBe(false);
    rerender({ id: "b" });
    expect(result.current.job).toBeNull();
    expect(result.current.active).toBe(true);
  });
});

describe("Major #2 arena never launches with zero participants", () => {
  it("disabled before /api/models resolves; then POSTs exactly the available ids", async () => {
    const gate = deferred<void>();
    const fetchMock = mockBackend(async (url, method) => {
      if (url.pathname === "/api/models") { await gate.promise; return someAvailable(["random", "optimal"]); }
      if (url.pathname === "/api/arena/run" && method === "POST") {
        const body = JSON.parse(String((fetchMock.mock.calls.at(-1)?.[1] as RequestInit).body));
        return body.models.length ? { job_id: "j1" } : apiError(400, "INVALID_PARAMS");
      }
      if (url.pathname === "/api/jobs/j1") return jobStatus("arena", "running");
      return undefined;
    });
    render(<ModelsProvider activeTab="arena" goTab={() => {}}><AIArena /></ModelsProvider>);
    const start = screen.getByRole("button", { name: /대결 시작/ });
    expect(start).toBeDisabled();
    expect(screen.getByText(/참가 0개 모델/)).toBeInTheDocument();
    fireEvent.click(start);
    expect(posts(fetchMock, "/api/arena/run")).toHaveLength(0);
    await act(async () => { gate.resolve(); });
    await waitFor(() => expect(screen.getByRole("button", { name: /대결 시작/ })).toBeEnabled());
    expect(screen.getByText(/참가 2개 모델/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /대결 시작/ }));
    await waitFor(() => expect(posts(fetchMock, "/api/arena/run")).toHaveLength(1));
    expect(JSON.parse(String(posts(fetchMock, "/api/arena/run")[0][1]?.body)).models).toEqual(["random", "optimal"]);
  });

  it("disabled when only unavailable models remain selected", async () => {
    mockBackend(async (url) => (url.pathname === "/api/models" ? someAvailable([]) : undefined));
    render(<ModelsProvider activeTab="arena" goTab={() => {}}><AIArena /></ModelsProvider>);
    await act(() => sleep(50));
    expect(screen.getByRole("button", { name: /대결 시작/ })).toBeDisabled();
    expect(screen.getByText(/참가 0개 모델/)).toBeInTheDocument();
  });
});

describe("Major #3 skipped stages are not completed milestones", () => {
  it("a failed run shows 0/n + 건너뜀 for later milestones, never n/n done", async () => {
    const { MilestoneSummary, STAGE_ORDER, STAGE_LABELS } = await import("../components/lab/LabParts");
    const stages = STAGE_ORDER.map((id, i) => ({ id, label_ko: STAGE_LABELS[id], seconds: null, progress: 0,
      state: (i === 0 ? "done" : i === 1 ? "failed" : "skipped") as JobStatus["stages"][number]["state"] }));
    const { container } = render(<MilestoneSummary stages={stages} jobActive={false} />);
    for (const t of ["3/3 단계", "2/2 단계"]) expect(screen.queryByText(t)).not.toBeInTheDocument();
    expect(screen.getByText("1/2 단계")).toBeInTheDocument();
    expect(screen.getAllByText("0/3 단계")).toHaveLength(2);
    expect(screen.getByText("0/2 단계")).toBeInTheDocument();
    expect(screen.getAllByText("건너뜀")).toHaveLength(3);
    expect(container.querySelectorAll('[data-state="done"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-state="failed"]')).toHaveLength(1);
  });
});

describe("PipelineLab completion", () => {
  it("shows the deployed bundle and total time from the pipeline result", async () => {
    mockBackend(async (url, method) => {
      const p = url.pathname;
      if (p === "/api/pipeline/defaults") return { defaults: report.params, bounds: {} };
      if (p === "/api/pipeline/run" && method === "POST") return { job_id: "j1" };
      if (p === "/api/jobs/j1") return jobStatus("pipeline", "succeeded", { result: {
        bundle_version: VERSION, total_seconds: 18.3, headline: report.classifiers,
      } });
      return undefined;
    });
    render(<ModelsProvider activeTab="lab" goTab={() => {}}><PipelineLab /></ModelsProvider>);
    const start = screen.getByRole("button", { name: /표준 학습 시작/ });
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(start);
    expect(await screen.findByText("학습 완료 · 핫스왑 배포됨")).toBeInTheDocument();
    expect(screen.getByText("총 소요 18.3s")).toBeInTheDocument();
    expect(screen.getByText("현재 적용된 모델")).toBeInTheDocument();
  });
});

describe("Arena betting policy controls", () => {
  it("syncs flat and ML Kelly between the quick selector and detailed settings", async () => {
    const fetchMock = mockBackend(async (url, method) => {
      if (url.pathname === "/api/arena/run" && method === "POST") return { job_id: "j1" };
      if (url.pathname === "/api/jobs/j1") return jobStatus("arena", "succeeded");
      return undefined;
    });
    render(<ModelsProvider activeTab="arena" goTab={() => {}}><AIArena /></ModelsProvider>);
    const flat = () => screen.getByRole("button", { name: "고정 베팅" });
    const kelly = () => screen.getByRole("button", { name: "ML 켈리" });
    fireEvent.click(kelly());
    expect(kelly()).toHaveAttribute("aria-pressed", "true");
    expect(flat()).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", { name: /세부 설정/ }));
    const policy = screen.getByRole<HTMLSelectElement>("combobox");
    expect(Array.from(policy.options, (option) => option.value)).toEqual(["flat", "ml_kelly"]);
    expect(policy).toHaveValue("ml_kelly");
    fireEvent.change(policy, { target: { value: "flat" } });
    expect(flat()).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(policy, { target: { value: "ml_kelly" } });
    fireEvent.click(screen.getByRole("button", { name: /세부 설정/ }));
    expect(kelly()).toHaveAttribute("aria-pressed", "true");
    expect(flat()).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(screen.getByRole("button", { name: /대결 시작/ })).toBeEnabled());
    expect(screen.getByText(/참가 7개 모델/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /대결 시작/ }));
    await waitFor(() => expect(posts(fetchMock, "/api/arena/run")).toHaveLength(1));
    expect(JSON.parse(String(posts(fetchMock, "/api/arena/run")[0][1]?.body))).toMatchObject({
      models: ["random", "simple17", "logistic", "knn", "svc", "rf", "optimal"],
      bet_policy: "ml_kelly",
    });
  });
});

describe("Major #6 confusion-matrix selection is keyboard accessible", () => {
  it("a focusable aria-pressed button per classifier switches the matrix", async () => {
    const { ClassifierLeaderboard } = await import("../components/analytics/ModelViews");
    const rows = [...report.classifiers].sort((a, b) => b.accuracy - a.accuracy);
    render(<ClassifierLeaderboard r={report} />);
    const second = screen.getByRole("button", { name: rows[1].name_ko });
    expect(screen.getByRole("button", { name: rows[0].name_ko })).toHaveAttribute("aria-pressed", "true");
    expect(second).toHaveAttribute("aria-pressed", "false");
    second.focus();
    expect(second).toHaveFocus();
    fireEvent.click(second); // native <button>: Enter/Space activate it
    expect(second).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(`혼동 행렬 · ${rows[1].name_ko}`)).toBeInTheDocument();
  });
});

describe("Minor #7 active-job params strip", () => {
  it("shows the running job's params inside 고급 설정", async () => {
    mockBackend(async (url) => {
      const p = url.pathname;
      if (p === "/api/pipeline/defaults") return { defaults: report.params, bounds: {} };
      if (p === "/api/jobs/current") return jobStatus("pipeline", "running");
      if (p === "/api/jobs/j1") return jobStatus("pipeline", "running");
      return undefined;
    });
    render(<ModelsProvider activeTab="lab" goTab={() => {}}><PipelineLab /></ModelsProvider>);
    await screen.findByRole("button", { name: "취소" });
    fireEvent.click(screen.getByRole("button", { name: /고급 설정/ }));
    expect(await screen.findByText(new RegExp(`실행 중인 작업 설정: ${report.params.n_hands.toLocaleString()}핸드 · 시드 ${report.params.seed}`))).toBeInTheDocument();
  });
});

describe("Minor #9 hidden 3D sub-tab does not rebuild WebGL on refresh", () => {
  it("refresh while 핵심 요약 is shown → no new renderer; revisiting 3D rebuilds once", async () => {
    gl.fail = false; gl.created = 0; gl.disposed = 0;
    const ctx = { measureText: () => ({ width: 40 }), fillText() {}, beginPath() {}, arc() {}, fill() {}, createRadialGradient: () => ({ addColorStop() {} }) };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ctx) as unknown as HTMLCanvasElement["getContext"]);
    let reports = 0;
    mockBackend(async (url) => (url.pathname === "/api/report" ? { ...report, pca: { ...report.pca, points: report.pca.points.slice(++reports % 2) } } : undefined));
    render(<ModelsProvider activeTab="analytics" goTab={() => {}}><AnalyticsDashboard /></ModelsProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "3D 시각화" }));
    await waitFor(() => expect(gl.created).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "핵심 요약" }));
    fireEvent.click(screen.getByRole("button", { name: /새로고침/ }));
    await waitFor(() => expect(reports).toBe(2));
    await act(() => sleep(50));
    expect(gl.created).toBe(1);
    expect(gl.disposed).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "3D 시각화" }));
    await waitFor(() => expect(gl.created).toBe(2));
    expect(gl.disposed).toBe(1);
  });
});

describe("Minor #11 strategy maps failure fallback", () => {
  it("renders an error panel with 다시 시도 instead of silently vanishing", async () => {
    let mapsCalls = 0;
    mockBackend(async (url) => (url.pathname === "/api/strategy/maps" ? (++mapsCalls, apiError(500, "INTERNAL_ERROR")) : undefined));
    render(<ModelsProvider activeTab="analytics" goTab={() => {}}><AnalyticsDashboard /></ModelsProvider>);
    expect(await screen.findByText("전략 히트맵 (결정 경계)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    await waitFor(() => expect(mapsCalls).toBe(2));
  });
});

describe("Pass 2 fixes: Arena running config sync & terminal cancel during pending GET", () => {
  it("Major #5a: reattaching to a 1-model ML Kelly job displays 1 participant and selects ML Kelly", async () => {
    const runningParams = { hands: 500, bet: 25, bankroll: 2000, seed: 99, models: ["optimal"] as ModelId[], bet_policy: "ml_kelly" as const, apply_dynamic_to_optimal: true };
    mockBackend(async (url) => {
      if (url.pathname === "/api/jobs/current" && url.searchParams.get("kind") === "arena") {
        return jobStatus("arena", "running", { params: runningParams });
      }
      if (url.pathname === "/api/jobs/j1") return jobStatus("arena", "running", { params: runningParams });
      return undefined;
    });
    render(<ModelsProvider activeTab="arena" goTab={() => {}}><AIArena /></ModelsProvider>);
    expect(await screen.findByRole("button", { name: "취소" })).toBeInTheDocument();
    expect(screen.getByText(/참가 1개 모델 · 500핸드 · 기본 \$25 · 시작 \$2,000 · 시드 99 · ML 켈리 동적 베팅/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ML 켈리" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "ML 켈리" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "고정 베팅" })).toHaveAttribute("aria-pressed", "false");
  });

  it("Major #5b: delayed flat launch locks policy during POST so clicking ML Kelly cannot desync displayed config", async () => {
    const postGate = deferred<void>();
    const pollGate = deferred<void>();
    const fetchMock = mockBackend(async (url, method) => {
      if (url.pathname === "/api/arena/run" && method === "POST") { await postGate.promise; return { job_id: "j-flat" }; }
      if (url.pathname === "/api/jobs/j-flat") { await pollGate.promise; return jobStatus("arena", "running", { job_id: "j-flat", params: { hands: 2000, bet: 10, bankroll: 1000, seed: 42, models: IDS, bet_policy: "flat", apply_dynamic_to_optimal: false } }); }
      return undefined;
    });
    render(<ModelsProvider activeTab="arena" goTab={() => {}}><AIArena /></ModelsProvider>);
    await waitFor(() => expect(screen.getByRole("button", { name: /대결 시작/ })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /대결 시작/ }));
    expect(screen.getByRole("button", { name: "ML 켈리" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "ML 켈리" }));
    await act(async () => { postGate.resolve(); });
    expect(await screen.findByRole("button", { name: "취소" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "고정 베팅" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "ML 켈리" })).toHaveAttribute("aria-pressed", "false");
    expect(JSON.parse(String(posts(fetchMock, "/api/arena/run")[0][1]?.body)).bet_policy).toBe("flat");
    await act(async () => { pollGate.resolve(); });
  });

  it("Minor: terminal cancel response unlocks Start immediately even while first GET is pending and ignores late running GET", async () => {
    const pollGate = deferred<void>();
    mockBackend(async (url, method) => {
      if (url.pathname === "/api/arena/run" && method === "POST") return { job_id: "j-cancel" };
      if (url.pathname === "/api/jobs/j-cancel") { await pollGate.promise; return jobStatus("arena", "running", { job_id: "j-cancel" }); }
      if (url.pathname === "/api/jobs/j-cancel/cancel" && method === "POST") {
        return jobStatus("arena", "cancelled", { job_id: "j-cancel", cancel_accepted: false });
      }
      return undefined;
    });
    render(<ModelsProvider activeTab="arena" goTab={() => {}}><AIArena /></ModelsProvider>);
    await waitFor(() => expect(screen.getByRole("button", { name: /대결 시작/ })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /대결 시작/ }));
    fireEvent.click(await screen.findByRole("button", { name: "취소" }));
    // Immediately unlocks Start while the first GET is still pending
    await waitFor(() => expect(screen.getByRole("button", { name: /대결 시작/ })).toBeEnabled());
    expect(screen.queryByRole("button", { name: "취소" })).not.toBeInTheDocument();
    // Late stale GET returning running must NOT re-lock Start
    await act(async () => { pollGate.resolve(); });
    await act(() => sleep(50));
    expect(screen.getByRole("button", { name: /대결 시작/ })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "취소" })).not.toBeInTheDocument();
  });

  it("Minor: accepted cancel that still reports running keeps Start locked until polling completes", async () => {
    const pollGate = deferred<void>();
    mockBackend(async (url, method) => {
      if (url.pathname === "/api/pipeline/defaults") return { defaults: report.params, bounds: {} };
      if (url.pathname === "/api/pipeline/run" && method === "POST") return { job_id: "j-pipe" };
      if (url.pathname === "/api/jobs/j-pipe") { await pollGate.promise; return jobStatus("pipeline", "cancelled", { job_id: "j-pipe" }); }
      if (url.pathname === "/api/jobs/j-pipe/cancel" && method === "POST") {
        return jobStatus("pipeline", "running", { job_id: "j-pipe", cancel_accepted: true });
      }
      return undefined;
    });
    render(<ModelsProvider activeTab="lab" goTab={() => {}}><PipelineLab /></ModelsProvider>);
    await waitFor(() => expect(screen.getByRole("button", { name: /빠른 테스트 학습/ })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /빠른 테스트 학습/ }));
    fireEvent.click(await screen.findByRole("button", { name: "취소" }));
    await act(() => sleep(50));
    expect(screen.getByRole("button", { name: "취소" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /빠른 테스트 학습/ })).not.toBeInTheDocument();
    await act(async () => { pollGate.resolve(); });
    await waitFor(() => expect(screen.getByRole("button", { name: /빠른 테스트 학습/ })).toBeEnabled());
  });
});

describe("New game reset button", () => {
  it("creates a fresh $1,000 session, updates localStorage, and stops autopilot", async () => {
    localStorage.clear();
    let created = 0;
    const fetchMock = mockBackend(async (url, method) => {
      if (url.pathname === "/api/game/sessions" && method === "POST") {
        created++;
        return created === 1
          ? gameState({ session_id: "old-s", round: 12, bankroll: 420 })
          : gameState({ session_id: "fresh-s", round: 0, bankroll: 1000 });
      }
      return undefined;
    });
    render(<App />);
    expect(await screen.findByText("#12")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "시작" }));
    expect(screen.getByRole("button", { name: "중지" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "새 게임" }));
    expect(await screen.findByText("#0")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "시작" })).toBeInTheDocument();
    expect(localStorage.getItem("bj_session_id")).toBe("fresh-s");
    expect(posts(fetchMock, "/api/game/sessions")).toHaveLength(2);
  });
});
