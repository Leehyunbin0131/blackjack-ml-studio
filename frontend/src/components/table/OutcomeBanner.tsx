import { AnimatePresence, motion } from "framer-motion";
import type { Outcome } from "../../api/types";
import { OUTCOME_META } from "../../lib/modelMeta";
import { signedMoney } from "../../lib/format";

const TONE = {
  bj: { text: "gold-text", glow: "rgba(212,175,55,.65)", ring: "border-gold-400" },
  win: { text: "text-win", glow: "rgba(52,211,153,.55)", ring: "border-win/70" },
  push: { text: "text-slate-200", glow: "rgba(148,163,184,.4)", ring: "border-push/60" },
  lose: { text: "text-lose", glow: "rgba(244,63,94,.5)", ring: "border-lose/60" },
};

export function OutcomeBanner({ outcome, net, show, doubled }: { outcome: Outcome | null; net: number; show: boolean; doubled?: boolean }) {
  const meta = outcome ? OUTCOME_META[outcome] : null;
  const t = meta ? TONE[meta.tone] : TONE.push;
  return (
    <AnimatePresence>
      {show && meta && (
        <motion.div key={outcome} className="pointer-events-none absolute inset-0 z-40 grid place-items-center"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.35 } }}>
          {meta.tone === "bj" && <Confetti />}
          <motion.div initial={{ scale: 0.3, rotate: -6, y: 30 }} animate={{ scale: 1, rotate: 0, y: 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 14 }}
            className={`relative overflow-hidden rounded-2xl border-2 ${t.ring} bg-black/70 px-10 py-5 text-center backdrop-blur-sm`}
            style={{ boxShadow: `0 0 60px ${t.glow}, inset 0 0 30px ${t.glow}` }}>
            {meta.tone === "bj" && <div className="shimmer absolute inset-0" />}
            <div className={`relative font-display text-5xl font-black tracking-wider md:text-6xl ${t.text}`}>{meta.en}</div>
            <div className="relative mt-1 text-sm font-medium text-stone-300">{meta.ko}{doubled ? " · 더블 다운" : ""}</div>
            <div className={`relative mt-2 font-mono text-2xl font-bold ${net > 0 ? "text-win" : net < 0 ? "text-lose" : "text-slate-300"}`}>{signedMoney(net)}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

const CONFETTI = ["#F5DE8A", "#D4AF37", "#34D399", "#FBF8F0", "#C8102E"];

function Confetti() {
  return (
    <div className="absolute inset-0 overflow-hidden">
      {Array.from({ length: 40 }, (_, i) => (
        <motion.span key={i} className="absolute top-0 block h-2.5 w-1.5 rounded-sm"
          style={{ left: `${(i * 137.5) % 100}%`, background: CONFETTI[i % CONFETTI.length] }}
          initial={{ y: -20, rotate: 0, opacity: 1 }} animate={{ y: 620, rotate: 720 * (i % 2 ? 1 : -1), opacity: 0 }}
          transition={{ duration: 1.8 + (i % 5) * 0.25, delay: (i % 7) * 0.06, ease: "easeIn" }} />
      ))}
    </div>
  );
}
