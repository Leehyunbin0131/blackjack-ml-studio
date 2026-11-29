import { motion } from "framer-motion";
import { Bot, Pause, Play } from "lucide-react";
import type { BetPolicy, ModelId } from "../../../api/types";
import { audio } from "../../../lib/audio";
import { BET_POLICY_KO, MODEL_NAMES } from "../../../lib/modelMeta";
import { Panel, Select, Slider } from "../../common/ui";

export interface AutopilotSettings { on: boolean; speed: number; betMode: BetPolicy }

const SPEED_PRESETS = [1, 4, 10, 25] as const;

export function AutopilotControl({ ap, setAp, model, baseUnit, note, handsPlayed }: {
  ap: AutopilotSettings; setAp: (a: AutopilotSettings) => void; model: ModelId; baseUnit: number; note: string | null; handsPlayed: number;
}) {
  return (
    <Panel title="AI 오토파일럿" icon={<Bot size={16} />} subtitle={`선택 모델: ${MODEL_NAMES[model]}`}
      actions={
        <motion.button type="button" whileTap={{ scale: 0.94 }} onClick={() => { audio.unlock(); audio.play("click"); setAp({ ...ap, on: !ap.on }); }}
          className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-sm font-bold ${ap.on ? "bg-lose/90 text-white shadow-[0_0_18px_rgba(244,63,94,.5)]" : "btn-gold"}`}>
          {ap.on ? <><Pause size={15} />중지</> : <><Play size={15} />시작</>}
        </motion.button>
      }>
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Slider label="진행 속도" value={ap.speed} min={0.5} max={25} step={0.5} format={(v) => `${Number.isInteger(v) ? v : v.toFixed(1)}×`} onChange={(v) => setAp({ ...ap, speed: v })} />
          <div className="flex items-center gap-1.5">
            {SPEED_PRESETS.map((s) => (
              <button key={s} type="button" onClick={() => { audio.play("click"); setAp({ ...ap, speed: s }); }}
                className={`flex-1 rounded-md border py-0.5 font-mono text-[11px] font-bold transition ${ap.speed === s ? "border-gold-400 bg-gold-500/20 text-gold-200" : "border-white/10 bg-black/25 text-stone-400 hover:text-ivory"}`}>
                {s}×
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-stone-300">베팅 방식</span>
          <Select<BetPolicy> value={ap.betMode} onChange={(v) => setAp({ ...ap, betMode: v })}
            options={[{ value: "flat", label: BET_POLICY_KO.flat }, { value: "ml_kelly", label: BET_POLICY_KO.ml_kelly }]} />
        </div>
        <p className="text-[11px] leading-relaxed text-stone-500">
          {ap.betMode === "flat" ? "직전 베팅액(없으면 $10)으로 고정 베팅합니다." : `매 핸드 전 /bet-advice를 호출해 기본 단위 $${baseUnit} × 추천 배수(1×~8×)로 베팅합니다.`}
          {" "}탭을 전환하거나 잔액이 부족하면 자동으로 중지됩니다.
        </p>
        {ap.on && (
          <div className="flex items-center gap-2 rounded-lg bg-ml/10 px-3 py-1.5 text-xs text-cyan-200">
            <span className="h-2 w-2 animate-pulse rounded-full bg-ml" />자동 진행 중 · 이번 세션 {handsPlayed}핸드
          </div>
        )}
        {note && <p className="rounded-lg bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">{note}</p>}
      </div>
    </Panel>
  );
}
