// PcaScatter2D · RegressionPanel · ClassifierLeaderboard · ConfusionMatrix · StrategyHeatmap · TrainingCurves
import { useMemo, useState } from "react";
import {
  Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart,
  Tooltip, XAxis, YAxis, ZAxis,
} from "recharts";
import { Activity, Grid3x3, LineChart as LineIcon, Sigma, Trophy } from "lucide-react";
import type { Action, ClassifierReport, ModelId, PipelineReport, StrategyMap } from "../../api/types";
import { useModels } from "../../context/ModelsContext";
import { num, pct } from "../../lib/format";
import { ACTIONS, ACTION_COLORS, ACTION_EN, ACTION_KO, MODEL_COLORS, MODEL_NAMES } from "../../lib/modelMeta";
import { Badge, ChartBox, MoreToggle, Panel, Select, StatTile, Toggle, axisProps, chartTooltipStyle } from "../common/ui";
import { DeviceCard } from "../lab/LabParts";

// ---------- PCA 2D ----------
export function PcaScatter2D({ r }: { r: PipelineReport }) {
  const ev = r.pca.explained_variance_2d;
  const series = ACTIONS.map((a, i) => ({ a, pts: r.pca.points.filter((p) => p.label === i) }));
  return (
    <ChartBox h={420}>
      <ResponsiveContainer width="100%" height="100%">
        <ScatterChart margin={{ top: 10, right: 16, left: -6, bottom: 8 }}>
          <CartesianGrid stroke="#ffffff0d" />
          <XAxis type="number" dataKey="x" name="PC1" {...axisProps} tickFormatter={(v: number) => v.toFixed(1)}
            label={{ value: `PC1 (${pct(ev[0])})`, position: "insideBottom", offset: -4, fill: "#a8a29e", fontSize: 11 }} />
          <YAxis type="number" dataKey="y" name="PC2" {...axisProps} tickFormatter={(v: number) => v.toFixed(1)}
            label={{ value: `PC2 (${pct(ev[1])})`, angle: -90, position: "insideLeft", offset: 18, fill: "#a8a29e", fontSize: 11 }} />
          <ZAxis range={[18, 18]} />
          <Tooltip {...chartTooltipStyle} cursor={{ strokeDasharray: "3 3", stroke: "#D4AF37" }}
            content={({ active, payload }) => {
              const p = active && payload?.[0]?.payload as PipelineReport["pca"]["points"][number] | undefined;
              if (!p) return null;
              return (
                <div className="rounded-lg border border-gold-500/40 bg-black/90 px-2.5 py-1.5 text-[11px] text-ivory">
                  <b style={{ color: ACTION_COLORS[ACTIONS[p.label]] }}>{ACTION_KO[ACTIONS[p.label]]}</b> · {p.soft ? "소프트" : "하드"} {p.player_total} vs {p.dealer_up === 11 ? "A" : p.dealer_up}
                  <div className="text-stone-400">PC1 {p.x.toFixed(2)} · PC2 {p.y.toFixed(2)}</div>
                </div>
              );
            }} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {series.map((s) => <Scatter key={s.a} name={ACTION_KO[s.a]} data={s.pts} fill={ACTION_COLORS[s.a]} fillOpacity={0.7} isAnimationActive={false} />)}
        </ScatterChart>
      </ResponsiveContainer>
    </ChartBox>
  );
}

