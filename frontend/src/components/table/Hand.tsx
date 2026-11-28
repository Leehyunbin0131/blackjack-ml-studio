import { AnimatePresence, motion } from "framer-motion";
import { useRef, type RefObject } from "react";
import type { HandView } from "../../api/types";
import { PlayingCard } from "./PlayingCard";

export interface CardTiming { deal: Record<string, number>; flip: Record<string, number> }

/** Fan of cards; new cards fly in from the shoe (offset measured from shoeRef) after their event delay. */
export function Hand({ hand, label, timing, shoeRef, cardW, showTotal, tone, isDealer }: {
  hand: HandView; label: string; timing: CardTiming; shoeRef: RefObject<HTMLDivElement | null>; cardW: number;
  showTotal: boolean; tone?: "win" | "lose" | "push" | "bj" | null; isDealer?: boolean;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const n = hand.cards.length;
  const spacing = cardW * 0.6;
  const boxW = cardW + spacing * 5;
  const start = (boxW - (cardW + spacing * Math.max(0, n - 1))) / 2;
  const ring = tone === "win" || tone === "bj" ? "ring-win/80 shadow-[0_0_24px_rgba(52,211,153,.5)]"
    : tone === "lose" ? "ring-lose/80" : tone === "push" ? "ring-push/70" : "ring-gold-500/40";

  // Measured once per render; only used as the `initial` of freshly mounted cards.
  const shoe = shoeRef.current?.getBoundingClientRect();
  const me = boxRef.current?.getBoundingClientRect();

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="flex h-7 items-center gap-2">
        <span className="font-display text-[13px] font-bold tracking-[0.25em] text-gold-300/85">{label}</span>
        <AnimatePresence>
          {showTotal && n > 0 && (
            <motion.span key={`${hand.total}-${hand.soft}-${hand.cards.length}`} initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }}
              className={`rounded-full bg-black/60 px-2.5 py-0.5 font-mono text-sm font-bold text-ivory ring-2 ${ring}`}>
              {hand.blackjack ? "BLACKJACK" : hand.busted ? `${hand.total} BUST` : `${hand.soft && hand.total < 21 ? "Soft " : ""}${hand.total}`}
            </motion.span>
          )}
        </AnimatePresence>
      </div>
      <div ref={boxRef} className="relative max-w-full" style={{ width: boxW, height: cardW * 1.4 + 6 }}>
        {n === 0 && (
          <div className="absolute top-0 rounded-[8px] border-2 border-dashed border-gold-400/25"
            style={{ left: (boxW - cardW) / 2, width: cardW, height: cardW * 1.4 }} />
        )}
        <AnimatePresence>
          {hand.cards.map((c, i) => {
            const left = start + i * spacing;
            const d = timing.deal[c.id];
            const from = shoe && me
              ? { x: shoe.left + shoe.width / 2 - (me.left + left + cardW / 2), y: shoe.top + shoe.height / 2 - (me.top + cardW * 0.7) }
              : { x: 380, y: isDealer ? -10 : -230 };
            return (
              <motion.div key={c.id} className="absolute top-0" style={{ zIndex: i }}
                initial={d !== undefined ? { x: from.x, y: from.y, rotate: -20, opacity: 0, left, scale: 0.75 } : { left, opacity: 1 }}
                animate={{ x: 0, y: 0, rotate: 0, opacity: 1, left, scale: 1 }}
                exit={{ x: -460, y: isDealer ? -30 : -280, rotate: 28, opacity: 0, transition: { duration: 0.45, delay: i * 0.04 } }}
                transition={{ delay: d ?? 0, type: "spring", stiffness: 170, damping: 21, opacity: { delay: d ?? 0, duration: 0.1 } }}>
                <PlayingCard card={c} width={cardW} flipDelay={timing.flip[c.id] ?? 0}
                  mountHidden={d !== undefined && timing.flip[c.id] !== undefined} />
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </div>
  );
}
