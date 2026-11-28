import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Coins, TrendingUp } from "lucide-react";
import type { BettingReport } from "../../api/types";
import { DASH, num, pct, signed, signedPct } from "../../lib/format";
import { ChartBox, Panel, StatTile, axisProps, chartTooltipStyle } from "../common/ui";

const tcLabel = (v: number) => (v > 0 ? `+${v}` : String(v));

export function BettingAnalysis({ b }: { b: BettingReport }) {
  const curve = b.tc_edge_curve.map((c) => ({ ...c, tc: tcLabel(c.tc_bucket) }));
  const bt = b.backtest;
  const rc = b.ridge_coef;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile label="고정 베팅 EV/핸드" value={signed(bt.flat_ev_per_hand, 4)} sub={`ROI ${signedPct(bt.flat_roi)}`} tone={bt.flat_ev_per_hand >= 0 ? "win" : "lose"} />
        <StatTile label="ML 켈리 EV/핸드" value={signed(bt.ml_kelly_ev_per_hand, 4)} sub={`평균 ${bt.ml_kelly_avg_mult.toFixed(2)}× · ROI ${signedPct(bt.ml_kelly_roi)}`} tone={bt.ml_kelly_ev_per_hand >= 0 ? "win" : "lose"} />
        <StatTile label="Q-러닝 EV/핸드" value={signed(bt.q_bet_ev_per_hand, 4)} sub={`평균 ${bt.q_bet_avg_mult.toFixed(2)}× · ROI ${signedPct(bt.q_bet_roi)}`} tone={bt.q_bet_ev_per_hand >= 0 ? "win" : "lose"} />
        <StatTile label="Ridge TC 기울기" value={signed(rc.true_count, 4)} sub={`절편 ${signed(rc.intercept, 4)}`} tone="gold" />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="트루 카운트별 실측 EV vs 예측 엣지" subtitle={`테스트 핸드 ${bt.n_test_hands?.toLocaleString() ?? ""} 기준 · 막대 = 실측 평균 EV(단위 베팅) · 선 = Ridge + Hi-Lo 보정 예측 엣지 · 빈 버킷은 —`} icon={<TrendingUp size={16} />}>
          <ChartBox h={320}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={curve} margin={{ top: 8, right: 8, left: -4, bottom: 4 }}>
                <CartesianGrid stroke="#ffffff0d" vertical={false} />
                <XAxis dataKey="tc" {...axisProps} label={{ value: "트루 카운트 버킷", position: "insideBottom", offset: -2, fill: "#a8a29e", fontSize: 11 }} />
                <YAxis {...axisProps} tickFormatter={(v: number) => `${(v * 100).toFixed(0)}%`} />
                <ReferenceLine y={0} stroke="#78716c" />
                <Tooltip {...chartTooltipStyle} cursor={{ fill: "#ffffff08" }}
                  formatter={(v, n) => (n === "핸드 수" ? String(v) : typeof v === "number" ? signedPct(v) : DASH)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="mean_ev" name="실측 평균 EV" radius={[4, 4, 0, 0]}>
                  {curve.map((c) => <Cell key={c.tc_bucket} fill={c.mean_ev == null ? "transparent" : c.mean_ev >= 0 ? "#34D399" : "#F43F5E"} fillOpacity={0.8} />)}
                </Bar>
                <Line type="monotone" dataKey="predicted_edge" name="예측 엣지 (Ridge + Hi-Lo 보정)" stroke="#D4AF37" strokeWidth={2.6} dot={{ r: 3, fill: "#D4AF37" }} />
              </ComposedChart>
            </ResponsiveContainer>
          </ChartBox>
        </Panel>
        <Panel title="베팅 배수 정책 비교" subtitle="ML 켈리(Ridge 엣지 → 분수 켈리) vs Q-러닝 베팅 사이저 · 1× / 2× / 4× / 8×" icon={<Coins size={16} />}>
          <ChartBox h={320}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={curve} margin={{ top: 8, right: 8, left: -14, bottom: 4 }}>
                <CartesianGrid stroke="#ffffff0d" vertical={false} />
                <XAxis dataKey="tc" {...axisProps} />
                <YAxis {...axisProps} ticks={[0, 1, 2, 4, 8]} domain={[0, 8]} tickFormatter={(v: number) => `${v}×`} />
                <Tooltip {...chartTooltipStyle} cursor={{ fill: "#ffffff08" }} formatter={(v) => `${v}×`} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="ml_kelly_mult" name="ML 켈리" fill="#D4AF37" radius={[4, 4, 0, 0]} />
                <Bar dataKey="q_bet_mult" name="Q-러닝" fill="#F43F5E" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartBox>
        </Panel>
      </div>
      <Panel title="버킷별 상세" bodyClass="p-0">
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full whitespace-nowrap text-xs">
            <thead className="text-[11px] text-stone-400"><tr className="border-b border-white/5">
              <th className="px-3 py-2 text-left">TC</th><th className="px-2 text-right">핸드 수</th><th className="px-2 text-right">실측 EV</th><th className="px-2 text-right">승률</th>
              <th className="px-2 text-right">예측 엣지</th><th className="px-2 text-right">ML 켈리</th><th className="px-3 text-right">Q-러닝</th>
            </tr></thead>
            <tbody>
              {curve.map((c) => (
                <tr key={c.tc_bucket} className="border-b border-white/5">
                  <td className="px-3 py-1.5 font-mono font-bold text-gold-300">{c.tc}</td>
                  <td className="px-2 text-right font-mono text-stone-300">{c.n_hands.toLocaleString()}</td>
                  <td className={`px-2 text-right font-mono ${c.mean_ev == null ? "text-stone-500" : c.mean_ev >= 0 ? "text-win" : "text-lose"}`}>{signed(c.mean_ev, 4)}</td>
                  <td className="px-2 text-right font-mono text-stone-300">{pct(c.win_rate)}</td>
                  <td className="px-2 text-right font-mono text-gold-200">{signedPct(c.predicted_edge)}</td>
                  <td className="px-2 text-right font-display font-bold text-gold-300">{c.ml_kelly_mult}×</td>
                  <td className="px-3 text-right font-display font-bold text-rose-300">{c.q_bet_mult}×</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="px-3 py-2 text-[10px] text-stone-500">Ridge 계수 — true_count {num(rc.true_count, 5)} · decks_remaining {num(rc.decks_remaining, 5)} · penetration {num(rc.penetration, 5)} · intercept {num(rc.intercept, 5)}</p>
      </Panel>
    </div>
  );
}
