// ParamForm · StageTimeline · LogConsole · DeviceCard · RunSummary
import { motion } from "framer-motion";
import { BarChart3, CheckCircle2, Circle, CircleSlash, Cpu, Gauge, Loader2, Spade, Terminal, XCircle, Zap } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import type { DeviceInfo, JobLog, JobStage, ParamBounds, PipelineParams, PipelineSummary, StageId, SystemInfo } from "../../api/types";
import { useModels } from "../../context/ModelsContext";
import { audio } from "../../lib/audio";
import { pct, secs } from "../../lib/format";
import { MODEL_COLORS, MODEL_NAMES } from "../../lib/modelMeta";
import { Badge, ProgressBar, Segmented } from "../common/ui";

export const STAGE_LABELS: Record<StageId, string> = {
  optimal: "최적 전략 계산(몬테카를로)", generate: "데이터 생성", preprocess: "전처리(결측치·인코딩)", scaling: "스케일러 비교",
  pca: "PCA 차원 축소", regression: "선형 회귀", classifiers: "분류 모델 학습", qlearning: "Q-러닝", mlp: "PyTorch MLP",
  betting: "동적 베팅 모델 학습", evaluate: "평가·전략 맵", deploy: "핫스왑 배포",
};
export const STAGE_ORDER = Object.keys(STAGE_LABELS) as StageId[];

/** The 12 stages aggregated into 4 user-facing milestones. */
export const MILESTONES: { label: string; ids: StageId[] }[] = [
  { label: "1. 데이터 생성", ids: ["optimal", "generate"] },
  { label: "2. 전처리·분석", ids: ["preprocess", "scaling", "pca"] },
  { label: "3. AI 모델 학습", ids: ["regression", "classifiers", "qlearning", "mlp", "betting"] },
  { label: "4. 평가·자동 적용", ids: ["evaluate", "deploy"] },
];

function milestoneState(st: JobStage[]): JobStage["state"] {
  if (st.some((s) => s.state === "failed")) return "failed";
  if (st.length && st.every((s) => s.state === "done")) return "done"; // green only when every stage really ran
  if (st.some((s) => s.state === "running" || s.state === "done")) return "running";
  if (st.some((s) => s.state === "skipped")) return "skipped";
  return "pending";
}