// ---------- Regression ----------
export function RegressionPanel({ r }: { r: PipelineReport }) {
  const g = r.regression;
  const coefs = [...g.coefficients].sort((a, b) => Math.abs(b.coef) - Math.abs(a.coef));
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        <StatTile label="MSE" value={num(g.mse, 4)} />
        <StatTile label="RMSE" value={num(g.rmse, 4)} />
        <StatTile label="MAE" value={num(g.mae, 4)} />
        <StatTile label="MAPE" value={pct(g.mape, 2)} />
        <StatTile label="R² (학습)" value={num(g.r2_train, 4)} tone="ml" />
        <StatTile label="R² (테스트)" value={num(g.r2_test, 4)} tone="gold" />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="회귀 계수" subtitle={`타깃: ${g.target} · 절편 ${num(g.intercept, 4)}`} icon={<Sigma size={16} />}>
          <ChartBox h={340}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={coefs} layout="vertical" margin={{ top: 4, right: 16, left: 40, bottom: 4 }}>
                <CartesianGrid stroke="#ffffff0d" horizontal={false} />
                <XAxis type="number" {...axisProps} tickFormatter={(v: number) => v.toFixed(2)} />
                <YAxis type="category" dataKey="feature" width={130} {...axisProps} tick={{ fill: "#d6d3d1", fontSize: 11 }} />
                <ReferenceLine x={0} stroke="#78716c" />
                <Tooltip {...chartTooltipStyle} cursor={{ fill: "#ffffff08" }} formatter={(v) => num(Number(v), 4)} />
                <Bar dataKey="coef" name="계수" radius={[0, 4, 4, 0]}>
                  {coefs.map((c) => <Cell key={c.feature} fill={c.coef >= 0 ? "#34D399" : "#F43F5E"} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </ChartBox>
        </Panel>
        <Panel title="실제값 vs 예측값" subtitle="테스트셋 최대 500개 · 대각선 = 완벽한 예측">
          <ChartBox h={340}>
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 8, right: 16, left: -4, bottom: 10 }}>
                <CartesianGrid stroke="#ffffff0d" />
                <XAxis type="number" dataKey="actual" name="실제" domain={[0, 1]} {...axisProps} label={{ value: "실제 p_win_stand", position: "insideBottom", offset: -6, fill: "#a8a29e", fontSize: 11 }} />
                <YAxis type="number" dataKey="predicted" name="예측" domain={[0, 1]} {...axisProps} />
                <ZAxis range={[16, 16]} />
                <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 1, y: 1 }]} stroke="#D4AF37" strokeDasharray="5 4" />
                <Tooltip {...chartTooltipStyle} formatter={(v) => num(Number(v), 3)} />
                <Scatter data={g.scatter} fill="#22D3EE" fillOpacity={0.55} isAnimationActive={false} />
              </ScatterChart>
            </ResponsiveContainer>
          </ChartBox>
        </Panel>
      </div>
    </div>
  );
}

// ---------- Confusion matrix ----------
export function ConfusionMatrix({ c }: { c: ClassifierReport }) {
  const labels = (c.confusion_labels?.length ? c.confusion_labels : ACTIONS) as Action[];
  return (
    <div>
      <div className="grid gap-1" style={{ gridTemplateColumns: `64px repeat(${labels.length}, minmax(0,1fr))` }}>
        <span className="text-[10px] text-stone-500">실제 \ 예측</span>
        {labels.map((l) => <span key={l} className="text-center text-[11px] font-bold" style={{ color: ACTION_COLORS[l] }}>{ACTION_EN[l]}</span>)}
        {labels.map((row, i) => (
          <Row key={row} row={row} i={i} labels={labels} c={c} />
        ))}
      </div>
      <p className="mt-2 text-[10px] text-stone-500">셀 = 행 정규화 비율(normalize="true") · 괄호 = 건수</p>
    </div>
  );
}

function Row({ row, i, labels, c }: { row: Action; i: number; labels: Action[]; c: ClassifierReport }) {
  return (
    <>
      <span className="flex items-center text-[11px] font-bold" style={{ color: ACTION_COLORS[row] }}>{ACTION_EN[row]}</span>
      {labels.map((_, j) => {
        const v = c.confusion_normalized[i]?.[j] ?? 0;
        const diag = i === j;
        const color = diag ? ACTION_COLORS[row] : "#F43F5E";
        return (
          <div key={j} className="grid aspect-[1.6] place-items-center rounded-md border border-white/5 text-center"
            style={{ background: `color-mix(in srgb, ${color} ${Math.round(Math.min(1, v) * (diag ? 85 : 100))}%, #0b120f)` }}>
            <div>
              <div className={`font-mono text-base font-bold ${v > 0.5 ? "text-black" : "text-ivory"}`}>{(v * 100).toFixed(1)}%</div>
              <div className={`font-mono text-[10px] ${v > 0.5 ? "text-black/70" : "text-stone-400"}`}>({c.confusion[i]?.[j] ?? 0})</div>
            </div>
          </div>
        );
      })}
    </>
  );
}

