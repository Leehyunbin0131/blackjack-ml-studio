// BetSpot (felt circle with chip stacks) · ChipTray (betting controls) · ActionBar (HIT/STAND/DOUBLE)
import { AnimatePresence, motion } from "framer-motion";
import { Coins, Eraser, Hand as HandIcon, Layers, Loader2, Repeat, Sparkles, Square, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { audio } from "../../lib/audio";
import { money } from "../../lib/format";
import { CHIP_DENOMS, Chip, ChipStack, decompose } from "./Chip";

export type SettleTone = "win" | "bj" | "lose" | "push" | null;

export function BetSpot({ roundKey, amount, staged, doubled, doubleDelay, settleTone, payout, settleDelay }: {
  roundKey: string; amount: number; staged: boolean; doubled: boolean; doubleDelay: number | null; settleTone: SettleTone; payout: number; settleDelay: number;
}) {
  const base = doubled ? amount / 2 : amount;
  const losing = settleTone === "lose";
  const winnings = settleTone === "win" || settleTone === "bj" ? payout - amount : 0;
  return (
    <div className="relative flex h-[132px] w-[200px] items-end justify-center">
      <div className={`absolute bottom-0 left-1/2 h-[92px] w-[150px] -translate-x-1/2 rounded-[50%] border-2 ${staged ? "border-gold-300/70" : "border-gold-400/45"} bg-black/10 shadow-[inset_0_0_20px_rgba(0,0,0,.35)]`}>
        <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 text-center font-display text-[11px] font-bold tracking-[0.3em] text-gold-400/35">BET</span>
      </div>
      <motion.div key={roundKey} className="relative z-10 mb-5 flex items-end gap-1.5"
        animate={losing ? { y: -260, opacity: 0, scale: 0.7 } : { y: 0, opacity: 1, scale: 1 }}
        transition={{ delay: losing ? settleDelay : 0, duration: 0.6, ease: "easeIn" }}>
        {amount > 0 && <ChipStack chips={decompose(base)} size={46} from={{ x: 0, y: 140 }} />}
        <AnimatePresence>
          {doubled && (
            <motion.div key="dbl" initial={{ x: 60, y: 130, opacity: 0, rotate: 30 }} animate={{ x: 0, y: 0, opacity: 1, rotate: 0 }}
              transition={{ type: "spring", stiffness: 220, damping: 18, delay: doubleDelay ?? 0 }}>
              <ChipStack chips={decompose(base)} size={46} delay={doubleDelay ?? 0} from={{ x: 0, y: 0 }} />
            </motion.div>
          )}
          {winnings > 0 && (
            <motion.div key="win" initial={{ y: -240, opacity: 0, scale: 0.7 }} animate={{ y: 0, opacity: 1, scale: 1 }}
              transition={{ type: "spring", stiffness: 160, damping: 16, delay: settleDelay }}>
              <ChipStack chips={decompose(winnings)} size={46} delay={settleDelay} from={{ x: 0, y: 0 }} />
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
      <AnimatePresence>
        {amount > 0 && (
          <motion.div key={amount} initial={{ y: 6, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute -bottom-3 left-1/2 z-20 -translate-x-1/2 rounded-full border border-gold-500/50 bg-black/75 px-3 py-0.5 font-mono text-sm font-bold text-gold-300 shadow-lg">
            {money(amount)}{doubled && <span className="ml-1 text-[10px] text-gold-400">×2</span>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function TrayButton({ onClick, disabled, children, hint, variant = "ghost", ariaBusy, title }: {
  onClick: () => void; disabled?: boolean; children: ReactNode; hint?: string; variant?: "ghost" | "gold" | "ml"; ariaBusy?: boolean; title?: string;
}) {
  const cls = variant === "gold"
    ? "btn-gold px-6 text-base"
    : variant === "ml"
      ? "border border-ml/50 bg-ml/10 text-cyan-100 hover:border-ml hover:bg-ml/20"
      : "border border-gold-500/30 bg-black/35 text-stone-200 hover:border-gold-400 hover:text-ivory";
  return (
    <button type="button" disabled={disabled} aria-busy={ariaBusy} title={title} onClick={() => { audio.unlock(); audio.play("click"); onClick(); }}
      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold transition disabled:cursor-not-allowed disabled:opacity-35 ${cls}`}>
      {children}
      {hint && <kbd className="ml-1 rounded border border-current/30 px-1 text-[10px] font-medium opacity-70">{hint}</kbd>}
    </button>
  );
}

export function ChipTray({ pending, bankroll, maxBet, lastBet, disabled, onAdd, onClear, onRebet, onAllIn, onDeal, recommendedBet, recommendedMult, recommendedStale, onApplyRecommended }: {
  pending: number; bankroll: number; maxBet: number; lastBet: number; disabled: boolean;
  onAdd: (v: number) => void; onClear: () => void; onRebet: () => void; onAllIn: () => void; onDeal: () => void;
  recommendedBet?: number | null; recommendedMult?: number | null; recommendedStale?: boolean; onApplyRecommended?: (bet: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <div className="flex items-end gap-2 rounded-2xl border border-gold-600/40 bg-gradient-to-b from-mahogany-700 to-mahogany-900 px-3 py-2 shadow-[inset_0_2px_6px_rgba(0,0,0,.6)]">
        {CHIP_DENOMS.map((d) => {
          const can = !disabled && pending + d <= Math.min(maxBet, bankroll);
          return (
            <motion.button key={d} type="button" disabled={!can} whileHover={can ? { y: -6, rotate: -4 } : undefined} whileTap={can ? { scale: 0.9 } : undefined}
              onClick={() => { audio.unlock(); audio.play("chip"); onAdd(d); }}
              className="rounded-full disabled:cursor-not-allowed disabled:opacity-30" aria-label={`$${d} 칩 추가`}>
              <Chip value={d} size={58} />
            </motion.button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <TrayButton onClick={onClear} disabled={disabled || pending === 0}><Eraser size={15} />Clear</TrayButton>
        <TrayButton onClick={onRebet} disabled={disabled || lastBet <= 0 || lastBet > bankroll}><Repeat size={15} />Rebet</TrayButton>
        <TrayButton onClick={onAllIn} disabled={disabled || bankroll < 10}><Coins size={15} />All-In</TrayButton>
        {recommendedBet != null && onApplyRecommended && (
          <TrayButton
            onClick={() => { audio.play("chips_stack"); onApplyRecommended(recommendedBet); }}
            disabled={disabled || !!recommendedStale}
            ariaBusy={!!recommendedStale}
            variant="ml"
            title="현재 슈의 트루 카운트에 맞춘 AI 추천 베팅액을 바로 적용합니다">
            {recommendedStale ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} className="text-ml" />}
            <span>추천 베팅 적용</span>
            <span className="font-mono text-xs text-gold-300">{money(recommendedBet)}{recommendedMult ? ` (${recommendedMult}×)` : ""}</span>
          </TrayButton>
        )}
        <TrayButton onClick={onDeal} disabled={disabled || (pending < 10 && !(lastBet > 0 && lastBet <= bankroll))} variant="gold" hint="Space">
          <Layers size={17} />Deal
        </TrayButton>
      </div>
    </div>
  );
}

function ActionButton({ label, ko, hotkey, color, onClick, disabled, icon, recommended }: {
  label: string; ko: string; hotkey: string; color: string; onClick: () => void; disabled: boolean; icon: ReactNode; recommended?: boolean;
}) {
  return (
    <motion.button type="button" disabled={disabled} whileHover={!disabled ? { y: -3 } : undefined} whileTap={!disabled ? { scale: 0.95 } : undefined}
      onClick={() => { audio.unlock(); audio.play("click"); onClick(); }}
      className="relative min-w-[132px] rounded-2xl border-2 px-5 py-3 text-left transition disabled:cursor-not-allowed disabled:opacity-30"
      style={{ borderColor: color, background: `linear-gradient(180deg, ${color}38, ${color}12)`, boxShadow: recommended && !disabled ? `0 0 0 3px ${color}55, 0 0 24px ${color}88` : undefined }}>
      {recommended && !disabled && (
        <span className="absolute -top-2.5 right-2 rounded-full px-1.5 py-0.5 text-[9px] font-black tracking-wider text-black" style={{ background: color }}>AI 추천</span>
      )}
      <div className="flex items-center gap-2">
        <span style={{ color }}>{icon}</span>
        <span className="font-display text-xl font-black tracking-wider text-ivory">{label}</span>
        <kbd className="ml-auto rounded border border-white/25 px-1.5 text-[11px] text-stone-300">{hotkey}</kbd>
      </div>
      <div className="mt-0.5 text-[11px] text-stone-300">{ko}</div>
    </motion.button>
  );
}

export function ActionBar({ allowed, busy, onHit, onStand, onDouble, recommended, canAffordDouble }: {
  allowed: string[]; busy: boolean; onHit: () => void; onStand: () => void; onDouble: () => void; recommended?: string | null; canAffordDouble: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <ActionButton label="HIT" ko="카드 한 장 더 받기" hotkey="H" color="#E11D48" icon={<HandIcon size={20} />}
        onClick={onHit} disabled={busy || !allowed.includes("hit")} recommended={recommended === "hit"} />
      <ActionButton label="STAND" ko="현재 패로 멈추기" hotkey="S" color="#10B981" icon={<Square size={18} />}
        onClick={onStand} disabled={busy || !allowed.includes("stand")} recommended={recommended === "stand"} />
      <ActionButton label="DOUBLE" ko={canAffordDouble ? "베팅 2배 · 카드 1장" : "잔액 부족"} hotkey="D" color="#D4AF37" icon={<Zap size={20} />}
        onClick={onDouble} disabled={busy || !allowed.includes("double")} recommended={recommended === "double"} />
    </div>
  );
}
