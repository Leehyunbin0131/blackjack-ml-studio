// SessionStats + HistoryLog
import { AnimatePresence, motion } from "framer-motion";
import { BarChart3, History } from "lucide-react";
import type { CardView, GameState, RoundRecord } from "../../api/types";
import { ACTION_COLORS, ACTION_KO, OUTCOME_META } from "../../lib/modelMeta";
import { money, pct, signedMoney } from "../../lib/format";
import { Panel, StatTile } from "../common/ui";
import { SUIT_CHAR, isRed } from "./PlayingCard";

export function SessionStats({ state }: { state: GameState }) {
  const s = state.stats;
  const decided = s.wins + s.losses + s.pushes;
  return (
    <Panel title="세션 통계" icon={<BarChart3 size={16} />} subtitle={`${s.hands}핸드 진행 · 리바이 ${s.rebuys}회`}>
      <div className="grid grid-cols-3 gap-2">
        <StatTile label="승률" value={pct(decided ? s.wins / decided : null)} sub={`${s.wins}승 ${s.losses}패 ${s.pushes}무`} />
        <StatTile label="세션 손익" value={signedMoney(s.net)} tone={s.net > 0 ? "win" : s.net < 0 ? "lose" : "default"} />
        <StatTile label="최고 잔액" value={money(s.peak_bankroll)} tone="gold" />
        <StatTile label="블랙잭" value={s.blackjacks} sub={`버스트 ${s.busts}회`} />
        <StatTile label="최고 연승" value={s.best_streak} sub={`현재 ${s.win_streak}연승`} />
        <StatTile label="최적 전략 일치율" value={pct(s.agreement_rate)} sub={`${s.optimal_agreements}/${s.human_decisions} 결정`} tone="ml" />
      </div>
    </Panel>
  );
}

function MiniCard({ c }: { c: CardView }) {
  if (c.hidden) return <span className="inline-block rounded bg-[#6E1423] px-1 text-[11px] text-transparent">??</span>;
  return (
    <span className={`inline-flex items-center rounded bg-ivory px-1 font-mono text-[11px] font-bold leading-[18px] ${isRed(c.suit) ? "text-suit-red" : "text-suit-black"}`}>
      {c.rank}{SUIT_CHAR[c.suit]}
    </span>
  );
}

function Row({ r }: { r: RoundRecord }) {
  const meta = OUTCOME_META[r.outcome];
  const color = meta.tone === "lose" ? "text-lose" : meta.tone === "push" ? "text-push" : meta.tone === "bj" ? "text-gold-300" : "text-win";
  return (
    <motion.li layout initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} className="rounded-lg border border-white/5 bg-black/25 px-3 py-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-mono text-stone-500">#{r.round}</span>
        <span className={`font-bold ${color}`}>{meta.en}</span>
        <span className="text-stone-400">베팅 {money(r.bet)}</span>
        <span className={`ml-auto font-mono font-bold ${r.net > 0 ? "text-win" : r.net < 0 ? "text-lose" : "text-stone-300"}`}>{signedMoney(r.net)}</span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-400">
        <span className="flex items-center gap-0.5">P {r.player_cards.map((c) => <MiniCard key={c.id} c={c} />)} <b className="ml-1 text-stone-200">{r.player_total}</b></span>
        <span className="flex items-center gap-0.5">D {r.dealer_cards.map((c) => <MiniCard key={c.id} c={c} />)} <b className="ml-1 text-stone-200">{r.dealer_total}</b></span>
      </div>
      {r.decisions.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {r.decisions.map((d, i) => (
            <span key={i} title={`최적: ${ACTION_KO[d.optimal]}`}
              className={`rounded px-1.5 py-px text-[10px] font-bold ${d.agreed ? "bg-white/5" : "bg-lose/15 ring-1 ring-lose/40"}`}
              style={{ color: ACTION_COLORS[d.action] }}>
              {d.soft ? "S" : ""}{d.player_total} vs {d.dealer_up === 11 ? "A" : d.dealer_up} → {ACTION_KO[d.action]}{d.agreed ? " ✓" : ` ✗(${ACTION_KO[d.optimal]})`}{d.source === "autopilot" ? " · AI" : ""}
            </span>
          ))}
        </div>
      )}
    </motion.li>
  );
}

export function HistoryLog({ history }: { history: RoundRecord[] }) {
  return (
    <Panel title="라운드 기록" icon={<History size={16} />} subtitle="최근 50라운드 · 최신순" bodyClass="p-3">
      {history.length === 0 ? (
        <p className="py-6 text-center text-sm text-stone-500">아직 진행한 라운드가 없습니다.</p>
      ) : (
        <ul className="scroll-thin max-h-[360px] space-y-1.5 overflow-y-auto pr-1">
          <AnimatePresence initial={false}>{history.map((r) => <Row key={r.round} r={r} />)}</AnimatePresence>
        </ul>
      )}
    </Panel>
  );
}