// ---------- Leaderboard ----------
export function ClassifierLeaderboard({ r }: { r: PipelineReport }) {
  const rows = [...r.classifiers].sort((a, b) => b.accuracy - a.accuracy);
  const [sel, setSel] = useState<ModelId>(rows[0]?.model_id ?? "logistic");
  const [more, setMore] = useState(false);
  const cur = rows.find((x) => x.model_id === sel) ?? rows[0];
  return (
    <div className="grid gap-5 xl:grid-cols-[1.5fr_1fr]">
      <Panel title="AI 모델 리더보드" subtitle="테스트셋 기준 · 행을 클릭하면 혼동 행렬이 바뀝니다" icon={<Trophy size={16} />} bodyClass="p-0"
        actions={<MoreToggle on={more} onChange={setMore} label="상세 지표" />}>
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full whitespace-nowrap text-sm">
            <thead className="text-[11px] text-stone-400">
              <tr className="border-b border-white/5">
                <th className="px-3 py-2 text-left">순위</th><th className="px-2 text-left">모델</th><th className="px-2 text-right">정확도</th>
                {more && <><th className="px-2 text-right">F1 (macro)</th><th className="px-2 text-right">F1 (weighted)</th><th className="px-2 text-right">더블 재현율</th></>}
                <th className="px-2 text-right">최적 일치율</th>
                {more && <th className="px-2 text-right">학습</th>}
                <th className="px-3 text-right">속도 (추론/1k)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m, i) => (
                <tr key={m.model_id} onClick={() => setSel(m.model_id)}
                  className={`cursor-pointer border-b border-white/5 transition hover:bg-white/[0.04] ${m.model_id === cur?.model_id ? "bg-gold-500/[0.07]" : ""}`}>
                  <td className="px-3 py-2 font-display font-bold text-gold-400">{i + 1}</td>
                  <td className="px-2">
                    <button type="button" aria-pressed={m.model_id === cur?.model_id} onClick={(e) => { e.stopPropagation(); setSel(m.model_id); }}
                      className="flex items-center gap-2 rounded text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold-400">
                      <i className="h-2.5 w-2.5 rounded-full" style={{ background: MODEL_COLORS[m.model_id] }} />{m.name_ko}
                    </button>
                  </td>
                  <td className="px-2 text-right">
                    <div className="ml-auto flex w-28 items-center gap-2"><div className="h-1.5 flex-1 rounded bg-white/5"><div className="h-full rounded" style={{ width: `${m.accuracy * 100}%`, background: MODEL_COLORS[m.model_id] }} /></div><span className="font-mono text-xs">{pct(m.accuracy)}</span></div>
                  </td>
                  {more && <>
                    <td className="px-2 text-right font-mono text-xs">{num(m.f1_macro)}</td>
                    <td className="px-2 text-right font-mono text-xs">{num(m.f1_weighted)}</td>
                    <td className="px-2 text-right font-mono text-xs text-gold-300">{pct(m.per_class?.double?.recall)}</td>
                  </>}
                  <td className="px-2 text-right font-mono text-xs text-ml">{pct(m.agreement_with_optimal)}</td>
                  {more && <td className="px-2 text-right font-mono text-xs text-stone-400">{m.fit_seconds.toFixed(2)}s</td>}
                  <td className="px-3 text-right font-mono text-xs text-stone-400">{m.predict_ms_per_1k.toFixed(1)}ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      {cur && (
        <Panel title={`혼동 행렬 · ${cur.name_ko}`} subtitle={`학습 ${cur.train_samples.toLocaleString()}건 · 학습 정확도 ${pct(cur.train_accuracy)}`} icon={<Grid3x3 size={16} />}>
          <ConfusionMatrix c={cur} />
          {more && cur.per_class && (
            <div className="mt-4 grid grid-cols-3 gap-2">
              {ACTIONS.map((a) => {
                const pc = cur.per_class[a];
                return pc ? (
                  <div key={a} className="rounded-lg border border-white/5 bg-black/25 px-2 py-1.5 text-[11px]">
                    <div className="font-bold" style={{ color: ACTION_COLORS[a] }}>{ACTION_KO[a]} <span className="font-normal text-stone-500">n={pc.support}</span></div>
                    <div className="text-stone-400">P <b className="font-mono text-stone-200">{num(pc.precision, 3)}</b></div>
                    <div className="text-stone-400">R <b className="font-mono text-stone-200">{num(pc.recall, 3)}</b></div>
                    <div className="text-stone-400">F1 <b className="font-mono text-stone-200">{num(pc.f1, 3)}</b></div>
                  </div>
                ) : null;
              })}
            </div>
          )}
          {more && (
            <div className="mt-3 flex flex-wrap gap-1.5 text-[10px]">
              <Badge color="#94A3B8">precision_macro {num(cur.precision_macro)}</Badge>
              <Badge color="#94A3B8">recall_macro {num(cur.recall_macro)}</Badge>
              <Badge color="#94A3B8">recall_micro {num(cur.recall_micro)}</Badge>
              <Badge color="#94A3B8">recall_weighted {num(cur.recall_weighted)}</Badge>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}

// ---------- Strategy heatmap ----------
type Cell3 = { a: Action; p: Record<Action, number> };
function cellsOf(m: StrategyMap, t: "hard" | "soft"): Cell3[][] {
  const g = m[t];
  return g.rows.map((_, r) => m.cols.map((__, c) => ({ a: g.action[r][c], p: { stand: g.p_stand[r][c], hit: g.p_hit[r][c], double: g.p_double[r][c] } })));
}

function HeatGrid({ m, t, opt, diff, onHover }: { m: StrategyMap; t: "hard" | "soft"; opt?: StrategyMap; diff: boolean; onHover: (s: string | null) => void }) {
  const cells = cellsOf(m, t);
  const oc = opt ? cellsOf(opt, t) : null;
  const rows = m[t].rows;
  return (
    <div>
      <div className="mb-1 text-xs font-bold text-stone-300">{t === "hard" ? "하드 핸드" : "소프트 핸드 (A 포함)"}</div>
      <div className="grid gap-[3px]" style={{ gridTemplateColumns: `34px repeat(${m.cols.length}, minmax(0,1fr))` }}>
        <span />
        {m.cols.map((c) => <span key={c} className="text-center text-[10px] font-bold text-gold-300/80">{c === 11 ? "A" : c}</span>)}
        {rows.map((rv, r) => (
          <HeatRow key={rv} label={t === "soft" ? `S${rv}` : String(rv)} cells={cells[r]} optRow={oc?.[r]} diff={diff} cols={m.cols} onHover={onHover} />
        ))}
      </div>
    </div>
  );
}

function HeatRow({ label, cells, optRow, diff, cols, onHover }: { label: string; cells: Cell3[]; optRow?: Cell3[]; diff: boolean; cols: number[]; onHover: (s: string | null) => void }) {
  return (
    <>
      <span className="pr-1 text-right text-[10px] font-bold leading-6 text-stone-400">{label}</span>
      {cells.map((c, i) => {
        const o = optRow?.[i];
        const mismatch = o ? o.a !== c.a : false;
        const conf = c.p[c.a];
        const bg = diff ? (mismatch ? ACTION_COLORS[c.a] : "#1c2622") : ACTION_COLORS[c.a];
        const tip = `${label} vs ${cols[i] === 11 ? "A" : cols[i]} → ${ACTION_KO[c.a]}\nP(스탠드) ${pct(c.p.stand)} · P(히트) ${pct(c.p.hit)} · P(더블) ${pct(c.p.double)}${o ? `\n최적: ${ACTION_KO[o.a]}${mismatch ? " ✗ 불일치" : " ✓"}` : ""}`;
        return (
          <span key={i} onMouseEnter={() => onHover(tip)} onMouseLeave={() => onHover(null)}
            className={`grid h-6 place-items-center rounded-[3px] text-[9px] font-black transition-transform hover:z-10 hover:scale-125 ${diff && mismatch ? "ring-2 ring-white/80" : ""}`}
            style={{ background: bg, opacity: diff ? 1 : 0.45 + 0.55 * conf, color: "rgba(0,0,0,.7)" }}>
            {diff ? (mismatch ? ACTION_EN[c.a][0] : "") : ACTION_EN[c.a][0]}
          </span>
        );
      })}
    </>
  );
}

export function StrategyHeatmap() {
  const { maps, models, error, refresh } = useModels();
  const ids = (Object.keys(maps) as ModelId[]);
  const [sel, setSel] = useState<ModelId>(ids.includes("mlp") ? "mlp" : ids[0] ?? "optimal");
  const [diff, setDiff] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const m = maps[sel] ?? maps.optimal;
  if (!m) {
    return (
      <Panel title="전략 히트맵 (결정 경계)" icon={<Grid3x3 size={16} />}>
        <div className="flex flex-wrap items-center gap-3 py-4 text-sm text-stone-400">
          {error ?? "전략 맵 데이터를 불러올 수 없습니다."}
          <button type="button" onClick={() => void refresh()} className="ml-auto flex items-center gap-1.5 rounded-lg border border-gold-500/40 px-3 py-1.5 text-xs font-bold text-gold-200 hover:bg-gold-500/10">다시 시도</button>
        </div>
      </Panel>
    );
  }
  const opt = maps.optimal;
  return (
    <Panel title="전략 히트맵 (결정 경계)" subtitle="플레이어 합계 × 딜러 업카드 · 2장 기준 · 색 = 행동, 진하기 = 확률" icon={<Grid3x3 size={16} />}
      actions={
        <>
          <Select<ModelId> value={sel} onChange={setSel} options={ids.map((id) => ({ value: id, label: models?.models.find((x) => x.id === id)?.name_ko ?? MODEL_NAMES[id] }))} />
          <Toggle checked={diff} onChange={setDiff} label="최적 대비 차이" />
        </>
      }>
      <div className="mb-3 flex flex-wrap items-center gap-3 text-xs">
        {ACTIONS.map((a) => <span key={a} className="flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm" style={{ background: ACTION_COLORS[a] }} />{ACTION_KO[a]} ({ACTION_EN[a][0]})</span>)}
        <Badge color="#22D3EE" className="ml-auto">최적 전략 일치율 {pct(m.agreement_with_optimal)}</Badge>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <HeatGrid m={m} t="hard" opt={sel === "optimal" ? undefined : opt} diff={diff && sel !== "optimal"} onHover={setHover} />
        <div className="space-y-4">
          <HeatGrid m={m} t="soft" opt={sel === "optimal" ? undefined : opt} diff={diff && sel !== "optimal"} onHover={setHover} />
          <div className="min-h-[64px] whitespace-pre-line rounded-lg border border-gold-500/20 bg-black/40 px-3 py-2 text-xs text-stone-200">
            {hover ?? "셀에 마우스를 올리면 3가지 행동 확률과 최적 전략 비교가 표시됩니다."}
          </div>
        </div>
      </div>
    </Panel>
  );
}

// ---------- Training curves ----------
export function TrainingCurves({ r }: { r: PipelineReport }) {
  const q = r.qlearning;
  const mlp = r.mlp;
  const qCurve = useMemo(() => q.curve, [q.curve]);
  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_1fr_340px]">
      <Panel title="Q-러닝 보상 곡선" subtitle={`${q.episodes.toLocaleString()} 에피소드 · 방문 상태 ${q.states_visited}개`} icon={<Activity size={16} />}>
        <ChartBox h={300}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={qCurve} margin={{ top: 8, right: 4, left: -8, bottom: 4 }}>
              <CartesianGrid stroke="#ffffff0d" />
              <XAxis dataKey="episode" {...axisProps} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
              <YAxis yAxisId="r" {...axisProps} tickFormatter={(v: number) => v.toFixed(2)} />
              <YAxis yAxisId="e" orientation="right" domain={[0, 1]} {...axisProps} />
              <Tooltip {...chartTooltipStyle} formatter={(v) => num(Number(v), 4)} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <ReferenceLine yAxisId="r" y={0} stroke="#78716c" strokeDasharray="3 3" />
              <Line yAxisId="r" type="monotone" dataKey="avg_reward" name="평균 보상" stroke="#F43F5E" strokeWidth={2.2} dot={false} />
              <Line yAxisId="e" type="monotone" dataKey="epsilon" name="탐색률 ε" stroke="#94A3B8" strokeDasharray="4 3" dot={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </ChartBox>
      </Panel>
      <Panel title="PyTorch MLP 학습 곡선" subtitle={`${mlp.curve.length} 에폭 · train/val 손실 & 검증 정확도`} icon={<LineIcon size={16} />}>
        <ChartBox h={300}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={mlp.curve} margin={{ top: 8, right: 4, left: -8, bottom: 4 }}>
              <CartesianGrid stroke="#ffffff0d" />
              <XAxis dataKey="epoch" {...axisProps} />
              <YAxis yAxisId="l" {...axisProps} tickFormatter={(v: number) => v.toFixed(2)} />
              <YAxis yAxisId="a" orientation="right" domain={["auto", 1]} {...axisProps} tickFormatter={(v: number) => `${(v * 100).toFixed(0)}%`} />
              <Tooltip {...chartTooltipStyle} formatter={(v, n) => (String(n).includes("정확도") ? pct(Number(v), 2) : num(Number(v), 4))} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Line yAxisId="l" type="monotone" dataKey="train_loss" name="학습 손실" stroke="#06B6D4" strokeWidth={2} dot={false} />
              <Line yAxisId="l" type="monotone" dataKey="val_loss" name="검증 손실" stroke="#A855F7" strokeWidth={2} dot={false} />
              <Line yAxisId="a" type="monotone" dataKey="val_accuracy" name="검증 정확도" stroke="#D4AF37" strokeWidth={2.4} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </ChartBox>
      </Panel>
      <div className="space-y-3">
        <DeviceCard d={mlp.device} />
        <div className="panel p-3 text-xs text-stone-400">
          <div className="mb-1 font-bold text-stone-200">단계별 소요 시간</div>
          {Object.entries(r.durations).map(([k, v]) => (
            <div key={k} className="flex justify-between border-b border-white/5 py-0.5"><span className="font-mono">{k}</span><span className="font-mono text-gold-300">{(v ?? 0).toFixed(2)}s</span></div>
          ))}
        </div>
      </div>
    </div>
  );
}
