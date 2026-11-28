// AI Coach HUD: pre-deal Bet Coach + in-hand ModelSwitcher / ConfidenceBar / EvCompare / ConsensusVote / MiniStrategyMatrix
import { motion } from "framer-motion";
import { BrainCircuit, CheckCircle2, Loader2, Sparkles, TriangleAlert, Vote } from "lucide-react";
import { useState } from "react";
import type { Action, Advice, BetAdvice, BetPolicy, ModelId, StrategyMap } from "../../../api/types";
import { useModels } from "../../../context/ModelsContext";
import { money, signed, signedPct } from "../../../lib/format";
import { ACTIONS, ACTION_COLORS, ACTION_EN, ACTION_KO, FALLBACK_MODELS, MODEL_COLORS, MODEL_NAMES } from "../../../lib/modelMeta";
import { Panel, Segmented, Select } from "../../common/ui";

export function ModelSwitcher({ value, onChange }: { value: ModelId; onChange: (m: ModelId) => void }) {
  const { models } = useModels();
  const avail = models?.models.filter((m) => m.available) ?? [];
  const opts = (avail.length ? avail.map((m) => ({ value: m.id, label: m.name_ko })) : FALLBACK_MODELS.map((id) => ({ value: id, label: MODEL_NAMES[id] })));
  return <Select value={value} options={opts} onChange={onChange} className="max-w-[190px]" />;
}

export function ConfidenceBar({ p, compact }: { p: Record<Action, number>; compact?: boolean }) {
  return (
    <div className={`flex w-full overflow-hidden rounded-full bg-white/5 ${compact ? "h-2" : "h-6"}`}>
      {ACTIONS.map((a) => p[a] > 0.001 && (
        <motion.div key={a} className="flex items-center justify-center overflow-hidden text-[10px] font-black text-black/80"
          style={{ background: ACTION_COLORS[a] }} initial={false} animate={{ width: `${p[a] * 100}%` }} transition={{ type: "spring", stiffness: 140, damping: 22 }}>
          {!compact && p[a] > 0.14 && `${ACTION_EN[a]} ${(p[a] * 100).toFixed(0)}%`}
        </motion.div>
      ))}
    </div>
  );
}

function EvCompare({ advice }: { advice: Advice }) {
  const o = advice.optimal;
  const rows: { a: Action; ev: number | null }[] = [
    { a: "stand", ev: o.ev_stand }, { a: "hit", ev: o.ev_hit }, { a: "double", ev: advice.can_double ? o.ev_double : null },
  ];
  const scale = Math.max(0.25, ...rows.map((r) => Math.abs(r.ev ?? 0)));
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] text-stone-400">
        <span>행동별 기대값 (EV, 베팅 1단위 기준)</span>
        <span>스탠드 승률 {(o.p_win_stand * 100).toFixed(1)}%</span>
      </div>
      {rows.map(({ a, ev }) => {
        const best = a === o.action;
        return (
          <div key={a} className="flex items-center gap-2 text-xs">
            <span className="w-12 font-bold" style={{ color: ACTION_COLORS[a] }}>{ACTION_KO[a]}</span>
            <div className="relative h-4 flex-1 rounded bg-white/5">
              <div className="absolute inset-y-0 left-1/2 w-px bg-white/25" />
              {ev != null && (
                <motion.div className="absolute inset-y-0.5 rounded-sm" initial={false}
                  animate={{ left: ev >= 0 ? "50%" : `${50 - (Math.abs(ev) / scale) * 50}%`, width: `${(Math.abs(ev) / scale) * 50}%` }}
                  style={{ background: ACTION_COLORS[a], opacity: best ? 1 : 0.55, boxShadow: best ? `0 0 10px ${ACTION_COLORS[a]}` : undefined }} />
              )}
            </div>
            <span className={`w-14 text-right font-mono ${best ? "font-bold text-ivory" : "text-stone-400"}`}>{ev == null ? "불가" : signed(ev, 3)}</span>
          </div>
        );
      })}
    </div>
  );
}

