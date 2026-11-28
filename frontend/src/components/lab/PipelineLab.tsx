import { Cpu, Database, ListChecks, Loader2, Play, RefreshCw, RotateCcw, Rocket, SlidersHorizontal, Square, Trophy, Zap } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, errMsg } from "../../api/client";
import type { JobStage, JobStatus, PipelineDefaults, PipelineParams, PipelineSummary } from "../../api/types";
import { useModels } from "../../context/ModelsContext";
import { cancelNotice, isTerminal, useJob } from "../../hooks/useJob";
import { audio } from "../../lib/audio";
import { int, pct } from "../../lib/format";
import { Badge, Disclosure, Panel, SectionTitle, StatTile } from "../common/ui";
import { DeviceCard, DeviceSelector, LogConsole, MilestoneSummary, OverallProgress, ParamForm, RunSummary, STAGE_LABELS, STAGE_ORDER, StageTimeline } from "./LabParts";

const QUICK: Partial<PipelineParams> = { n_hands: 5000, q_episodes: 20000, mlp_epochs: 3, dealer_rollouts: 100000 };
const STATE_KO: Record<JobStatus["state"], string> = { queued: "대기 중", running: "실행 중", succeeded: "성공", failed: "실패", cancelled: "취소됨" };

function StatusStrip() {
  const { models, report } = useModels();
  if (!models?.bundle_version || !report) return null;
  const best = [...report.classifiers].sort((a, b) => b.accuracy - a.accuracy)[0];
  const dev = report.mlp?.device;
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <StatTile icon={dev?.device === "cuda" ? <Zap size={12} /> : <Cpu size={12} />} label="현재 적용된 모델" value={<span className="text-base">{models.bundle_version}</span>}
        sub={dev ? `${dev.device.toUpperCase()} · ${dev.device_name || "알 수 없음"}` : "디바이스 알 수 없음"} tone="gold" />
      <StatTile icon={<Trophy size={12} />} label="최고 성능 AI" value={best ? pct(best.accuracy) : "—"}
        sub={best ? `${best.name_ko} · 최적 일치 ${pct(best.agreement_with_optimal)}` : "분류 모델 없음"} tone="win" />
      <StatTile icon={<Database size={12} />} label="학습 데이터" value={`${int(report.dataset.n_hands)}핸드`} sub={`${int(report.dataset.n_rows)}개 의사결정`} />
    </div>
  );
}

