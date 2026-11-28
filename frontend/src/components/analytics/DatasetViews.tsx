// DatasetOverview · EncodingView · ScalerComparison
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Binary, Database, Scaling, Table2 } from "lucide-react";
import type { PipelineReport, ScalerName } from "../../api/types";
import { int, num, pct } from "../../lib/format";
import { ACTION_COLORS, ACTION_KO } from "../../lib/modelMeta";
import { Badge, ChartBox, Disclosure, Panel, Segmented, StatTile, axisProps, chartTooltipStyle } from "../common/ui";

const ROLE_COLOR = { feature: "#22D3EE", target: "#D4AF37", info: "#94A3B8" } as const;
const ROLE_KO = { feature: "특성", target: "타깃", info: "정보" } as const;

export function DatasetOverview({ r }: { r: PipelineReport }) {
  const d = r.dataset;
  const cols = Array.from(new Set([...Object.keys(d.missing_before), ...Object.keys(d.missing_after)]));
  const missing = cols.map((c) => ({ col: c, before: d.missing_before[c] ?? 0, after: d.missing_after[c] ?? 0 }));
  const balance = (["stand", "hit", "double"] as const).map((a) => ({ name: ACTION_KO[a], key: a, value: d.class_balance[a] ?? 0 }));
  const total = balance.reduce((s, b) => s + b.value, 0) || 1;
  const previewCols = d.preview[0] ? Object.keys(d.preview[0]) : [];
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="결정 행 수" value={int(d.n_rows)} sub="플레이어 의사결정 1건 = 1행" tone="gold" />
        <StatTile label="시뮬레이션 핸드" value={int(d.n_hands)} sub={`핸드당 ${(d.n_rows / Math.max(1, d.n_hands)).toFixed(2)}행`} />
        <StatTile label="결측치 (처리 전)" value={int(Object.values(d.missing_before).reduce((a, b) => a + b, 0))} tone="lose" />
        <StatTile label="결측치 (처리 후)" value={int(Object.values(d.missing_after).reduce((a, b) => a + b, 0))} tone="win" sub="학습셋 중앙값 대치" />
      </div>
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="결측치 처리 전·후" subtitle="isnull().sum() → fillna(train median)" icon={<Database size={16} />}>
          <ChartBox h={260}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={missing} margin={{ top: 8, right: 8, left: -10, bottom: 4 }}>
                <CartesianGrid stroke="#ffffff10" vertical={false} />
                <XAxis dataKey="col" {...axisProps} />
                <YAxis {...axisProps} />
                <Tooltip {...chartTooltipStyle} cursor={{ fill: "#ffffff08" }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="before" name="처리 전" fill="#F43F5E" radius={[4, 4, 0, 0]} />
                <Bar dataKey="after" name="처리 후" fill="#34D399" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartBox>
        </Panel>
        <Panel title="3클래스 정답 분포" subtitle="최적 행동 레이블 (stand / hit / double)">
          <div className="grid grid-cols-[1fr_auto] items-center gap-2">
            <ChartBox h={240}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={balance} dataKey="value" nameKey="name" innerRadius="55%" outerRadius="85%" paddingAngle={2} stroke="none">
                    {balance.map((b) => <Cell key={b.key} fill={ACTION_COLORS[b.key]} />)}
                  </Pie>
                  <Tooltip {...chartTooltipStyle} />
                </PieChart>
              </ResponsiveContainer>
            </ChartBox>
            <ul className="space-y-2 pr-2">
              {balance.map((b) => (
                <li key={b.key} className="text-sm">
                  <span className="flex items-center gap-1.5 font-bold" style={{ color: ACTION_COLORS[b.key] }}><i className="h-2.5 w-2.5 rounded-sm" style={{ background: ACTION_COLORS[b.key] }} />{b.name}</span>
                  <span className="font-mono text-stone-300">{int(b.value)} <span className="text-stone-500">({pct(b.value / total)})</span></span>
                </li>
              ))}
            </ul>
          </div>
        </Panel>
      </div>
      <Disclosure title="원본 데이터 · 컬럼 사전 · 업카드 집계 보기" icon={<Table2 size={16} />}>
        <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="딜러 업카드별 집계" subtitle="groupby('dealer_up_label') · 학습셋 기준 버스트율 인코딩의 원천" icon={<Table2 size={16} />} bodyClass="p-0">
          <div className="scroll-thin max-h-[330px] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-[#0d1512] text-[11px] text-stone-400">
                <tr><th className="px-3 py-2 text-left">업카드</th><th className="px-3 text-right">표본 수</th><th className="px-3 text-right">딜러 버스트율</th><th className="px-3 text-right">히트 비율</th><th className="px-3 text-right">평균 보상</th></tr>
              </thead>
              <tbody>
                {d.groupby_dealer_up.map((g) => (
                  <tr key={g.dealer_up_label} className="border-t border-white/5">
                    <td className="px-3 py-1.5 font-display font-bold text-gold-300">{g.dealer_up_label}</td>
                    <td className="px-3 text-right font-mono text-stone-300">{int(g.n)}</td>
                    <td className="px-3 text-right">
                      <div className="ml-auto flex w-32 items-center gap-2">
                        <div className="h-1.5 flex-1 rounded bg-white/5"><div className="h-full rounded bg-win" style={{ width: `${g.dealer_bust_rate * 100}%` }} /></div>
                        <span className="w-12 font-mono text-xs text-stone-200">{pct(g.dealer_bust_rate)}</span>
                      </div>
                    </td>
                    <td className="px-3 text-right font-mono text-stone-300">{pct(g.hit_rate)}</td>
                    <td className={`px-3 text-right font-mono ${g.mean_reward >= 0 ? "text-win" : "text-lose"}`}>{num(g.mean_reward, 3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel title="컬럼 사전" subtitle={d.csv_path} bodyClass="p-0">
          <div className="scroll-thin max-h-[330px] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-[#0d1512] text-[11px] text-stone-400"><tr><th className="px-3 py-2 text-left">컬럼</th><th className="px-3 text-left">타입</th><th className="px-3 text-left">역할</th><th className="px-3 text-left">설명</th></tr></thead>
              <tbody>
                {d.columns.map((c) => (
                  <tr key={c.name} className="border-t border-white/5">
                    <td className="px-3 py-1.5 font-mono text-xs text-ivory">{c.name}</td>
                    <td className="px-3 font-mono text-[11px] text-stone-400">{c.dtype}</td>
                    <td className="px-3"><Badge color={ROLE_COLOR[c.role]}>{ROLE_KO[c.role]}</Badge></td>
                    <td className="px-3 text-xs text-stone-300">{c.description_ko}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
      <Panel title="데이터 미리보기" subtitle={`상위 ${d.preview.length}행 · NaN은 null로 표시`} bodyClass="p-0">
        <div className="scroll-thin max-h-[380px] overflow-auto">
          <table className="w-full whitespace-nowrap text-xs">
            <thead className="sticky top-0 bg-[#0d1512] text-[11px] text-gold-300/80"><tr>{previewCols.map((c) => <th key={c} className="px-2.5 py-2 text-left font-mono font-semibold">{c}</th>)}</tr></thead>
            <tbody>
              {d.preview.map((row, i) => (
                <tr key={i} className="border-t border-white/5 hover:bg-white/[0.03]">
                  {previewCols.map((c) => {
                    const v = row[c];
                    return <td key={c} className={`px-2.5 py-1 font-mono ${v === null ? "italic text-rose-400" : "text-stone-300"}`}>{v === null ? "NaN" : typeof v === "number" && !Number.isInteger(v) ? v.toFixed(3) : String(v)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
        </div>
      </Disclosure>
    </div>
  );
}

export function EncodingView({ r }: { r: PipelineReport }) {
  const e = r.encoding;
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_1.6fr]">
      <Panel title="LabelEncoder" subtitle={`${e.label_encoder.column} → hand_type_code`} icon={<Binary size={16} />}>
        <div className="space-y-2">
          {e.label_encoder.classes.map((c, i) => (
            <div key={c} className="flex items-center gap-3 rounded-lg bg-black/30 px-3 py-2">
              <span className="font-mono text-sm text-ivory">"{c}"</span>
              <span className="text-stone-500">→</span>
              <span className="grid h-8 w-8 place-items-center rounded-md bg-ml/15 font-mono font-bold text-cyan-200">{e.label_encoder.codes[i]}</span>
            </div>
          ))}
        </div>
      </Panel>
      <Panel title="BinaryEncoder" subtitle={`${e.binary_encoder.column} (10개 범주) → ${e.binary_encoder.bits}비트`} icon={<Binary size={16} />}
        actions={<Badge color={e.backend === "category_encoders" ? "#34D399" : "#F59E0B"}>백엔드: {e.backend === "category_encoders" ? "category_encoders" : "내장 대체 구현(builtin)"}</Badge>}>
        <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-2">
          {e.binary_encoder.mapping.map((m) => (
            <div key={m.label} className="flex items-center gap-3">
              <span className="w-8 text-right font-display text-lg font-bold text-gold-300">{m.label}</span>
              <div className="flex gap-1">
                {m.bits.map((b, i) => (
                  <span key={i} className={`grid h-7 w-7 place-items-center rounded font-mono text-sm font-bold ${b ? "bg-gold-500 text-black shadow-[0_0_8px_rgba(212,175,55,.5)]" : "bg-white/5 text-stone-500"}`}>{b}</span>
                ))}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-3 text-[11px] text-stone-500">각 범주는 순서번호(1~10)를 이진수로 표현한 {e.binary_encoder.bits}개 열(dealer_up_label_0…{e.binary_encoder.bits - 1})로 변환됩니다. 원-핫(10열)보다 차원이 작습니다.</p>
      </Panel>
    </div>
  );
}

const SCALER_KO: Record<string, string> = { none: "스케일링 없음", standard: "StandardScaler", minmax: "MinMaxScaler", robust: "RobustScaler" };

function BoxRow({ s, lo, hi }: { s: PipelineReport["scaling"]["comparison"][number]["stats"][number]; lo: number; hi: number }) {
  const x = (v: number) => `${((v - lo) / (hi - lo || 1)) * 100}%`;
  return (
    <div className="flex flex-col gap-1 text-xs sm:grid sm:grid-cols-[150px_1fr_150px] sm:items-center sm:gap-3">
      <span className="truncate font-mono text-stone-300">{s.feature}</span>
      <div className="relative h-6 w-full">
        <div className="absolute top-1/2 h-px bg-stone-500" style={{ left: x(s.min), right: `calc(100% - ${x(s.max)})` }} />
        <div className="absolute top-1 h-4 rounded-sm border border-ml/70 bg-ml/25" style={{ left: x(s.q1), width: `calc(${x(s.q3)} - ${x(s.q1)})` }} />
        <div className="absolute top-0.5 h-5 w-0.5 bg-gold-300" style={{ left: x(s.median) }} />
        <div className="absolute top-1.5 h-3 w-px bg-stone-400" style={{ left: x(s.min) }} />
        <div className="absolute top-1.5 h-3 w-px bg-stone-400" style={{ left: x(s.max) }} />
      </div>
      <span className="font-mono text-[10px] text-stone-500 sm:text-right">{num(s.min, 2)} · {num(s.median, 2)} · {num(s.max, 2)}</span>
    </div>
  );
}

export function ScalerComparison({ r }: { r: PipelineReport }) {
  const sc = r.scaling;
  const [pick, setPick] = useState<"none" | ScalerName>(sc.selected);
  const data = sc.comparison.map((c) => ({ name: SCALER_KO[c.scaler] ?? c.scaler, scaler: c.scaler, knn: c.knn_accuracy, logistic: c.logistic_accuracy }));
  const cur = sc.comparison.find((c) => c.scaler === pick) ?? sc.comparison[0];
  const lo = cur ? Math.min(...cur.stats.map((s) => s.min)) : 0;
  const hi = cur ? Math.max(...cur.stats.map((s) => s.max)) : 1;
  const accs = data.flatMap((d) => [d.knn, d.logistic]);
  const yMin = Math.max(0, Math.floor((Math.min(...accs) - 0.03) * 20) / 20);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel title="스케일러별 테스트 정확도" subtitle="각 스케일러를 학습셋에만 fit → 테스트셋 평가 (KNN · 로지스틱)" icon={<Scaling size={16} />}
        actions={<Badge color="#D4AF37">선택: {SCALER_KO[sc.selected]}</Badge>}>
        <ChartBox h={300}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 8, left: -6, bottom: 4 }}>
              <CartesianGrid stroke="#ffffff10" vertical={false} />
              <XAxis dataKey="name" {...axisProps} />
              <YAxis domain={[yMin, 1]} tickFormatter={(v: number) => `${(v * 100).toFixed(0)}%`} {...axisProps} />
              <Tooltip {...chartTooltipStyle} cursor={{ fill: "#ffffff08" }} formatter={(v) => pct(Number(v), 2)} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="knn" name="KNN" fill="#10B981" radius={[4, 4, 0, 0]} />
              <Bar dataKey="logistic" name="로지스틱 회귀" fill="#3B82F6" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartBox>
      </Panel>
      <Panel title="특성 분포 (박스 통계)" subtitle="min · Q1 · median · Q3 · max — 스케일러 적용 후"
        actions={<Segmented size="xs" value={pick} onChange={setPick} options={sc.comparison.map((c) => ({ value: c.scaler, label: c.scaler }))} />}>
        <div className="space-y-2">
          {cur?.stats.map((s) => <BoxRow key={s.feature} s={s} lo={lo} hi={hi} />)}
        </div>
        <p className="mt-3 text-[11px] text-stone-500">공통 축 범위: {num(lo, 2)} ~ {num(hi, 2)} · 스케일링 없이는 player_total 같은 큰 값이 거리 기반 KNN을 지배합니다.</p>
      </Panel>
    </div>
  );
}
