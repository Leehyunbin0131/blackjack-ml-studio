import { useMemo, useState } from "react";
import { Box, Coins, Database, Orbit, RefreshCw, Timer, Trophy } from "lucide-react";
import type { ModelId, PipelineReport, StrategyMap } from "../../api/types";
import { useModels } from "../../context/ModelsContext";
import { int, pct, secs, signed } from "../../lib/format";
import { ACTIONS, ACTION_COLORS, ACTION_KO, MODEL_NAMES } from "../../lib/modelMeta";
import { Badge, Disclosure, EmptyState, Panel, SectionTitle, Segmented, Select, StatTile } from "../common/ui";
import { STAGE_LABELS, STAGE_ORDER } from "../lab/LabParts";
import { BettingAnalysis } from "./BettingAnalysis";
import { DatasetOverview, EncodingView, ScalerComparison } from "./DatasetViews";
import { ClassifierLeaderboard, PcaScatter2D, RegressionPanel, StrategyHeatmap } from "./ModelViews";
import { Scatter3D, type Scatter3DData } from "./Scatter3D";

type SubTab = "summary" | "3d" | "betting" | "details";
const SUB_TABS: { value: SubTab; label: string }[] = [
  { value: "summary", label: "핵심 요약" }, { value: "3d", label: "3D 시각화" },
  { value: "betting", label: "동적 베팅" }, { value: "details", label: "데이터·전처리 상세" },
];

type Metric = "p_hit" | "p_double" | "p_stand" | "ev_max";
const METRIC_KO: Record<Metric, string> = { p_hit: "P(히트)", p_double: "P(더블)", p_stand: "P(스탠드)", ev_max: "최대 EV" };

function surfaceData(m: StrategyMap, t: "hard" | "soft", metric: Metric): Scatter3DData {
  const g = m[t];
  const ev = m.ev?.[t];
  const height = g.rows.map((_, r) => m.cols.map((__, c) => {
    if (metric === "ev_max" && ev) { const e = ev[r][c]; return Math.max(e.ev_stand, e.ev_hit, e.ev_double); }
    return g[metric === "ev_max" ? "p_hit" : metric][r][c];
  }));
  const colors = g.rows.map((_, r) => m.cols.map((__, c) => ACTION_COLORS[g.action[r][c]]));
  const tips = g.rows.map((rv, r) => m.cols.map((cv, c) => {
    const e = ev?.[r][c];
    return `${t === "soft" ? "소프트" : "하드"} ${rv} vs ${cv === 11 ? "A" : cv} → ${ACTION_KO[g.action[r][c]]}\n` +
      `P(스탠드) ${pct(g.p_stand[r][c])} · P(히트) ${pct(g.p_hit[r][c])} · P(더블) ${pct(g.p_double[r][c])}` +
      (e ? `\nEV 스탠드 ${e.ev_stand.toFixed(3)} · 히트 ${e.ev_hit.toFixed(3)} · 더블 ${e.ev_double.toFixed(3)}` : "");
  }));
  return {
    kind: "surface", cols: m.cols, rows: g.rows, height, colors, tips,
    axes: ["딜러 업카드", METRIC_KO[metric], "플레이어 합계"],
    yRange: metric === "ev_max" ? undefined : [0, 1],
  };
}

