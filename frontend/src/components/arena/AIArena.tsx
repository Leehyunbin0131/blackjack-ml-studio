// AIArena · ArenaForm · BankrollRace · Podium · Leaderboard
import { motion } from "framer-motion";
import { ChevronDown, Crown, Flag, Loader2, Medal, Play, SlidersHorizontal, Square, Swords, TrendingUp } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, ApiError, errMsg } from "../../api/client";
import type { ArenaParams, ArenaResult, ArenaStanding, BetPolicy, ModelId } from "../../api/types";
import { useModels } from "../../context/ModelsContext";
import { cancelNotice, isTerminal, useJob } from "../../hooks/useJob";
import { audio } from "../../lib/audio";
import { money, pct, signedMoney, signedPct } from "../../lib/format";
import { BET_POLICY_KO, MODEL_COLORS, MODEL_IDS, MODEL_NAMES } from "../../lib/modelMeta";
import { Badge, ChartBox, EmptyState, MoreToggle, Panel, ProgressBar, SectionTitle, Segmented, Select, Slider, Toggle, axisProps, chartTooltipStyle } from "../common/ui";

const DEFAULT_MODELS: ModelId[] = ["random", "simple17", "logistic", "knn", "svc", "rf", "qlearning", "mlp", "optimal"];

function ArenaForm({ p, setP, available, nModels, running, onRun, onCancel, starting }: {
  p: ArenaParams; setP: (p: ArenaParams) => void; available: Set<ModelId>; nModels: number; running: boolean; onRun: () => void; onCancel: () => void; starting: boolean;
}) {
  const [open, setOpen] = useState(false);
  const locked = running || starting;
  const toggle = (id: ModelId) => setP({ ...p, models: p.models.includes(id) ? p.models.filter((m) => m !== id) : [...p.models, id] });
  return (
    <Panel title="대결 설정" icon={<Swords size={16} />} subtitle="공통 난수(CRN)로 모든 모델이 동일한 카드를 받습니다">
      <div className="space-y-3">
        <Segmented<BetPolicy> value={p.bet_policy} onChange={(v) => setP({ ...p, bet_policy: v })} disabled={locked}
          options={[{ value: "flat", label: "고정 베팅" }, { value: "ml_kelly", label: "ML 켈리" }, { value: "q_bet", label: "Q-러닝" }]} />
        {running
          ? <button onClick={onCancel} className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-lose/90 px-4 py-3 text-sm font-bold text-white"><Square size={14} />취소</button>
          : <button onClick={onRun} disabled={starting || nModels === 0} className="btn-gold flex w-full items-center justify-center gap-1.5 rounded-xl px-5 py-3 text-base font-black disabled:opacity-40">
              {starting ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}대결 시작
            </button>}
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-400">
          <span>참가 {nModels}개 모델 · {p.hands.toLocaleString()}핸드 · 기본 {money(p.bet)} · 시작 {money(p.bankroll)} · 시드 {p.seed} · {BET_POLICY_KO[p.bet_policy]}</span>
          <button type="button" aria-expanded={open} onClick={() => { audio.play("click"); setOpen(!open); }}
            className="ml-auto flex items-center gap-1 rounded-lg border border-gold-500/30 px-2.5 py-1 font-bold text-stone-200 hover:bg-white/5">
            <SlidersHorizontal size={12} />세부 설정<ChevronDown size={12} className={`transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
        </div>
      </div>
      {open && (
      <fieldset disabled={locked} className="mt-4 space-y-4 border-t border-gold-500/10 pt-4 disabled:opacity-60">
        <div className="grid gap-4 md:grid-cols-2">
          <Slider label="핸드 수" value={p.hands} min={100} max={50000} step={100} format={(v) => v.toLocaleString()} onChange={(v) => setP({ ...p, hands: v })} />
          <Slider label="기본 베팅" value={p.bet} min={10} max={500} step={5} format={(v) => money(v)} onChange={(v) => setP({ ...p, bet: v })} />
          <Slider label="시작 자금" value={p.bankroll} min={100} max={100000} step={100} format={(v) => money(v)} onChange={(v) => setP({ ...p, bankroll: v })} />
          <label className="block">
            <div className="mb-1 text-xs text-stone-300">랜덤 시드</div>
            <input type="number" value={p.seed} onChange={(e) => setP({ ...p, seed: Math.round(Number(e.target.value) || 0) })}
              className="w-full rounded-lg border border-gold-500/25 bg-black/40 px-2.5 py-1.5 font-mono text-sm text-ivory outline-none focus:border-gold-400" />
          </label>
        </div>
        <div>
          <div className="mb-1.5 text-xs text-stone-300">참가 모델</div>
          <div className="flex flex-wrap gap-1.5">
            {MODEL_IDS.map((id) => {
              const on = p.models.includes(id);
              const ok = available.has(id);
              return (
                <button key={id} type="button" disabled={!ok} onClick={() => { audio.play("click"); toggle(id); }}
                  className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-30 ${on ? "bg-white/10" : "opacity-55"}`}
                  style={{ borderColor: on ? MODEL_COLORS[id] : "#ffffff22", color: on ? MODEL_COLORS[id] : "#d6d3d1" }} title={ok ? "" : "학습되지 않은 모델"}>
                  <i className="h-2 w-2 rounded-full" style={{ background: MODEL_COLORS[id] }} />{MODEL_NAMES[id]}
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4 rounded-xl border border-gold-500/20 bg-black/25 px-3 py-2.5">
          <span className="text-xs font-bold text-stone-200">베팅 정책</span>
          <Select<BetPolicy> value={p.bet_policy} onChange={(v) => setP({ ...p, bet_policy: v })}
            options={[{ value: "flat", label: "고정 베팅 (Flat)" }, { value: "ml_kelly", label: "ML 켈리 동적 베팅 (1×~8×)" }, { value: "q_bet", label: "Q-러닝 동적 베팅 (1×~8×)" }]} />
          <Toggle checked={p.apply_dynamic_to_optimal} disabled={p.bet_policy === "flat"} onChange={(v) => setP({ ...p, apply_dynamic_to_optimal: v })}
            label={<span className="text-xs">최적 기본 전략에도 동적 베팅 적용</span>} />
          <p className="w-full text-[11px] text-stone-500">
            {p.bet_policy === "flat" ? "모든 모델이 기본 베팅액으로 고정 베팅합니다."
              : p.apply_dynamic_to_optimal ? "최적 기본 전략도 동일한 동적 베팅을 사용합니다."
              : "최적 기본 전략은 고정 베팅으로 남아, ‘동적 ML 베팅 vs 고정 최적 전략’ 벤치마크가 됩니다."}
          </p>
        </div>
      </fieldset>
      )}
    </Panel>
  );
}

