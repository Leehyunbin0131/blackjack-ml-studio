import { AnimatePresence, motion } from "framer-motion";
import { Flame } from "lucide-react";

export function StreakBadge({ streak, best }: { streak: number; best: number }) {
  const hot = streak >= 3;
  return (
    <AnimatePresence>
      {streak >= 2 && (
        <motion.div key="streak" initial={{ scale: 0, y: -10 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0, opacity: 0 }}
          className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-bold ${hot
            ? "border-orange-400/70 bg-gradient-to-r from-red-700/70 via-orange-600/70 to-amber-500/70 text-amber-50 shadow-[0_0_22px_rgba(251,146,60,.6)]"
            : "border-amber-500/40 bg-amber-500/10 text-amber-200"}`}>
          <Flame size={16} className={hot ? "flame text-amber-200" : "text-amber-400"} fill={hot ? "currentColor" : "none"} />
          <motion.span key={streak} initial={{ scale: 1.6 }} animate={{ scale: 1 }}>{streak}연승</motion.span>
          {best > streak && <span className="text-[10px] font-medium opacity-70">최고 {best}</span>}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