function Viz3D({ r, visible }: { r: PipelineReport; visible: boolean }) {
  const { maps, activeTab, models } = useModels();
  const [mode, setMode] = useState<"pca" | "surface">("pca");
  const ids = Object.keys(maps) as ModelId[];
  const [model, setModel] = useState<ModelId>("optimal");
  const [metric, setMetric] = useState<Metric>("p_hit");
  const [hand, setHand] = useState<"hard" | "soft">("hard");
  const map = maps[model] ?? maps.optimal;
  const metricOk: Metric = metric === "ev_max" && !map?.ev ? "p_hit" : metric;
  const ev3 = r.pca.explained_variance_3d;

  const data = useMemo<Scatter3DData | null>(() => {
    if (mode === "pca") {
      return {
        kind: "points",
        axes: [`PC1 ${pct(ev3[0])}`, `PC2 ${pct(ev3[1])}`, `PC3 ${pct(ev3[2])}`],
        points: r.pca.points.map((p) => ({
          x: p.x, y: p.y, z: p.z, color: ACTION_COLORS[ACTIONS[p.label]],
          tip: `${ACTION_KO[ACTIONS[p.label]]} · ${p.soft ? "소프트" : "하드"} ${p.player_total} vs ${p.dealer_up === 11 ? "A" : p.dealer_up}\nPC (${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)})`,
        })),
      };
    }
    return map ? surfaceData(map, hand, metricOk) : null;
  }, [mode, r.pca.points, ev3, map, hand, metricOk]);

  return (
    <Panel title="인터랙티브 3D 시각화" subtitle={mode === "pca" ? "(a) PCA 3D 상태 공간 — 테스트셋 3클래스" : "(b) 3D 전략 곡면 — Player Total × Dealer Upcard × 선택 모델 확률/EV"}
      icon={<Orbit size={16} />}
      actions={
        <Segmented value={mode} onChange={setMode} options={[{ value: "pca", label: "(a) PCA 3D 상태 공간" }, { value: "surface", label: "(b) 3D 전략 곡면" }]} />
      }>
      {mode === "surface" && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Select<ModelId> value={model} onChange={setModel} options={ids.map((id) => ({ value: id, label: models?.models.find((m) => m.id === id)?.name_ko ?? MODEL_NAMES[id] }))} />
          <Segmented size="xs" value={metricOk} onChange={setMetric}
            options={(["p_hit", "p_double", "p_stand", ...(map?.ev ? ["ev_max"] : [])] as Metric[]).map((k) => ({ value: k, label: METRIC_KO[k] }))} />
          <Segmented size="xs" value={hand} onChange={setHand} options={[{ value: "hard", label: "하드" }, { value: "soft", label: "소프트" }]} />
          <span className="ml-auto flex gap-3 text-[11px] text-stone-400">
            {ACTIONS.map((a) => <span key={a} className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm" style={{ background: ACTION_COLORS[a] }} />{ACTION_KO[a]}</span>)}
          </span>
        </div>
      )}
      {mode === "pca" && (
        <div className="mb-3 flex flex-wrap gap-2 text-[11px]">
          {ACTIONS.map((a) => <Badge key={a} color={ACTION_COLORS[a]}>{ACTION_KO[a]}</Badge>)}
          <span className="ml-auto text-stone-400">누적 설명 분산 {pct(ev3[0] + ev3[1] + ev3[2])} · {r.pca.points.length.toLocaleString()}개 점</span>
        </div>
      )}
      {data ? <Scatter3D data={data} active={activeTab === "analytics" && visible} /> : <p className="py-16 text-center text-sm text-stone-500">전략 맵이 없습니다.</p>}
    </Panel>
  );
}

function Loadings({ r }: { r: PipelineReport }) {
  return (
    <div className="scroll-thin max-h-[420px] overflow-auto">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-[#0d1512] text-[11px] text-stone-400"><tr><th className="px-2 py-1.5 text-left">특성</th><th className="px-2 text-right">PC1</th><th className="px-2 text-right">PC2</th><th className="px-2 text-right">PC3</th></tr></thead>
        <tbody>
          {r.pca.loadings.map((l) => (
            <tr key={l.feature} className="border-t border-white/5">
              <td className="px-2 py-1 font-mono text-stone-300">{l.feature}</td>
              {l.pc.map((v, i) => (
                <td key={i} className="px-2 text-right font-mono" style={{ color: v >= 0 ? "#34D399" : "#F43F5E", background: `rgba(${v >= 0 ? "52,211,153" : "244,63,94"},${Math.min(0.35, Math.abs(v) * 0.5)})` }}>{v.toFixed(2)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ExecutiveKpis({ r }: { r: PipelineReport }) {
  const best = [...r.classifiers].sort((a, b) => b.accuracy - a.accuracy)[0];
  const d = r.dataset;
  const cleaned = Object.values(d.missing_before).reduce((a, b) => a + b, 0) - Object.values(d.missing_after).reduce((a, b) => a + b, 0);
  const b = r.betting;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
      <StatTile icon={<Trophy size={12} />} label="최고 성능 AI" tone="gold" value={best ? best.name_ko : "—"}
        sub={best ? `정확도 ${pct(best.accuracy)} · 최적 일치 ${pct(best.agreement_with_optimal)}` : "분류 모델 없음"} />
      <StatTile icon={<Database size={12} />} label="학습 데이터" value={`${int(d.n_hands)}핸드`}
        sub={`${int(d.n_rows)}개 의사결정 · 결측치 ${int(cleaned)}건 정리`} />
      <StatTile icon={<Coins size={12} />} label="동적 베팅 요약" tone="ml"
        value={b ? `${b.backtest.ml_kelly_avg_mult.toFixed(2)}×` : "—"}
        sub={b ? `ML 켈리 평균 배수 · TC 기울기 ${signed(b.ridge_coef.true_count, 4)}` : "베팅 리포트 없음"} />
    </div>
  );
}

export function AnalyticsDashboard() {
  const { report, bundleReady, loading, refresh, error } = useModels();
  const [subTab, setSubTab] = useState<SubTab>("summary");
  if (!bundleReady || !report) {
    return (
      <div className="py-10">
        {error && !loading ? <EmptyState title="리포트를 불러오지 못했습니다" message={error} /> : <EmptyState />}
      </div>
    );
  }
  const r = report;
  const timedStages = STAGE_ORDER.filter((id) => r.durations[id] != null);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <SectionTitle kicker="ANALYTICS" title="AI 모델 분석" desc={`번들 ${r.bundle_version} · ${new Date(r.trained_at).toLocaleString("ko-KR")}`} />
        <button onClick={() => void refresh()} className="mb-3 ml-auto flex items-center gap-1.5 rounded-lg border border-gold-500/30 px-3 py-1.5 text-xs font-bold text-stone-200 hover:bg-white/5">
          <RefreshCw size={13} className={loading ? "animate-spin" : ""} />새로고침
        </button>
      </div>
      <ExecutiveKpis r={r} />
      <div className="overflow-x-auto"><Segmented value={subTab} onChange={setSubTab} options={SUB_TABS} /></div>

      <div hidden={subTab !== "summary"} className="space-y-5">
        <ClassifierLeaderboard r={r} />
        <StrategyHeatmap />
      </div>

      <div hidden={subTab !== "3d"} className="space-y-5">
        <Viz3D r={r} visible={subTab === "3d"} />
        <Disclosure title="PCA 2D 산점도 · 특성 기여도(Loadings) 보기" icon={<Box size={16} />}>
          <div className="grid gap-5 xl:grid-cols-[1.3fr_1fr]">
            <Panel title="PCA 2D 산점도" subtitle={`설명 분산 PC1 ${pct(r.pca.explained_variance_2d[0])} · PC2 ${pct(r.pca.explained_variance_2d[1])}`}><PcaScatter2D r={r} /></Panel>
            <Panel title="PCA 적재량 (loadings)" subtitle="각 주성분에 대한 특성 기여도"><Loadings r={r} /></Panel>
          </div>
        </Disclosure>
      </div>

      <div hidden={subTab !== "betting"}>
        {r.betting ? <BettingAnalysis b={r.betting} /> : <p className="text-sm text-stone-500">이 번들에는 동적 베팅 리포트가 없습니다.</p>}
      </div>

      <div hidden={subTab !== "details"} className="space-y-8">
        <section><SectionTitle kicker="DATASET" title="데이터셋 개요" desc="결측치 처리 · 3클래스 분포" /><DatasetOverview r={r} /></section>
        <section><SectionTitle kicker="ENCODING" title="범주형 인코딩" desc="LabelEncoder(hand_type) · BinaryEncoder(dealer_up_label → 4비트)" /><EncodingView r={r} /></section>
        <section><SectionTitle kicker="SCALING" title="스케일러 비교" desc="학습셋 fit, 테스트셋 평가 (누수 없음)" /><ScalerComparison r={r} /></section>
        <section><SectionTitle kicker="REGRESSION" title="선형 회귀 (p_win_stand)" desc="MSE · RMSE · MAE · MAPE · R²" /><RegressionPanel r={r} /></section>
        {timedStages.length > 0 && (
          <Panel title="단계별 소요 시간" icon={<Timer size={16} />}>
            <dl className="grid gap-x-5 sm:grid-cols-2">
              {timedStages.map((id) => (
                <div key={id} className="flex justify-between border-b border-white/5 py-1.5 text-xs">
                  <dt className="text-stone-300">{STAGE_LABELS[id]}</dt>
                  <dd className="font-mono text-gold-300">{secs(r.durations[id])}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        )}
      </div>
    </div>
  );
}