function BankrollRace({ res }: { res: ArenaResult }) {
  const ids = Object.keys(res.series.bankrolls) as ModelId[];
  const data = useMemo(() => res.series.hand.map((h, i) => {
    const row: Record<string, number> = { hand: h };
    for (const id of ids) { const v = res.series.bankrolls[id]?.[i]; if (v !== undefined) row[id] = v; }
    return row;
  }), [res, ids]);
  return (
    <ChartBox h={420}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 10, right: 16, left: 8, bottom: 6 }}>
          <CartesianGrid stroke="#ffffff0d" />
          <XAxis dataKey="hand" type="number" domain={[0, res.hands_total]} {...axisProps} tickFormatter={(v: number) => v.toLocaleString()} />
          <YAxis {...axisProps} tickFormatter={(v: number) => `$${Math.round(v).toLocaleString()}`} width={70} />
          <ReferenceLine y={res.starting_bankroll} stroke="#78716c" strokeDasharray="4 4" label={{ value: "시작 자금", fill: "#78716c", fontSize: 10, position: "insideTopLeft" }} />
          <Tooltip {...chartTooltipStyle} labelFormatter={(v) => `${Number(v).toLocaleString()}번째 핸드`}
            formatter={(v, n) => [money(Number(v)), MODEL_NAMES[n as ModelId] ?? String(n)]} itemSorter={(it) => -Number(it.value)} />
          <Legend wrapperStyle={{ fontSize: 12 }} formatter={(v) => MODEL_NAMES[v as ModelId] ?? v} />
          {ids.map((id) => (
            <Line key={id} type="monotone" dataKey={id} stroke={MODEL_COLORS[id]} dot={false} isAnimationActive={false}
              strokeWidth={id === "optimal" ? 3 : 1.8} strokeDasharray={id === "optimal" ? "7 4" : undefined} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </ChartBox>
  );
}

function Podium({ standings }: { standings: ArenaStanding[] }) {
  const top = standings.slice(0, 3);
  const order = [top[1], top[0], top[2]].filter(Boolean) as ArenaStanding[];
  const H: Record<number, number> = { 0: 150, 1: 110, 2: 84 };
  const medal = ["#F5DE8A", "#CBD5E1", "#D97706"];
  return (
    <div className="flex items-end justify-center gap-3 pt-6">
      {order.map((s) => {
        const rank = standings.indexOf(s);
        return (
          <div key={s.model_id} className="flex w-32 flex-col items-center">
            <motion.div initial={{ y: -20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.2 + (2 - rank) * 0.15 }} className="mb-2 text-center">
              {rank === 0 ? <Crown className="mx-auto text-gold-300 drop-shadow-[0_0_8px_rgba(245,222,138,.8)]" /> : <Medal className="mx-auto" style={{ color: medal[rank] }} />}
              <div className="mt-1 text-sm font-bold" style={{ color: MODEL_COLORS[s.model_id] }}>{s.name_ko}</div>
              <div className={`font-mono text-xs ${s.net >= 0 ? "text-win" : "text-lose"}`}>{signedMoney(s.net)}</div>
            </motion.div>
            <motion.div initial={{ height: 0 }} animate={{ height: H[rank] }} transition={{ type: "spring", stiffness: 120, damping: 16 }}
              className="w-full rounded-t-xl border-x-2 border-t-2 text-center"
              style={{ borderColor: medal[rank], background: `linear-gradient(180deg, ${medal[rank]}55, ${medal[rank]}10)` }}>
              <div className="pt-2 font-display text-3xl font-black" style={{ color: medal[rank] }}>{rank + 1}</div>
              <div className="font-mono text-[11px] text-ivory">{money(s.final_bankroll)}</div>
            </motion.div>
          </div>
        );
      })}
    </div>
  );
}

function Leaderboard({ standings, full }: { standings: ArenaStanding[]; full: boolean }) {
  return (
    <div className="scroll-thin overflow-x-auto">
      <table className="w-full whitespace-nowrap text-xs">
        <thead className="text-[11px] text-stone-400">
          <tr className="border-b border-white/5">
            <th className="px-3 py-2 text-left">순위</th><th className="px-2 text-left">모델</th><th className="px-2 text-right">최종 자금</th><th className="px-2 text-right">손익</th>
            {full && <><th className="px-2 text-right">ROI</th><th className="px-2 text-right">베팅 대비 ROI</th><th className="px-2 text-right">평균 베팅</th><th className="px-2 text-right">더블 횟수</th>
              <th className="px-2 text-center">베팅 모드</th></>}
            <th className="px-2 text-right">{full ? "승/무/패" : "승률"}</th>
            {full && <><th className="px-2 text-right">블랙잭</th><th className="px-2 text-right">버스트</th><th className="px-2 text-right">최대 낙폭</th></>}
            <th className="px-2 text-right">최적 일치율</th>
            {full && <th className="px-3 text-right">파산</th>}
          </tr>
        </thead>
        <tbody>
          {standings.map((s, i) => (
            <motion.tr layout key={s.model_id} className={`border-b border-white/5 ${i === 0 ? "bg-gold-500/[0.07]" : ""}`}>
              <td className="px-3 py-2 font-display text-base font-black text-gold-400">{i + 1}</td>
              <td className="px-2"><span className="flex items-center gap-2 font-semibold" style={{ color: MODEL_COLORS[s.model_id] }}><i className="h-2.5 w-2.5 rounded-full" style={{ background: MODEL_COLORS[s.model_id] }} />{s.name_ko}</span></td>
              <td className="px-2 text-right font-mono text-ivory">{money(s.final_bankroll)}</td>
              <td className={`px-2 text-right font-mono font-bold ${s.net >= 0 ? "text-win" : "text-lose"}`}>{signedMoney(s.net)}</td>
              {full && <>
                <td className={`px-2 text-right font-mono ${s.roi >= 0 ? "text-win" : "text-lose"}`}>{signedPct(s.roi)}</td>
                <td className={`px-2 text-right font-mono ${s.roi_on_wagered >= 0 ? "text-win" : "text-lose"}`}>{signedPct(s.roi_on_wagered)}</td>
                <td className="px-2 text-right font-mono text-stone-200">{money(s.avg_bet)}</td>
                <td className="px-2 text-right font-mono text-gold-300">{s.doubles.toLocaleString()}</td>
                <td className="px-2 text-center"><Badge color={s.bet_mode === "dynamic" ? "#22D3EE" : "#94A3B8"}>{s.bet_mode === "dynamic" ? "동적" : "고정"}</Badge></td>
              </>}
              <td className="px-2 text-right font-mono text-stone-300">{full ? `${pct(s.win_rate, 1)} / ${pct(s.push_rate, 1)} / ${pct(s.loss_rate, 1)}` : pct(s.win_rate, 1)}</td>
              {full && <>
                <td className="px-2 text-right font-mono text-stone-300">{s.blackjacks}</td>
                <td className="px-2 text-right font-mono text-stone-300">{s.busts}</td>
                <td className="px-2 text-right font-mono text-rose-300">{money(s.max_drawdown)}</td>
              </>}
              <td className="px-2 text-right font-mono text-ml">{pct(s.agreement_with_optimal)}</td>
              {full && <td className="px-3 text-right font-mono text-stone-400">{s.broke_at_hand != null ? `#${s.broke_at_hand.toLocaleString()}` : "—"}</td>}
            </motion.tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AIArena() {
  const { models, bundleReady } = useModels();
  const available = useMemo(() => new Set((models?.models ?? []).filter((m) => m.available).map((m) => m.id)), [models]);
  const [p, setP] = useState<ArenaParams>({ hands: 2000, bet: 10, bankroll: 1000, seed: 42, models: DEFAULT_MODELS, bet_policy: "flat", apply_dynamic_to_optimal: false });
  const [jobId, setJobId] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<ArenaParams | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [fullCols, setFullCols] = useState(false);
  // `running` also covers the gap between POST /arena/run and the first status, so Start cannot double-launch.
  const { job, error: pollErr, active: running, applyStatus } = useJob(jobId, (j) => { if (j.state === "succeeded") audio.play("win"); });
  const activeModels = useMemo(() => p.models.filter((m) => available.has(m)), [p.models, available]);

  const extractArenaParams = (raw: unknown): ArenaParams | null => {
    const r = raw as Partial<ArenaParams> | null | undefined;
    if (!r || !Array.isArray(r.models) || typeof r.bet_policy !== "string") return null;
    return {
      hands: typeof r.hands === "number" ? r.hands : p.hands,
      bet: typeof r.bet === "number" ? r.bet : p.bet,
      bankroll: typeof r.bankroll === "number" ? r.bankroll : p.bankroll,
      seed: typeof r.seed === "number" ? r.seed : p.seed,
      models: r.models,
      bet_policy: r.bet_policy,
      apply_dynamic_to_optimal: typeof r.apply_dynamic_to_optimal === "boolean" ? r.apply_dynamic_to_optimal : p.apply_dynamic_to_optimal,
    };
  };

  useEffect(() => {
    api.currentJob("arena").then((j) => {
      if (j && !isTerminal(j.state)) {
        const jp = j.kind === "arena" ? (j.params as Partial<ArenaParams> | undefined) : undefined;
        if (jp && Array.isArray(jp.models) && typeof jp.bet_policy === "string") {
          setSubmitted({
            hands: jp.hands ?? 2000, bet: jp.bet ?? 10, bankroll: jp.bankroll ?? 1000, seed: jp.seed ?? 42,
            models: jp.models, bet_policy: jp.bet_policy, apply_dynamic_to_optimal: jp.apply_dynamic_to_optimal ?? false,
          });
        }
        setJobId(j.job_id);
      }
    }).catch(() => {});
  }, []);

  const run = async () => {
    if (!activeModels.length || starting || running) return;
    audio.unlock();
    audio.play("shuffle");
    setErr(null);
    const payload: ArenaParams = { ...p, models: activeModels };
    setSubmitted(payload);
    setStarting(true);
    try {
      const { job_id } = await api.runArena(payload);
      setJobId(job_id);
    } catch (e) {
      if (e instanceof ApiError && e.code === "JOB_RUNNING") {
        const cur = await api.currentJob("arena").catch(() => null);
        setSubmitted(cur?.kind === "arena" ? extractArenaParams(cur.params) : null);
        if (cur) setJobId(cur.job_id);
        setErr("이미 진행 중인 대결에 연결했습니다.");
      } else {
        setSubmitted(null);
        setErr(errMsg(e));
      }
    } finally { setStarting(false); }
  };
  const cancel = async () => {
    if (!jobId) return;
    try {
      const res = await api.cancelJob(jobId);
      applyStatus(res);
      setErr(cancelNotice(res));
    } catch (e) { setErr(errMsg(e)); }
  };

  const jobParams = running && job?.kind === "arena" ? extractArenaParams(job.params) : null;
  const shownP = running || starting ? (jobParams ?? submitted ?? p) : p;
  const shownModelsCount = running || starting ? (jobParams ? jobParams.models.length : submitted ? submitted.models.length : activeModels.length) : activeModels.length;

  const res = job ? ((job.result as ArenaResult | null) ?? job.partial) : null;
  const validRes = res && "standings" in res ? res : null;

  return (
    <div className="space-y-5">
      <SectionTitle kicker="AI ARENA" title="AI 아레나 · 뱅크롤 레이스" desc="동일한 슈, 동일한 카드 — 어떤 모델의 전략과 베팅이 가장 오래 살아남을까요?" />
      {!bundleReady && <EmptyState title="파이프라인을 먼저 실행하세요" message="학습된 ML 모델이 아직 없습니다. 지금은 기본 모델(무작위 · 단순 17 규칙 · 최적 기본 전략)만 대결할 수 있습니다." />}
      <div className="grid gap-5 xl:grid-cols-[420px_minmax(0,1fr)]">
        <div className="space-y-5">
          <ArenaForm p={shownP} setP={setP} available={available} nModels={shownModelsCount} running={running} onRun={() => void run()} onCancel={() => void cancel()} starting={starting} />
          {(err || pollErr) && <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200">{err ?? pollErr}</p>}
          {job?.state === "failed" && <p className="rounded-lg bg-lose/10 px-3 py-2 text-xs text-rose-300">오류: {job.error}</p>}
          {validRes && validRes.standings.length > 0 && (
            <Panel title="시상대" icon={<Crown size={16} />} subtitle={running ? "진행 중 순위" : "최종 순위"}><Podium standings={validRes.standings} /></Panel>
          )}
        </div>
        <Panel title="뱅크롤 레이스" icon={<TrendingUp size={16} />}
          subtitle={validRes ? `${validRes.hands_played.toLocaleString()} / ${validRes.hands_total.toLocaleString()} 핸드 · ${BET_POLICY_KO[validRes.bet_policy ?? "flat"]} · 기본 베팅 ${money(validRes.bet)}` : "대결을 시작하면 실시간으로 자금 곡선이 그려집니다"}
          actions={validRes?.bundle_version ? <Badge color="#D4AF37">{validRes.bundle_version}</Badge> : undefined}>
          {job && (
            <div className="mb-3 flex items-center gap-3">
              <ProgressBar value={job.progress} className="h-2 flex-1" glow />
              <span className="font-mono text-xs text-gold-300">{(job.progress * 100).toFixed(0)}%</span>
              {job.state === "succeeded" && <Badge color="#34D399"><Flag size={11} />완료</Badge>}
              {job.state === "cancelled" && <Badge color="#94A3B8">취소됨</Badge>}
            </div>
          )}
          {validRes ? <BankrollRace res={validRes} /> : (
            <div className="grid h-[420px] place-items-center rounded-xl border border-dashed border-gold-500/20 text-sm text-stone-500">
              {running ? <Loader2 className="animate-spin text-gold-400" /> : "아직 대결 기록이 없습니다"}
            </div>
          )}
        </Panel>
      </div>
      {validRes && validRes.standings.length > 0 && (
        <Panel title="리더보드" icon={<Medal size={16} />} subtitle={fullCols ? "최종 자금 내림차순 · ROI = 손익 / 시작 자금 · 베팅 대비 ROI = 손익 / 총 베팅액" : "최종 자금 내림차순"} bodyClass="p-0"
          actions={<MoreToggle on={fullCols} onChange={setFullCols} label="상세 지표 보기" />}>
          <Leaderboard standings={validRes.standings} full={fullCols} />
        </Panel>
      )}
    </div>
  );
}
