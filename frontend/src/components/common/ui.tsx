// Shared primitives: Panel, StatTile, Slider, Select, Toggle, Badge, ProgressBar, Segmented, EmptyState, ChartBox.
import { useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import { ChevronDown, Database, Loader2 } from "lucide-react";
import { useModels } from "../../context/ModelsContext";
import { audio } from "../../lib/audio";

export function Panel({ title, subtitle, icon, actions, children, className = "", bodyClass = "p-4" }: {
  title?: ReactNode; subtitle?: ReactNode; icon?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-gold-500/10 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {icon && <span className="text-gold-400">{icon}</span>}
            <div className="min-w-0">
              <h3 className="truncate text-[15px] font-bold tracking-tight text-ivory">{title}</h3>
              {subtitle && <p className="text-xs text-stone-400">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

/** Explicit pixel height wrapper so Recharts ResponsiveContainer never collapses to 0px. */
export function ChartBox({ h = 300, children }: { h?: number; children: ReactNode }) {
  return <div style={{ height: h }} className="w-full min-w-0">{children}</div>;
}

export function StatTile({ label, value, sub, tone = "default", icon }: {
  label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: "default" | "win" | "lose" | "gold" | "ml"; icon?: ReactNode;
}) {
  const toneCls = { default: "text-ivory", win: "text-win", lose: "text-lose", gold: "gold-text", ml: "text-ml" }[tone];
  return (
    <div className="rounded-xl border border-white/5 bg-black/25 px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-stone-400">{icon}{label}</div>
      <div className={`mt-0.5 font-display text-xl font-bold tabular-nums ${toneCls}`}>{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-stone-500">{sub}</div>}
    </div>
  );
}

export function Slider({ label, value, min, max, step, onChange, format, disabled }: {
  label: ReactNode; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; format?: (v: number) => string; disabled?: boolean;
}) {
  return (
    <label className="block">
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="text-stone-300">{label}</span>
        <span className="font-mono text-gold-300">{format ? format(value) : value}</span>
      </div>
      <input type="range" className="w-full" min={min} max={max} step={step ?? 1} value={value} disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export function Select<T extends string>({ value, options, onChange, className = "", disabled }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; className?: string; disabled?: boolean;
}) {
  return (
    <select value={value} disabled={disabled} onChange={(e) => { audio.play("click"); onChange(e.target.value as T); }}
      className={`rounded-lg border border-gold-500/25 bg-black/40 px-2.5 py-1.5 text-sm text-ivory outline-none focus:border-gold-400 disabled:opacity-50 ${className}`}>
      {options.map((o) => <option key={o.value} value={o.value} className="bg-stone-900">{o.label}</option>)}
    </select>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled}
      onClick={() => { audio.play("click"); onChange(!checked); }}
      className="inline-flex items-center gap-2 text-sm text-stone-200 disabled:opacity-50">
      <span className={`relative h-5 w-9 rounded-full transition-colors ${checked ? "bg-gold-500" : "bg-stone-700"}`}>
        <motion.span layout className="absolute top-0.5 h-4 w-4 rounded-full bg-ivory shadow"
          style={{ left: checked ? 18 : 2 }} transition={{ type: "spring", stiffness: 500, damping: 30 }} />
      </span>
      {label}
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, size = "sm", disabled }: {
  value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; size?: "sm" | "xs"; disabled?: boolean;
}) {
  return (
    <div className="inline-flex rounded-lg border border-gold-500/20 bg-black/40 p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} disabled={disabled} onClick={() => { audio.play("click"); onChange(o.value); }}
          className={`relative rounded-md px-2.5 ${size === "xs" ? "py-0.5 text-[11px]" : "py-1 text-xs"} font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${value === o.value ? "text-mahogany-900" : "text-stone-300 hover:text-ivory"}`}>
          {value === o.value && <span className="btn-gold absolute inset-0 rounded-md" />}
          <span className="relative">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Badge({ children, color, className = "" }: { children: ReactNode; color?: string; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${className}`}
      style={color ? { color, borderColor: `${color}55`, background: `${color}14` } : undefined}>
      {children}
    </span>
  );
}

export function ProgressBar({ value, color = "var(--color-gold-500)", className = "h-2", glow }: { value: number; color?: string; className?: string; glow?: boolean }) {
  return (
    <div className={`overflow-hidden rounded-full bg-white/8 ${className}`}>
      <motion.div className="h-full rounded-full" style={{ background: color, boxShadow: glow ? `0 0 12px ${color}` : undefined }}
        initial={false} animate={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} transition={{ type: "spring", stiffness: 120, damping: 22 }} />
    </div>
  );
}

export function EmptyState({ title = "파이프라인을 먼저 실행하세요", message = "학습된 모델 번들이 아직 없습니다. 파이프라인 실습 탭에서 학습을 실행하면 이 화면이 채워집니다." }: { title?: string; message?: string }) {
  const { goTab, loading } = useModels();
  return (
    <div className="panel mx-auto flex max-w-xl flex-col items-center gap-4 px-8 py-14 text-center">
      <div className="grid h-16 w-16 place-items-center rounded-full border border-gold-500/40 bg-gold-500/10 text-gold-400">
        {loading ? <Loader2 className="animate-spin" /> : <Database />}
      </div>
      <h2 className="font-display text-2xl font-bold gold-text">{title}</h2>
      <p className="text-sm leading-relaxed text-stone-400">{message}</p>
      <button className="btn-gold rounded-xl px-5 py-2.5 text-sm font-bold" onClick={() => { audio.play("click"); goTab("lab"); }}>
        파이프라인 실습으로 이동
      </button>
    </div>
  );
}

/** Collapsible drawer (collapsed by default). Children mount only while open. */
export function Disclosure({ title, badge, icon, children, defaultOpen = false, className = "" }: {
  title: ReactNode; badge?: ReactNode; icon?: ReactNode; children: ReactNode; defaultOpen?: boolean; className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`panel ${className}`}>
      <button type="button" aria-expanded={open} onClick={() => { audio.play("click"); setOpen(!open); }}
        className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-bold text-stone-200 hover:text-gold-200">
        {icon && <span className="text-gold-400">{icon}</span>}
        <span>{title}</span>
        {badge}
        <ChevronDown size={16} className={`ml-auto text-gold-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="border-t border-gold-500/10 p-4">{children}</div>}
    </section>
  );
}

/** Small outline toggle used for "show more columns / details". */
export function MoreToggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={() => { audio.play("click"); onChange(!on); }}
      className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition ${on ? "border-gold-400 bg-gold-500/15 text-gold-200" : "border-gold-500/30 text-stone-300 hover:bg-white/5"}`}>
      {label}
    </button>
  );
}

export function SectionTitle({ kicker, title, desc }: { kicker: string; title: string; desc?: string }) {
  return (
    <div className="mb-3 mt-2">
      <div className="text-[11px] font-bold tracking-[0.25em] text-gold-500/80">{kicker}</div>
      <h2 className="font-display text-2xl font-bold text-ivory">{title}</h2>
      {desc && <p className="mt-1 text-sm text-stone-400">{desc}</p>}
    </div>
  );
}

export const chartTooltipStyle = {
  contentStyle: { background: "rgba(12,18,16,0.96)", border: "1px solid rgba(212,175,55,0.35)", borderRadius: 10, fontSize: 12, color: "#EDE6D3" },
  labelStyle: { color: "#F5DE8A", fontWeight: 700 },
  itemStyle: { color: "#EDE6D3" },
} as const;

export const axisProps = { stroke: "#78716c", tick: { fill: "#a8a29e", fontSize: 11 }, tickLine: false } as const;