export function MilestoneSummary({ stages, jobActive }: { stages: JobStage[]; jobActive: boolean }) {
  return (
    <ol className="grid grid-cols-2 gap-2 md:grid-cols-4">
      {MILESTONES.map((m) => {
        const st = stages.filter((s) => (m.ids as string[]).includes(s.id));
        let state = milestoneState(st);
        // A partial group of a stopped job is not "in progress": skipped if the run stopped before finishing it.
        if (state === "running" && !jobActive) state = st.some((s) => s.state === "skipped") ? "skipped" : "pending";
        const done = st.filter((s) => s.state === "done").length;
        return (
          <li key={m.label} data-state={state} className={`flex items-center gap-2 rounded-xl border px-3 py-2 ${state === "running" ? "border-gold-400/60 bg-gold-500/10" : state === "done" ? "border-win/40 bg-win/5" : state === "failed" ? "border-lose/50 bg-lose/10" : "border-white/10 bg-black/25"}`}>
            {STATE_ICON[state]}
            <div className="min-w-0">
              <div className={`truncate text-[13px] font-bold ${state === "pending" || state === "skipped" ? "text-stone-400" : "text-ivory"}`}>{m.label}</div>
              <div className="flex gap-1.5 font-mono text-[10px] text-stone-500"><span>{done}/{m.ids.length} 단계</span>{state === "skipped" && <span className="font-sans">건너뜀</span>}</div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

type Key = keyof PipelineParams;
const META: Record<Key, { label: string; help?: string }> = {
  seed: { label: "랜덤 시드", help: "재현 가능한 실험을 위한 시드" },
  n_hands: { label: "시뮬레이션 핸드 수", help: "6덱 슈에서 실제로 플레이할 핸드 수" },
  behavior_epsilon: { label: "행동 정책 탐색률 ε", help: "무작위 행동 비율(상태 공간 커버리지)" },
  missing_rate: { label: "결측치 주입 비율", help: "true_count에 NaN 주입 → 학습셋 중앙값으로 대치" },
  dealer_rollouts: { label: "딜러 롤아웃 수", help: "몬테카를로 딜러 분포 추정 횟수" },
  test_size: { label: "테스트셋 비율", help: "슈(shoe_id) 단위로 훈련·테스트 세트를 분리하여 슈 간 데이터 누수를 차단합니다" },
  scaler: { label: "스케일러", help: "특성 값의 범위를 맞추는 방법 (거리 기반 모델에 중요)" },
  logreg_C: { label: "로지스틱 회귀 C", help: "규제 강도의 역수 — 클수록 학습 데이터에 더 맞춤" },
  knn_k: { label: "KNN 이웃 수 k", help: "예측 시 참고할 가까운 이웃 수 — 클수록 부드러운 경계" },
  svc_C: { label: "SVC C", help: "오분류 허용 정도 — 클수록 경계를 엄격하게 학습" },
  svc_gamma: { label: "SVC gamma", help: "RBF 커널 폭 — scale은 데이터에 맞춰 자동 결정" },
  svc_max_samples: { label: "SVC 최대 학습 샘플", help: "SVC 학습에 쓸 최대 표본 수 (속도 제한용)" },
  rf_n_estimators: { label: "랜덤 포레스트 트리 수", help: "숲을 이루는 결정 트리 개수 — 많을수록 안정적" },
  rf_max_depth: { label: "랜덤 포레스트 최대 깊이", help: "각 트리의 최대 깊이 — 없음이면 제한 없이 성장" },
  q_episodes: { label: "Q-러닝 에피소드", help: "강화학습 에이전트가 플레이할 게임 수" },
  q_alpha: { label: "Q-러닝 학습률 α", help: "새 경험을 Q값에 반영하는 비율" },
  q_epsilon: { label: "Q-러닝 탐색률 ε", help: "학습 중 무작위로 탐색할 확률" },
  mlp_epochs: { label: "MLP 에폭", help: "전체 학습 데이터를 반복 학습하는 횟수" },
  mlp_hidden: { label: "MLP 은닉 유닛", help: "은닉층 뉴런 수 — 클수록 표현력 증가" },
  mlp_lr: { label: "MLP 학습률", help: "경사하강법 한 걸음의 크기" },
  mlp_batch: { label: "MLP 배치 크기", help: "한 번에 학습하는 표본 수" },
  device: { label: "학습 디바이스", help: "PyTorch MLP를 학습할 장치 (GPU 가능 시 CUDA)" },
};

export const GROUPS: { title: string; keys: Key[] }[] = [
  { title: "데이터 생성", keys: ["seed", "n_hands", "behavior_epsilon", "missing_rate", "dealer_rollouts"] },
  { title: "전처리 · 분할", keys: ["test_size", "scaler"] },
  { title: "분류 모델 (scikit-learn)", keys: ["logreg_C", "knn_k", "svc_C", "svc_gamma", "svc_max_samples", "rf_n_estimators", "rf_max_depth"] },
  { title: "강화학습 (Q-러닝)", keys: ["q_episodes", "q_alpha", "q_epsilon"] },
  { title: "딥러닝 (PyTorch MLP)", keys: ["mlp_epochs", "mlp_hidden", "mlp_lr", "mlp_batch"] },
];

const fmtNum = (v: number) => (Math.abs(v) >= 1000 ? v.toLocaleString("ko-KR") : Math.abs(v) < 0.01 && v !== 0 ? v.toExponential(1) : String(+v.toFixed(4)));

function NumberField({ value, b, onChange, disabled }: { value: number; b: ParamBounds; onChange: (v: number) => void; disabled?: boolean }) {
  const min = b.min ?? 0, max = b.max ?? Math.max(1, value * 2);
  const log = min > 0 && max / min >= 200;
  const isInt = b.step ? Number.isInteger(b.step) : Number.isInteger(min) && Number.isInteger(max) && Number.isInteger(value);
  const emit = (v: number) => onChange(isInt ? Math.round(v) : v);
  const toSlider = (v: number) => (log ? Math.log10(Math.max(min, v)) : v);
  const fromSlider = (s: number) => {
    if (!log) return s;
    const v = 10 ** s;
    const step = b.step ?? 0;
    return step >= 1 ? Math.round(v / step) * step : +v.toPrecision(2);
  };
  return (
    <div className="flex items-center gap-2">
      <input type="range" className="min-w-0 flex-1" disabled={disabled}
        min={toSlider(min)} max={toSlider(max)} step={log ? (Math.log10(max) - Math.log10(min)) / 200 : b.step ?? (isInt ? 1 : (max - min) / 100)}
        value={toSlider(value)} onChange={(e) => emit(Math.min(max, Math.max(min, fromSlider(Number(e.target.value)))))} />
      <input type="number" disabled={disabled} value={value} min={min} max={max} step={b.step ?? "any"}
        onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) emit(v); }}
        className="w-24 rounded-md border border-gold-500/20 bg-black/40 px-2 py-1 text-right font-mono text-xs text-gold-200 outline-none focus:border-gold-400" />
    </div>
  );
}

function Field({ k, params, bounds, set, disabled }: { k: Key; params: PipelineParams; bounds: Partial<Record<Key, ParamBounds>>; set: (p: Partial<PipelineParams>) => void; disabled?: boolean }) {
  const b = bounds[k] ?? {};
  const v = params[k];
  const m = META[k];
  let control: ReactNode;
  if (k === "svc_gamma") {
    const isScale = v === "scale";
    control = (
      <div className="flex items-center gap-2">
        <Segmented size="xs" value={isScale ? "scale" : "num"} onChange={(s) => set({ svc_gamma: s === "scale" ? "scale" : 1 })}
          options={[{ value: "scale", label: "scale" }, { value: "num", label: "수치" }]} />
        {!isScale && <div className="flex-1"><NumberField value={v as number} b={{ min: 0.001, max: 100, ...b, options: undefined }} onChange={(n) => set({ svc_gamma: n })} disabled={disabled} /></div>}
      </div>
    );
  } else if (k === "rf_max_depth") {
    const none = v === null;
    control = (
      <div className="flex items-center gap-2">
        <Segmented size="xs" value={none ? "none" : "lim"} onChange={(s) => set({ rf_max_depth: s === "none" ? null : 12 })}
          options={[{ value: "lim", label: "제한" }, { value: "none", label: "없음" }]} />
        {!none && <div className="flex-1"><NumberField value={v as number} b={{ min: 2, max: 40, step: 1, ...b, options: undefined }} onChange={(n) => set({ rf_max_depth: Math.round(n) })} disabled={disabled} /></div>}
      </div>
    );
  } else if (b.options?.length || typeof v === "string") {
    const opts = (b.options ?? [v]).map(String);
    control = <Segmented size="xs" value={String(v)} onChange={(s) => set({ [k]: s } as Partial<PipelineParams>)} options={opts.map((o) => ({ value: o, label: o }))} />;
  } else {
    control = <NumberField value={v as number} b={b} onChange={(n) => set({ [k]: n } as Partial<PipelineParams>)} disabled={disabled} />;
  }
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-semibold text-stone-200">{m.label} <code className="ml-1 text-[10px] font-normal text-stone-500">{k}</code></span>
        {typeof v === "number" && <span className="font-mono text-[11px] text-gold-300">{fmtNum(v)}</span>}
      </div>
      {control}
      {m.help && <p className="text-[10px] text-stone-500">{m.help}</p>}
    </div>
  );
}

export function ParamForm({ params, bounds, set, disabled }: { params: PipelineParams; bounds: Partial<Record<Key, ParamBounds>>; set: (p: Partial<PipelineParams>) => void; disabled?: boolean }) {
  return (
    <fieldset disabled={disabled} className="space-y-5 disabled:opacity-60">
      {GROUPS.map((g) => (
        <div key={g.title}>
          <div className="mb-2 border-b border-gold-500/10 pb-1 text-[11px] font-bold tracking-[0.2em] text-gold-500/80">{g.title}</div>
          <div className="grid gap-x-5 gap-y-3 md:grid-cols-2">
            {g.keys.map((k) => <Field key={k} k={k} params={params} bounds={bounds} set={set} disabled={disabled} />)}
          </div>
        </div>
      ))}
    </fieldset>
  );
}

export function DeviceSelector({ value, onChange, system, disabled }: { value: PipelineParams["device"]; onChange: (d: PipelineParams["device"]) => void; system?: SystemInfo; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gold-500/20 bg-black/30 px-3 py-2.5">
      <span className="flex items-center gap-1.5 text-xs font-bold text-stone-200"><Cpu size={14} className="text-gold-400" />학습 디바이스</span>
      <Segmented value={value} onChange={onChange} disabled={disabled} options={[{ value: "auto", label: "자동(auto)" }, { value: "cuda", label: "CUDA GPU" }, { value: "cpu", label: "CPU" }]} />
      {system ? (
        <Badge color={system.cuda_available ? "#34D399" : "#94A3B8"}>
          {system.cuda_available ? <Zap size={11} /> : <Cpu size={11} />}
          {system.cuda_available ? `감지됨: ${system.cuda_device_name ?? "CUDA"} · CUDA ${system.cuda_version ?? "?"}` : "CUDA 미감지 · CPU 사용"}
        </Badge>
      ) : <Badge color="#94A3B8">시스템 정보 확인 중…</Badge>}
      {system && <span className="text-[10px] text-stone-500">Python {system.python} · scikit-learn {system.sklearn} · torch {system.torch ?? "미설치"}</span>}
      {value === "cuda" && system && !system.cuda_available && <span className="text-[11px] text-amber-300">CUDA를 사용할 수 없어 CPU로 대체됩니다.</span>}
    </div>
  );
}

const STATE_ICON: Record<JobStage["state"], ReactNode> = {
  pending: <Circle size={16} className="text-stone-600" />,
  running: <Loader2 size={16} className="animate-spin text-gold-400" />,
  done: <CheckCircle2 size={16} className="text-win" />,
  failed: <XCircle size={16} className="text-lose" />,
  skipped: <CircleSlash size={16} className="text-stone-500" />,
};

export function StageTimeline({ stages }: { stages: JobStage[] }) {
  return (
    <ol className="relative space-y-1">
      {stages.map((s, i) => (
        <motion.li key={s.id} initial={false} animate={{ backgroundColor: s.state === "running" ? "rgba(212,175,55,0.08)" : "rgba(0,0,0,0)" }}
          className="relative grid grid-cols-[22px_1fr_auto] items-center gap-2 rounded-lg px-2 py-1.5">
          {i < stages.length - 1 && <span className={`absolute left-[18px] top-7 h-[calc(100%-14px)] w-px ${s.state === "done" ? "bg-win/40" : "bg-white/10"}`} />}
          <span className="relative z-10 bg-transparent">{STATE_ICON[s.state]}</span>
          <div className="min-w-0">
            <div className={`truncate text-[13px] ${s.state === "running" ? "font-bold text-gold-200" : s.state === "done" ? "text-stone-200" : "text-stone-500"}`}>
              <span className="mr-1.5 font-mono text-[10px] text-stone-500">{String(i + 1).padStart(2, "0")}</span>{s.label_ko}
            </div>
            {s.state === "running" && <ProgressBar value={s.progress} className="mt-1 h-1" glow />}
          </div>
          <span className="font-mono text-[11px] text-stone-400">{s.seconds != null ? secs(s.seconds) : s.state === "running" ? `${Math.round(s.progress * 100)}%` : ""}</span>
        </motion.li>
      ))}
    </ol>
  );
}

const LVL = { info: "text-stone-300", warn: "text-amber-300", error: "text-rose-400" };

export function LogConsole({ logs, running }: { logs: JobLog[]; running: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => { const el = ref.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [logs.length]);
  return (
    <div className="overflow-hidden rounded-xl border border-white/10 bg-[#050807]">
      <div className="flex items-center gap-2 border-b border-white/5 bg-white/[0.03] px-3 py-1.5 text-[11px] text-stone-400">
        <Terminal size={13} />실시간 로그 <span className="ml-auto font-mono">{logs.length}줄</span>
        {running && <span className="h-2 w-2 animate-pulse rounded-full bg-win" />}
      </div>
      <div ref={ref} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}
        className="scroll-thin h-[260px] overflow-y-auto px-3 py-2 font-mono text-[12px] leading-relaxed">
        {logs.length === 0 && <div className="text-stone-600">$ 대기 중… 파이프라인을 실행하면 로그가 여기에 표시됩니다.</div>}
        {logs.map((l) => (
          <div key={l.seq} className={LVL[l.level]}>
            <span className="text-stone-600">{new Date(l.t).toLocaleTimeString("ko-KR", { hour12: false })}</span>{" "}
            {l.level !== "info" && <span className="font-bold uppercase">[{l.level}] </span>}{l.msg}
          </div>
        ))}
        {running && <span className="inline-block h-3.5 w-2 animate-pulse bg-gold-400 align-middle" />}
      </div>
    </div>
  );
}

export function DeviceCard({ d, title = "PyTorch 학습 디바이스" }: { d?: DeviceInfo | null; title?: string }) {
  if (!d) {
    return (
      <div className="rounded-xl border border-stone-600/50 bg-black/25 p-3">
        <div className="text-[11px] text-stone-400">{title}</div>
        <div className="text-sm font-bold text-stone-300">디바이스 정보 없음</div>
      </div>
    );
  }
  const gpu = d.device === "cuda";
  return (
    <div className={`rounded-xl border p-3 ${gpu ? "border-win/40 bg-win/5" : "border-stone-600/50 bg-black/25"}`}>
      <div className="flex items-center gap-2">
        <div className={`grid h-9 w-9 place-items-center rounded-lg ${gpu ? "bg-win/15 text-win" : "bg-stone-700/40 text-stone-300"}`}>{gpu ? <Zap size={18} /> : <Cpu size={18} />}</div>
        <div className="min-w-0">
          <div className="text-[11px] text-stone-400">{title}</div>
          <div className="truncate text-sm font-bold text-ivory">{gpu ? "CUDA" : "CPU"} · {d.device_name || "알 수 없음"}</div>
        </div>
        <div className="ml-auto text-right">
          <div className="text-[10px] text-stone-400">학습 시간</div>
          <div className="font-mono text-sm font-bold text-gold-300">{secs(d.train_seconds)}</div>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
        <Badge color="#94A3B8">요청: {d.requested}</Badge>
        <Badge color="#94A3B8">torch {d.torch_version}</Badge>
        {d.cuda_version && <Badge color="#34D399">CUDA {d.cuda_version}</Badge>}
        <Badge color="#22D3EE">추론: {d.infer_device.toUpperCase()}</Badge>
      </div>
      {d.fallback_reason && <p className="mt-2 rounded-md bg-amber-500/10 px-2 py-1 text-[11px] text-amber-200">⚠ {d.fallback_reason}</p>}
    </div>
  );
}

export function RunSummary({ s }: { s: PipelineSummary }) {
  const { goTab } = useModels();
  return (
    <motion.div initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
      className="relative overflow-hidden rounded-2xl border-2 border-gold-500/60 bg-gradient-to-br from-felt-800 via-felt-900 to-black p-5 shadow-[0_0_40px_rgba(212,175,55,.25)]">
      <div className="shimmer pointer-events-none absolute inset-0 opacity-40" />
      <div className="relative flex flex-wrap items-start gap-4">
        <div>
          <div className="text-[11px] font-bold tracking-[0.25em] text-gold-400">학습 완료 · 핫스왑 배포됨</div>
          <div className="font-display text-2xl font-black gold-text">{s.bundle_version}</div>
          <div className="mt-1 text-xs text-stone-300">총 소요 {secs(s.total_seconds)} · {s.device.device.toUpperCase()} ({s.device.device_name})</div>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <button className="btn-gold flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold" onClick={() => { audio.play("click"); goTab("analytics"); }}><BarChart3 size={15} />데이터·지표 시각화</button>
          <button className="flex items-center gap-1.5 rounded-xl border border-gold-500/40 px-4 py-2 text-sm font-bold text-gold-200 hover:bg-gold-500/10" onClick={() => { audio.play("click"); goTab("table"); }}><Spade size={15} />카지노 테이블</button>
        </div>
      </div>
      <div className="relative mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {[...s.headline].sort((a, b) => b.accuracy - a.accuracy).slice(0, 3).map((h) => (
          <div key={h.model_id} className="flex items-center gap-2 rounded-lg bg-black/35 px-3 py-2">
            <i className="h-2.5 w-2.5 rounded-full" style={{ background: MODEL_COLORS[h.model_id] }} />
            <span className="text-sm text-stone-200">{MODEL_NAMES[h.model_id]}</span>
            <span className="ml-auto text-right text-[11px] text-stone-400">정확도 <b className="font-mono text-ivory">{pct(h.accuracy)}</b><br />최적 일치 <b className="font-mono text-gold-300">{pct(h.agreement_with_optimal)}</b></span>
          </div>
        ))}
      </div>
    </motion.div>
  );
}

export function OverallProgress({ value, label, state }: { value: number; label: string | null; state: string }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="flex items-center gap-1.5 text-stone-300"><Gauge size={14} className="text-gold-400" />{label ?? (state === "queued" ? "대기열" : "진행률")}</span>
        <span className="font-mono text-lg font-bold text-gold-300">{(value * 100).toFixed(1)}%</span>
      </div>
      <ProgressBar value={value} className="h-3" glow color={state === "failed" ? "var(--color-lose)" : state === "cancelled" ? "var(--color-push)" : "linear-gradient(90deg,#B08D2A,#F5DE8A)"} />
    </div>
  );
}
