import { motion } from "framer-motion";

export const CHIP_DENOMS = [10, 25, 100, 500] as const;
const COLORS: Record<number, { base: string; edge: string; text: string }> = {
  1: { base: "#E7E2D4", edge: "#5B6B7A", text: "#2A2A2A" },
  5: { base: "#B3122E", edge: "#FBF8F0", text: "#FBF8F0" },
  10: { base: "#1F5FBF", edge: "#FBF8F0", text: "#FBF8F0" },
  25: { base: "#1E8C4E", edge: "#FBF8F0", text: "#FBF8F0" },
  100: { base: "#1A1A1A", edge: "#D4AF37", text: "#F5DE8A" },
  500: { base: "#6B2FA0", edge: "#F5DE8A", text: "#FBF8F0" },
};

/** Greedy split of an amount into chip denominations (display only; odd remainders use $5/$1 chips). */
export function decompose(amount: number): number[] {
  const out: number[] = [];
  let left = Math.floor(amount);
  for (const d of [500, 100, 25, 10, 5, 1]) while (left >= d) { out.push(d); left -= d; }
  return out;
}

export function Chip({ value, size = 56 }: { value: number; size?: number }) {
  const c = COLORS[value] ?? COLORS[10];
  const label = value >= 1000 ? `${value / 1000}K` : `${value}`;
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className="block drop-shadow-[0_4px_4px_rgba(0,0,0,0.55)]">
      <defs>
        <radialGradient id={`cg-${value}`} cx="0.4" cy="0.35" r="0.75">
          <stop offset="0" stopColor="#fff" stopOpacity="0.28" />
          <stop offset="0.6" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.3" />
        </radialGradient>
      </defs>
      <circle cx="50" cy="50" r="48" fill={c.base} stroke="rgba(0,0,0,0.45)" strokeWidth="1.5" />
      {/* 6 edge stripes */}
      {[0, 60, 120, 180, 240, 300].map((a) => (
        <rect key={a} x="44" y="2.5" width="12" height="15" rx="1.5" fill={c.edge} transform={`rotate(${a} 50 50)`} />
      ))}
      <circle cx="50" cy="50" r="33" fill={c.base} stroke={c.edge} strokeWidth="1.6" strokeDasharray="4 3" />
      <circle cx="50" cy="50" r="27" fill="none" stroke={c.edge} strokeOpacity="0.6" strokeWidth="0.8" />
      <text x="50" y="50" dy="0.35em" textAnchor="middle" fontFamily="Playfair Display, Georgia, serif" fontWeight="900"
        fontSize={label.length > 2 ? 22 : 26} fill={c.text}>{label}</text>
      <circle cx="50" cy="50" r="48" fill={`url(#cg-${value})`} />
    </svg>
  );
}

/** Vertical stack of chips (bottom = first). Each chip drops in with a spring. */
export function ChipStack({ chips, size = 52, delay = 0, from = { x: 0, y: 120 } }: { chips: number[]; size?: number; delay?: number; from?: { x: number; y: number } }) {
  const shown = chips.slice(-14);
  const sorted = [...shown].sort((a, b) => b - a);
  const lift = size * 0.11;
  return (
    <div className="relative" style={{ width: size, height: size + lift * Math.max(0, sorted.length - 1) }}>
      {sorted.map((v, i) => (
        <motion.div key={`${i}-${v}`} className="absolute left-0" style={{ bottom: i * lift, zIndex: i }}
          initial={{ x: from.x, y: from.y, opacity: 0, scale: 0.8 }} animate={{ x: 0, y: 0, opacity: 1, scale: 1 }}
          transition={{ type: "spring", stiffness: 380, damping: 26, delay: delay + i * 0.03 }}>
          <Chip value={v} size={size} />
        </motion.div>
      ))}
    </div>
  );
}