export function PipelineLab() {
  const { models, refresh } = useModels();
  const [defs, setDefs] = useState<PipelineDefaults | null>(null);
  const [params, setParams] = useState<PipelineParams | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [runErr, setRunErr] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    setLoadErr(null);
    try {
      const d = await api.pipelineDefaults();
      setDefs(d);
      setParams((p) => p ?? d.defaults);
      const cur = await api.currentJob("pipeline");
      if (cur && !isTerminal(cur.state)) setJobId(cur.job_id);
    } catch (e) { setLoadErr(errMsg(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // `running` also covers the gap between POST /pipeline/run and the first status, so Start cannot double-launch.
  const { job, logs, error: pollErr, active: running, applyStatus } = useJob(jobId, (j) => {
    if (j.state === "succeeded") { audio.play("blackjack"); void refresh(); }
    else if (j.state === "failed") audio.play("lose");
  });

  const start = async (p: PipelineParams | null) => {
    if (!p) return;
    audio.unlock();
    audio.play("chips_stack");
    setRunErr(null);
    setStarting(true);
    try {
      const { job_id } = await api.runPipeline(p);
      setJobId(job_id);
    } catch (e) {
      if (e instanceof ApiError && e.code === "JOB_RUNNING") {
        const cur = await api.currentJob("pipeline").catch(() => null);
        if (cur) setJobId(cur.job_id);
        setRunErr("이미 실행 중인 파이프라인 작업에 연결했습니다.");
      } else setRunErr(errMsg(e));
    } finally { setStarting(false); }
  };

  const cancel = async () => {
    if (!jobId) return;
    audio.play("click");
    try {
      const res = await api.cancelJob(jobId);
      applyStatus(res);
      setRunErr(cancelNotice(res));
    } catch (e) { setRunErr(errMsg(e)); }
  };

  const set = (p: Partial<PipelineParams>) => setParams((cur) => (cur ? { ...cur, ...p } : cur));

  const stages: JobStage[] = job?.stages.length ? job.stages
    : STAGE_ORDER.map((id) => ({ id, label_ko: STAGE_LABELS[id], state: "pending", seconds: null, progress: 0 }));
  const summary = job?.state === "succeeded" && job.kind === "pipeline" ? (job.result as PipelineSummary | null) : null;
  const canStart = !!defs && !starting && !running;
  const jp = running && job?.kind === "pipeline" ? (job.params as PipelineParams) : null;

  return (
    <div className="space-y-5">
      <SectionTitle kicker="ML PIPELINE LAB" title="파이프라인 실습" desc="최적 전략 계산부터 데이터 생성, 9개 AI 모델 학습, 테이블 자동 적용까지 한 번에 실행합니다." />

      {loadErr && (
        <div className="panel flex flex-wrap items-center gap-3 px-4 py-3 text-sm text-rose-300">
          {loadErr}
          <button onClick={() => void load()} className="ml-auto flex items-center gap-1.5 rounded-lg border border-gold-500/40 px-3 py-1.5 text-gold-200"><RefreshCw size={14} />다시 시도</button>
        </div>
      )}

      <StatusStrip />

      <Panel title="원클릭 학습" icon={<Rocket size={16} />}
        subtitle={job ? `작업 ${job.job_id.slice(0, 8)} · ${STATE_KO[job.state]}` : "버튼 한 번으로 데이터 생성부터 9개 AI 모델 학습·자동 적용까지 완료합니다."}>
        <div className="space-y-4">
          {running ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-2 text-sm text-gold-200"><Loader2 size={16} className="animate-spin" />학습이 진행 중입니다…</span>
              <button onClick={() => void cancel()} className="ml-auto flex items-center gap-1.5 rounded-xl bg-lose/90 px-5 py-2.5 text-sm font-bold text-white"><Square size={14} />취소</button>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <button disabled={!canStart} onClick={() => void start(defs && defs.defaults)}
                className="btn-gold flex flex-col items-start gap-0.5 rounded-2xl px-5 py-4 text-left disabled:opacity-40">
                <span className="flex items-center gap-2 text-base font-black">{starting ? <Loader2 size={17} className="animate-spin" /> : <Play size={17} />}표준 학습 시작</span>
                <span className="text-xs font-semibold opacity-80">{int(defs?.defaults.n_hands ?? 30000)}핸드 · 권장 · 약 30초</span>
              </button>
              <button disabled={!canStart} onClick={() => void start(defs && { ...defs.defaults, ...QUICK })}
                className="flex flex-col items-start gap-0.5 rounded-2xl border-2 border-ml/50 bg-ml/5 px-5 py-4 text-left text-cyan-100 transition hover:bg-ml/10 disabled:opacity-40">
                <span className="flex items-center gap-2 text-base font-black"><Rocket size={17} />빠른 테스트 학습</span>
                <span className="text-xs font-semibold text-cyan-200/70">{int(QUICK.n_hands)}핸드 · 빠른 체험 · 약 15초</span>
              </button>
            </div>
          )}
          {!defs && !loadErr && <p className="flex items-center gap-2 text-xs text-stone-400"><Loader2 size={13} className="animate-spin" />기본 설정을 불러오는 중…</p>}

          {(job || running) && <OverallProgress value={job?.progress ?? 0} label={job?.stage_label_ko ?? null} state={job?.state ?? "queued"} />}
          {job && <MilestoneSummary stages={stages} jobActive={running || job.state === "succeeded"} />}
          {(runErr || pollErr) && <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200">{runErr ?? pollErr}</p>}
          {job?.state === "failed" && job.error && <p className="rounded-lg bg-lose/10 px-3 py-2 text-xs text-rose-300">오류: {job.error}</p>}
          {job?.state === "cancelled" && <p className="rounded-lg bg-white/5 px-3 py-2 text-xs text-stone-300">작업이 취소되었습니다. 취소된 작업은 모델을 배포하지 않습니다.</p>}
        </div>
      </Panel>

      {summary && <RunSummary s={summary} />}

      <Disclosure title="고급 설정 (파라미터 직접 조정)" icon={<SlidersHorizontal size={16} />}>
        {!params || !defs ? (
          <div className="flex items-center gap-2 py-6 text-sm text-stone-400"><Loader2 size={16} className="animate-spin" />기본 파라미터를 불러오는 중…</div>
        ) : (
          <div className="space-y-5">
            {jp && (
              <p className="rounded-lg border border-gold-500/30 bg-gold-500/10 px-3 py-2 text-xs text-gold-100">
                실행 중인 작업 설정: {int(jp.n_hands)}핸드 · 시드 {jp.seed} · 스케일러 {jp.scaler} <span className="text-stone-400">(아래 입력값은 다음 실행용 초안입니다)</span>
              </p>
            )}
            <DeviceSelector value={params.device} onChange={(d) => set({ device: d })} system={models?.system} disabled={running} />
            <ParamForm params={params} bounds={defs.bounds} set={set} disabled={running} />
            <div className="flex flex-wrap justify-end gap-2 border-t border-gold-500/10 pt-4">
              <button disabled={running} onClick={() => { audio.play("click"); setParams(defs.defaults); }}
                className="flex items-center gap-1 rounded-lg border border-gold-500/30 px-3 py-2 text-xs font-bold text-stone-200 hover:bg-white/5 disabled:opacity-40"><RotateCcw size={13} />기본값 복원</button>
              <button disabled={running || starting} onClick={() => void start(params)}
                className="btn-gold flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-40"><Play size={14} />현재 설정으로 학습 시작</button>
            </div>
          </div>
        )}
      </Disclosure>

      <Disclosure title="상세 단계 · 실시간 로그" icon={<ListChecks size={16} />} badge={<Badge color="#94A3B8">{logs.length}줄</Badge>}>
        <div className="grid gap-5 xl:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
          <div className="space-y-4">
            <StageTimeline stages={stages} />
            {summary?.device && <DeviceCard d={summary.device} />}
          </div>
          <LogConsole logs={logs} running={running} />
        </div>
      </Disclosure>
    </div>
  );
}
