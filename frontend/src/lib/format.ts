const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2 });

type Num = number | null | undefined;
/** Every formatter routes through this: null / undefined / NaN / ±Infinity render as a dash, never throw. */
const ok = (n: Num): n is number => n != null && Number.isFinite(n);
export const DASH = "—";

export const money = (n: Num) => (ok(n) ? usd.format(n) : DASH);
export const signedMoney = (n: Num) => (ok(n) ? (n > 0 ? "+" : n < 0 ? "−" : "") + usd.format(Math.abs(n)) : DASH);
export const pct = (n: Num, digits = 1) => (ok(n) ? `${(n * 100).toFixed(digits)}%` : DASH);
export const signedPct = (n: Num, digits = 2) => (ok(n) ? `${n >= 0 ? "+" : ""}${(n * 100).toFixed(digits)}%` : DASH);
export const num = (n: Num, digits = 3) => (ok(n) ? n.toFixed(digits) : DASH);
export const signed = (n: Num, digits = 2) => (ok(n) ? `${n >= 0 ? "+" : ""}${n.toFixed(digits)}` : DASH);
export const int = (n: Num) => (ok(n) ? n.toLocaleString("ko-KR") : DASH);
export const secs = (n: Num) => (!ok(n) ? DASH : n < 1 ? `${(n * 1000).toFixed(0)}ms` : `${n.toFixed(1)}s`);
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
