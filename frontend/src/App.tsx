import { motion } from "framer-motion";
import { BarChart3, Cpu, FlaskConical, Spade, Swords, Volume2, VolumeX } from "lucide-react";
import { Component, useState, type ErrorInfo, type ReactNode } from "react";
import { AIArena } from "./components/arena/AIArena";
import { AnalyticsDashboard } from "./components/analytics/AnalyticsDashboard";
import { PipelineLab } from "./components/lab/PipelineLab";
import { CasinoTable } from "./components/table/CasinoTable";
import { ModelsProvider, useModels, type TabId } from "./context/ModelsContext";
import { useSound } from "./hooks/useSound";
import { audio } from "./lib/audio";

const TABS: { id: TabId; label: string; icon: ReactNode }[] = [
  { id: "table", label: "카지노 테이블", icon: <Spade size={16} /> },
  { id: "lab", label: "파이프라인 실습", icon: <FlaskConical size={16} /> },
  { id: "analytics", label: "데이터·지표 시각화", icon: <BarChart3 size={16} /> },
  { id: "arena", label: "AI 아레나", icon: <Swords size={16} /> },
];

function Header({ tab, setTab }: { tab: TabId; setTab: (t: TabId) => void }) {
  const { muted, toggle } = useSound();
  const { models, bundleReady } = useModels();
  const sys = models?.system;
  return (
    <header className="sticky top-0 z-[60] border-b border-gold-500/15 bg-[#060d0a]/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2.5 md:px-6">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-full border-2 border-gold-500 bg-gradient-to-b from-[#7A1E2C] to-[#4A0D18] shadow-[0_0_18px_rgba(212,175,55,.35)]">
            <Spade size={18} className="text-ivory" fill="currentColor" />
          </div>
          <div>
            <div className="font-display text-xl font-black leading-none tracking-wide gold-text">ROYAL 21 · ML</div>
            <div className="text-[11px] tracking-wider text-stone-400">블랙잭 머신러닝 카지노 랩</div>
          </div>
        </div>
        <nav className="order-3 flex w-full gap-1 overflow-x-auto md:order-none md:w-auto" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => { audio.unlock(); audio.play("click"); setTab(t.id); }}
              className={`relative flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold transition-colors ${tab === t.id ? "text-mahogany-900" : "text-stone-300 hover:text-ivory"}`}>
              {tab === t.id && <motion.span layoutId="tab-pill" className="btn-gold absolute inset-0 rounded-xl" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
              <span className="relative flex items-center gap-1.5">{t.icon}{t.label}</span>
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <span className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold lg:flex ${sys?.cuda_available ? "border-win/40 text-win" : "border-stone-600 text-stone-400"}`}
            title={sys ? `Python ${sys.python} · sklearn ${sys.sklearn} · torch ${sys.torch ?? "없음"}` : "백엔드 연결 대기"}>
            <Cpu size={13} />{sys ? (sys.cuda_available ? sys.cuda_device_name ?? "CUDA" : "CPU 전용") : "연결 중…"}
          </span>
          <span className={`hidden rounded-full border px-2.5 py-1 font-mono text-[11px] sm:inline ${bundleReady ? "border-gold-500/40 text-gold-300" : "border-stone-700 text-stone-500"}`}>
            {models?.bundle_version ?? "번들 없음"}
          </span>
          <button onClick={toggle} aria-label={muted ? "소리 켜기" : "소리 끄기"} title={muted ? "소리 켜기" : "소리 끄기"}
            className="grid h-9 w-9 place-items-center rounded-full border border-gold-500/30 text-gold-300 hover:border-gold-400 hover:bg-gold-500/10">
            {muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
          </button>
        </div>
      </div>
    </header>
  );
}

/** Contains a render error to one tab panel so the rest of the app (and game state) stays mounted. */
class PanelBoundary extends Component<{ name: string; children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error(`[${this.props.name}] 패널 오류`, error, info.componentStack); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="panel mx-auto mt-10 max-w-lg px-6 py-10 text-center">
        <p className="font-bold text-rose-300">{this.props.name} 화면을 표시하는 중 오류가 발생했습니다.</p>
        <p className="mt-2 text-xs text-stone-400">다른 탭은 정상적으로 사용할 수 있습니다. ({this.state.error.message})</p>
        <button className="btn-gold mt-4 rounded-xl px-4 py-2 text-sm font-bold" onClick={() => this.setState({ error: null })}>다시 시도</button>
      </div>
    );
  }
}

export default function App() {
  const [tab, setTab] = useState<TabId>("table");
  return (
    <ModelsProvider activeTab={tab} goTab={setTab}>
      <div className="min-h-screen" onPointerDown={() => audio.unlock()}>
        <Header tab={tab} setTab={setTab} />
        <main className="mx-auto max-w-[1600px] px-4 py-5 md:px-6">
          {/* Tabs stay mounted (CSS hidden) so game & autopilot state survive tab switches. */}
          <div hidden={tab !== "table"}><PanelBoundary name="카지노 테이블"><CasinoTable /></PanelBoundary></div>
          <div hidden={tab !== "lab"}><PanelBoundary name="파이프라인 실습"><PipelineLab /></PanelBoundary></div>
          <div hidden={tab !== "analytics"}><PanelBoundary name="데이터·지표 시각화"><AnalyticsDashboard /></PanelBoundary></div>
          <div hidden={tab !== "arena"}><PanelBoundary name="AI 아레나"><AIArena /></PanelBoundary></div>
        </main>
        <footer className="pb-6 text-center text-[11px] text-stone-600">교육용 시뮬레이션입니다 · 실제 금전 거래가 없습니다</footer>
      </div>
    </ModelsProvider>
  );
}