function ConsensusVote({ c }: { c: NonNullable<Advice["consensus"]> }) {
  const total = c.stand + c.hit + c.double || 1;
  return (
    <div>
      <div className="mb-1 flex items-center gap-1.5 text-[11px] text-stone-400"><Vote size={13} />학습 모델 다수결 투표</div>
      <div className="flex gap-1.5">
        {ACTIONS.map((a) => (
          <div key={a} className={`flex-1 rounded-lg border px-2 py-1.5 text-center ${c.action === a ? "bg-white/8" : "border-white/5 opacity-60"}`}
            style={c.action === a ? { borderColor: ACTION_COLORS[a] } : undefined}>
            <div className="text-[10px] font-bold" style={{ color: ACTION_COLORS[a] }}>{ACTION_EN[a]}</div>
            <div className="font-mono text-lg font-bold text-ivory">{c[a]}</div>
            <div className="h-1 rounded bg-white/5"><div className="h-full rounded" style={{ width: `${(c[a] / total) * 100}%`, background: ACTION_COLORS[a] }} /></div>
          </div>
        ))}
      </div>
      <div className={`mt-1.5 flex items-center gap-1 text-[11px] font-bold ${c.agrees_with_optimal ? "text-win" : "text-lose"}`}>
        {c.agrees_with_optimal ? <CheckCircle2 size={13} /> : <TriangleAlert size={13} />}
        {c.agrees_with_optimal ? "합의 결과가 최적 전략과 일치합니다" : "합의 결과가 최적 전략과 다릅니다"}
      </div>
    </div>
  );
}

export function MiniStrategyMatrix({ map, cell, title }: { map: StrategyMap | undefined; cell?: Advice["matrix_cell"]; title?: string }) {
  const [type, setType] = useState<"hard" | "soft" | null>(null);
  const t = type ?? cell?.hand_type ?? "hard";
  if (!map) return <p className="text-xs text-stone-500">전략 맵을 불러오는 중…</p>;
  const grid = map[t];
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-[11px] text-stone-400">{title ?? `${MODEL_NAMES[map.model_id]} 전략 맵 (2장 기준)`}</span>
        <Segmented size="xs" value={t} onChange={setType} options={[{ value: "hard", label: "하드" }, { value: "soft", label: "소프트" }]} />
      </div>
      <div className="inline-grid w-full gap-px rounded-md bg-black/40 p-1" style={{ gridTemplateColumns: `22px repeat(${map.cols.length}, minmax(0,1fr))` }}>
        <span />
        {map.cols.map((c) => <span key={c} className="text-center text-[9px] font-bold text-stone-400">{c === 11 ? "A" : c}</span>)}
        {grid.rows.map((r, ri) => (
          <Row key={r} label={t === "soft" ? `S${r}` : `${r}`} cells={grid.action[ri]} cols={map.cols}
            active={cell && cell.hand_type === t && cell.row_total === r ? cell.col_up : null} />
        ))}
      </div>
      <div className="mt-1.5 flex gap-3 text-[10px] text-stone-400">
        {ACTIONS.map((a) => <span key={a} className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm" style={{ background: ACTION_COLORS[a] }} />{ACTION_KO[a]}</span>)}
      </div>
    </div>
  );
}

function Row({ label, cells, cols, active }: { label: string; cells: Action[]; cols: number[]; active: number | null }) {
  return (
    <>
      <span className="pr-1 text-right text-[9px] font-bold leading-[13px] text-stone-400">{label}</span>
      {cells.map((a, ci) => {
        const on = active === cols[ci];
        return (
          <span key={ci} className={`relative h-[13px] rounded-[2px] ${on ? "z-10 scale-150 ring-2 ring-white" : ""}`}
            style={{ background: ACTION_COLORS[a], opacity: on ? 1 : 0.78, boxShadow: on ? "0 0 10px #fff" : undefined }} title={`${label} vs ${cols[ci] === 11 ? "A" : cols[ci]}: ${ACTION_KO[a]}`} />
        );
      })}
    </>
  );
}

function BetCoach({ betAdvice, stale, loading, error, policy, setPolicy, baseUnit, setBaseUnit }: {
  betAdvice: BetAdvice | null; stale: boolean; loading: boolean; error: string | null; policy: BetPolicy; setPolicy: (p: BetPolicy) => void;
  baseUnit: number; setBaseUnit: (n: number) => void;
}) {
  const b = betAdvice;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented value={policy} onChange={setPolicy} options={[{ value: "ml_kelly", label: "ML 켈리" }, { value: "q_bet", label: "Q-러닝" }]} />
        <Segmented size="xs" value={String(baseUnit)} onChange={(v) => setBaseUnit(Number(v))}
          options={[10, 25, 50, 100].map((v) => ({ value: String(v), label: `$${v}` }))} />
      </div>
      {error && <p className="rounded-lg bg-lose/10 px-3 py-2 text-xs text-rose-300">{error}</p>}
      {!b && !error && <p className="flex items-center gap-2 text-xs text-stone-400"><Loader2 size={14} className="animate-spin" />슈 상태를 분석하는 중…</p>}
      {b && (
        <>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-black/30 py-1.5"><div className="text-[10px] text-stone-400">트루 카운트</div>
              <div className={`font-mono text-lg font-bold ${b.shoe_true_count >= 1 ? "text-win" : b.shoe_true_count <= -1 ? "text-lose" : "text-ivory"}`}>{signed(b.shoe_true_count, 2)}</div></div>
            <div className="rounded-lg bg-black/30 py-1.5"><div className="text-[10px] text-stone-400">예측 엣지</div>
              <div className={`font-mono text-lg font-bold ${b.predicted_edge > 0 ? "text-win" : "text-lose"}`}>{signedPct(b.predicted_edge)}</div></div>
            <div className="rounded-lg bg-black/30 py-1.5"><div className="text-[10px] text-stone-400">남은 덱</div>
              <div className="font-mono text-lg font-bold text-ivory">{b.decks_remaining.toFixed(1)}</div></div>
          </div>
          <div className="flex items-center gap-1.5">
            {([1, 2, 4, 8] as const).map((m) => {
              const on = m === b.recommended_multiplier;
              return (
                <motion.div key={m} animate={{ scale: on ? 1.08 : 1 }}
                  className={`flex-1 rounded-lg border py-1.5 text-center font-display text-lg font-black ${on ? "btn-gold border-gold-300" : "border-white/10 text-stone-500"}`}>
                  {m}×
                </motion.div>
              );
            })}
          </div>
          <div className="flex items-center justify-between rounded-lg border border-gold-500/25 bg-gold-500/5 px-3 py-2">
            <div>
              <div className="text-[10px] text-stone-400">추천 베팅액 · {policy === "ml_kelly" ? "ML 켈리" : "Q-러닝"}</div>
              <div className="font-display text-2xl font-black gold-text">{money(b.recommended_bet)}</div>
              <div className="text-[10px] text-stone-500">켈리 {b.ml_kelly.multiplier}× {money(b.ml_kelly.bet)} · Q {b.q_bet.multiplier}× {money(b.q_bet.bet)}</div>
            </div>
            <span className="rounded-lg border border-ml/30 bg-ml/10 px-2.5 py-1 text-[11px] font-semibold text-cyan-200">
              칩 바에서 바로 적용
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-stone-400">{b.reason_ko}</p>
        </>
      )}
      {(loading || stale) && b && <div className="text-right text-[10px] text-stone-500">업데이트 중…</div>}
    </div>
  );
}

