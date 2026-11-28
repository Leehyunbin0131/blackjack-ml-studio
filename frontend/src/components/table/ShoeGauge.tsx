import { motion } from "framer-motion";
import { forwardRef } from "react";
import type { ShoeState } from "../../api/types";
import { CardBack } from "./PlayingCard";

/** Physical dealing shoe on the felt — also the animation origin for dealt cards. */
export const ShoeBox = forwardRef<HTMLDivElement, { remaining: number }>(function ShoeBox({ remaining }, ref) {
  const layers = Math.max(1, Math.round((remaining / 312) * 7));
  return (
    <div ref={ref} className="relative h-[84px] w-[108px]" title={`남은 카드 ${remaining}장`}>
      <div className="absolute inset-0 rounded-lg bg-gradient-to-b from-[#3a1b10] to-[#1a0905] shadow-[0_10px_20px_rgba(0,0,0,.6),inset_0_0_0_2px_#B08D2A]" />
      <div className="absolute left-3 top-2 h-[64px] w-[46px] -rotate-[12deg]">
        {Array.from({ length: layers }, (_, i) => (
          <div key={i} className="absolute inset-0" style={{ transform: `translate(${i * 1.6}px, ${-i * 1.2}px)` }}>
            <CardBack uid={`shoe${i}`} />
          </div>
        ))}
      </div>
      <div className="absolute bottom-1.5 right-2 text-right font-display text-[10px] font-bold leading-tight tracking-widest text-gold-400">
        SHOE<br /><span className="font-mono text-[11px] text-gold-300">{remaining}</span>
      </div>
    </div>
  );
});

function TcDial({ tc }: { tc: number }) {
  const clamped = Math.max(-6, Math.min(6, tc));
  const angle = (clamped / 6) * 80; // -80..80 deg
  const color = tc >= 2 ? "#34D399" : tc <= -2 ? "#F43F5E" : "#E8C766";
  return (
    <svg viewBox="0 0 120 72" className="h-[64px] w-[108px]">
      <defs>
        <linearGradient id="tcg" x1="0" x2="1">
          <stop offset="0" stopColor="#F43F5E" /><stop offset="0.5" stopColor="#E8C766" /><stop offset="1" stopColor="#34D399" />
        </linearGradient>
      </defs>
      <path d="M12 62 A48 48 0 0 1 108 62" fill="none" stroke="url(#tcg)" strokeWidth="7" strokeLinecap="round" opacity="0.85" />
      {[-6, -3, 0, 3, 6].map((v) => {
        const a = ((v / 6) * 80 - 90) * (Math.PI / 180);
        return <text key={v} x={60 + Math.cos(a) * 36} y={62 + Math.sin(a) * 36 + 3} fontSize="7" fill="#a8a29e" textAnchor="middle">{v > 0 ? `+${v}` : v}</text>;
      })}
      <motion.g initial={false} animate={{ rotate: angle }} transition={{ type: "spring", stiffness: 90, damping: 12 }} style={{ originX: 0.5, originY: 1 }}>
        <path d="M60 20 L63 62 L57 62 Z" fill={color} />
      </motion.g>
      <circle cx="60" cy="62" r="5" fill="#1c1917" stroke="#D4AF37" strokeWidth="1.5" />
    </svg>
  );
}

export function ShoeGauge({ shoe }: { shoe: ShoeState }) {
  const cutPct = (shoe.cut_index / shoe.total_cards) * 100;
  const tc = shoe.true_count;
  return (
    <div className="panel flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3">
      <div className="min-w-[220px] flex-1">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="font-bold text-stone-300">슈 진행률 (6덱 · 312장)</span>
          <span className="font-mono text-gold-300">{(shoe.penetration * 100).toFixed(1)}% · 남은 {shoe.remaining}장 ({shoe.decks_remaining.toFixed(1)}덱)</span>
        </div>
        <div className="relative h-3 overflow-visible rounded-full bg-white/8">
          <motion.div className="h-full rounded-full bg-gradient-to-r from-gold-600 to-gold-300" initial={false}
            animate={{ width: `${shoe.penetration * 100}%` }} transition={{ type: "spring", stiffness: 80, damping: 20 }} />
          <div className="absolute -top-1.5 h-6 w-1 rounded bg-red-500 shadow-[0_0_8px_rgba(239,68,68,.8)]" style={{ left: `${cutPct}%` }} title="컷 카드 (75%)" />
        </div>
        <div className="mt-1 flex justify-between text-[10px] text-stone-500">
          <span>0%</span>
          <span className={shoe.cut_card_reached ? "font-bold text-red-400" : ""}>{shoe.cut_card_reached ? "컷 카드 도달 · 다음 딜에서 셔플" : "컷 카드 75%"}</span>
          <span>100%</span>
        </div>
      </div>
      <div className="flex items-center gap-4">
        <div className="text-center">
          <div className="text-[10px] font-bold tracking-wider text-stone-400">러닝 카운트</div>
          <div className={`font-mono text-2xl font-bold ${shoe.running_count > 0 ? "text-win" : shoe.running_count < 0 ? "text-lose" : "text-ivory"}`}>
            {shoe.running_count > 0 ? "+" : ""}{shoe.running_count}
          </div>
          <div className="text-[10px] text-stone-500">Hi-Lo</div>
        </div>
        <div className="flex flex-col items-center">
          <TcDial tc={tc} />
          <div className="-mt-1 text-[11px] font-bold text-stone-300">트루 카운트 <span className="font-mono text-gold-300">{tc > 0 ? "+" : ""}{tc.toFixed(2)}</span></div>
        </div>
      </div>
    </div>
  );
}