export function CoachHUD(props: {
  phase: string; advice: Advice | null; adviceError: string | null; selected: ModelId; setSelected: (m: ModelId) => void;
  betAdvice: BetAdvice | null; betStale: boolean; betLoading: boolean; betError: string | null; policy: BetPolicy; setPolicy: (p: BetPolicy) => void;
  baseUnit: number; setBaseUnit: (n: number) => void; autopilot?: boolean; trueCount?: number;
}) {
  const { maps } = useModels();
  const { advice, selected } = props;
  const inHand = props.phase === "player_turn";
  const sel = advice?.models.find((m) => m.model_id === selected) ?? advice?.models.find((m) => m.model_id === advice.selected);

  // During autopilot, lock CoachHUD to a compact fixed-height summary so the right sidebar never jumps.
  if (props.autopilot) {
    return (
      <Panel title="AI 코치 · 자동 진행 요약" icon={<BrainCircuit size={16} />}
        subtitle="자동 진행 중에는 화면 흔들림을 막기 위해 핵심만 표시합니다"
        actions={<ModelSwitcher value={selected} onChange={props.setSelected} />}>
        <div className="grid h-[74px] grid-cols-3 items-center gap-2 text-center">
          <div className="rounded-lg bg-black/30 px-2 py-2">
            <div className="text-[10px] text-stone-400">현재 행동</div>
            <div className="mt-0.5 font-display text-base font-black" style={{ color: sel ? ACTION_COLORS[sel.action] : "#a8a29e" }}>
              {sel ? ACTION_EN[sel.action] : inHand ? "계산 중" : "대기"}
            </div>
          </div>
          <div className="rounded-lg bg-black/30 px-2 py-2">
            <div className="text-[10px] text-stone-400">신뢰도</div>
            <div className="mt-0.5 font-mono text-base font-bold text-ivory">
              {sel ? `${(sel.confidence * 100).toFixed(0)}%` : "—"}
            </div>
          </div>
          <div className="rounded-lg bg-black/30 px-2 py-2">
            <div className="text-[10px] text-stone-400">트루 카운트</div>
            <div className={`mt-0.5 font-mono text-base font-bold ${(props.trueCount ?? 0) >= 1 ? "text-win" : (props.trueCount ?? 0) <= -1 ? "text-lose" : "text-ivory"}`}>
              {signed(props.trueCount ?? 0, 1)}
            </div>
          </div>
        </div>
      </Panel>
    );
  }

  return (
    <Panel title={inHand ? "AI 코치 · 행동 추천" : "AI 베팅 코치"} icon={inHand ? <BrainCircuit size={16} /> : <Sparkles size={16} />}
      subtitle={inHand ? "모델별 확률 · 기대값 · 합의 투표" : "슈 상태(트루 카운트) 기반 동적 베팅 배수 추천"}
      actions={<ModelSwitcher value={selected} onChange={props.setSelected} />}>
      {!inHand ? (
        <BetCoach betAdvice={props.betAdvice} stale={props.betStale} loading={props.betLoading} error={props.betError} policy={props.policy} setPolicy={props.setPolicy}
          baseUnit={props.baseUnit} setBaseUnit={props.setBaseUnit} />
      ) : !advice ? (
        <p className="flex items-center gap-2 text-sm text-stone-400">
          {props.adviceError ? <span className="text-rose-300">{props.adviceError}</span> : <><Loader2 size={14} className="animate-spin" />모델 추론 중…</>}
        </p>
      ) : (
        <div className="space-y-4">
          {sel && (
            <div>
              <div className="mb-1.5 flex items-end justify-between">
                <div>
                  <div className="text-[11px] text-stone-400">{sel.name_ko} 추천</div>
                  <div className="font-display text-3xl font-black tracking-wider" style={{ color: ACTION_COLORS[sel.action] }}>{ACTION_EN[sel.action]}</div>
                </div>
                <div className="text-right text-[11px] text-stone-400">
                  신뢰도 <b className="font-mono text-ivory">{(sel.confidence * 100).toFixed(1)}%</b><br />
                  최적: <b style={{ color: ACTION_COLORS[advice.optimal.action] }}>{ACTION_KO[advice.optimal.action]}</b> · {sel.latency_ms.toFixed(2)}ms
                </div>
              </div>
              <ConfidenceBar p={{ stand: sel.p_stand, hit: sel.p_hit, double: sel.p_double }} />
              {!advice.can_double && <p className="mt-1 text-[10px] text-stone-500">3장 이상이거나 잔액 부족으로 더블이 마스킹되었습니다.</p>}
            </div>
          )}
          <EvCompare advice={advice} />
          <div className="space-y-1">
            <div className="text-[11px] text-stone-400">전체 모델 비교</div>
            {advice.models.map((m) => (
              <button key={m.model_id} type="button" onClick={() => props.setSelected(m.model_id)}
                className={`grid w-full grid-cols-[96px_1fr_44px] items-center gap-2 rounded-md px-1.5 py-1 text-left text-[11px] transition hover:bg-white/5 ${m.model_id === selected ? "bg-white/8 ring-1 ring-gold-500/40" : ""}`}>
                <span className="flex items-center gap-1.5 truncate text-stone-300"><i className="h-2 w-2 shrink-0 rounded-full" style={{ background: MODEL_COLORS[m.model_id] }} />{m.name_ko}</span>
                <ConfidenceBar compact p={{ stand: m.p_stand, hit: m.p_hit, double: m.p_double }} />
                <span className="text-right font-bold" style={{ color: ACTION_COLORS[m.action] }}>{ACTION_KO[m.action]}</span>
              </button>
            ))}
          </div>
          {advice.consensus ? <ConsensusVote c={advice.consensus} /> : <p className="text-[11px] text-stone-500">학습된 ML 모델이 없어 합의 투표를 생략합니다. (기본: 최적·단순17·무작위)</p>}
          <MiniStrategyMatrix map={maps[selected] ?? maps.optimal} cell={advice.matrix_cell} />
        </div>
      )}
    </Panel>
  );
}
