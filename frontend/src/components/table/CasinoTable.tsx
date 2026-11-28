import { AnimatePresence, animate, motion } from "framer-motion";
import { BrainCircuit, CircleDollarSign, Loader2, RefreshCw, RotateCcw, Shuffle, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, errMsg, isConflict } from "../../api/client";
import type { Action, Advice, BetAdvice, BetPolicy, GameState, ModelId, Outcome } from "../../api/types";
import { useModels } from "../../context/ModelsContext";
import { useGameSession } from "../../hooks/useGameSession";
import { useHotkeys } from "../../hooks/useHotkeys";
import { audio, type Cue } from "../../lib/audio";
import { money } from "../../lib/format";
import { OUTCOME_META } from "../../lib/modelMeta";
import { Toggle } from "../common/ui";
import { ArcText } from "./ArcText";
import { ActionBar, BetSpot, ChipTray, type SettleTone } from "./BetControls";
import { decompose } from "./Chip";
import { AutopilotControl, type AutopilotSettings } from "./coach/AutopilotControl";
import { CoachHUD } from "./coach/CoachHUD";
import { Hand, type CardTiming } from "./Hand";
import { OutcomeBanner } from "./OutcomeBanner";
import { CardBack } from "./PlayingCard";
import { HistoryLog, SessionStats } from "./SessionPanels";
import { ShoeBox, ShoeGauge } from "./ShoeGauge";
import { StreakBadge } from "./StreakBadge";

const OUTCOME_CUE: Record<Outcome, Cue> = {
  blackjack: "blackjack", win: "win", dealer_bust: "win", push: "push", lose: "lose", bust: "bust", dealer_blackjack: "lose",
};
const EVENT_STEP = 0.28;
const FELT_RADIUS = { borderRadius: "40px 40px 50% 50% / 40px 40px 34% 34%" };

function AnimatedMoney({ value, delay = 0, fast = false }: { value: number; delay?: number; fast?: boolean }) {
  const [shown, setShown] = useState(value);
  const prev = useRef(value);
  useEffect(() => {
    if (fast) { prev.current = value; setShown(value); return; }
    const c = animate(prev.current, value, { duration: 0.8, delay, ease: "easeOut", onUpdate: (v) => setShown(Math.round(v * 2) / 2) });
    prev.current = value;
    return () => c.stop();
  }, [value, delay, fast]);
  return <>{money(shown)}</>;
}

/** Callback ref: observes the element whenever it (re)appears, e.g. after the loading screen swaps to the felt. */
function useWidth<T extends HTMLElement>() {
  const [w, setW] = useState(900);
  const ref = useCallback((el: T | null) => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export function CasinoTable() {
  const { activeTab, noteBundleVersion, models, bundleVersion } = useModels();
  const { state, setState, error: sessionError, reload, newSession, resync } = useGameSession();
  const [chips, setChips] = useState<number[]>([]);
  const [timing, setTiming] = useState<CardTiming>({ deal: {}, flip: {} });
  const [doubleDelay, setDoubleDelay] = useState<number | null>(null);
  const [settleDelay, setSettleDelay] = useState(0);
  const [animating, setAnimating] = useState(false);
  const [inflight, setInflight] = useState(false);
  const [banner, setBanner] = useState(false);
  const [shuffleFlash, setShuffleFlash] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [coachOn, setCoachOn] = useState(true);
  const [selected, setSelected] = useState<ModelId>("optimal");
  const [advice, setAdvice] = useState<{ key: string; data: Advice } | null>(null);
  const [adviceError, setAdviceError] = useState<{ key: string; msg: string } | null>(null);
  const [betAdvice, setBetAdvice] = useState<{ key: string; data: BetAdvice } | null>(null);
  const [betLoading, setBetLoading] = useState(false);
  const [betError, setBetError] = useState<string | null>(null);
  const [policy, setPolicy] = useState<BetPolicy>("ml_kelly");
  const [baseUnit, setBaseUnit] = useState(10);

  const [ap, setAp] = useState<AutopilotSettings>({ on: false, speed: 1.5, betMode: "flat" });
  const [apNote, setApNote] = useState<string | null>(null);
  const [apHands, setApHands] = useState(0);

  const [feltRef, feltW] = useWidth<HTMLDivElement>();
  const shoeRef = useRef<HTMLDivElement>(null);
  const animTimer = useRef<number | undefined>(undefined);
  const busyRef = useRef(false);
  const busy = inflight || animating;
  busyRef.current = busy;
  const apRef = useRef(ap);
  apRef.current = ap;
  // Identifies one autopilot run. Bumped ONLY when autopilot turns on/off (incl. leaving the table) — never by the
  // timer effect's cleanup, which fires as soon as a request sets `inflight`, i.e. before that request can fail.
  const apRunRef = useRef(0);
  const stateRef = useRef(state);
  stateRef.current = state;

  const sid = state?.session_id ?? "";
  const pending = chips.reduce((a, b) => a + b, 0);
  const cardW = Math.round(Math.max(60, Math.min(98, feltW / 9.6)));
  const handKey = state ? `${state.round}-${state.player.cards.length}` : "";
  // Cached advice is only valid for the exact session/hand/bundle (and bet settings) it was fetched for.
  const adviceKey = state ? `${state.session_id}:${handKey}:${bundleVersion ?? ""}` : "";
  const betKey = state ? `${state.session_id}:${state.round}:${state.shoe.dealt}:${policy}:${baseUnit}:${state.bankroll}:${bundleVersion ?? ""}` : "";

  // If the selected model disappears (e.g. new bundle without it), fall back to optimal.
  useEffect(() => {
    if (models && !models.models.find((m) => m.id === selected)?.available) setSelected("optimal");
  }, [models, selected]);

  /** Schedule card flights, flips, chip moves and sounds for the events of ONE response. */
  const apply = useCallback((s: GameState, prevStreak: number) => {
    const speed = apRef.current.on ? apRef.current.speed : 1;
    const turbo = apRef.current.on && speed >= 8;
    const step = EVENT_STEP / speed;
    const deal: Record<string, number> = {};
    const flip: Record<string, number> = {};
    let dbl: number | null = null;
    let offset = 0;
    s.events.forEach((ev, i) => {
      const d = i * step + offset;
      switch (ev.type) {
        case "shuffle":
          if (!turbo) audio.play("shuffle", d);
          setShuffleFlash(true);
          window.setTimeout(() => setShuffleFlash(false), Math.max(300, 1400 / speed));
          offset += 0.6 / speed;
          break;
        case "deal": case "dealer_draw": deal[ev.card.id] = d; if (!turbo) audio.play("deal", d); break;
        case "reveal": flip[ev.card.id] = d; if (!turbo) audio.play("flip", d); break;
        case "double": dbl = d; if (!turbo) audio.play("chips_stack", d); break;
        case "settle": break;
      }
    });
    const n = s.events.length;
    const tail = ((Object.keys(flip).length ? 0.55 : 0.35) + 0.3) / speed;
    const end = n ? Math.max(0.025, (n - 1) * step + offset + tail) : 0;
    setTiming({ deal, flip });
    setDoubleDelay(dbl);
    setSettleDelay(end);
    setState(s);
    setBanner(false);
    window.clearTimeout(animTimer.current);
    const settled = s.events.find((e) => e.type === "settle");
    if (settled && settled.type === "settle" && !turbo) {
      audio.play(OUTCOME_CUE[settled.outcome], end);
      if (OUTCOME_META[settled.outcome].tone !== "lose" && settled.outcome !== "push") audio.play("chips_stack", end + 0.25);
      if (s.stats.win_streak >= 3 && s.stats.win_streak > prevStreak) audio.play("streak", end + 0.6);
    }
    if (n) {
      setAnimating(true);
      animTimer.current = window.setTimeout(() => { setAnimating(false); if (settled && !turbo) setBanner(true); }, end * 1000);
    } else setAnimating(false);
  }, [setState]);

  useEffect(() => () => window.clearTimeout(animTimer.current), []);

  // Banner auto-hide
  useEffect(() => {
    if (!banner) return;
    const t = window.setTimeout(() => setBanner(false), ap.on ? 1100 / ap.speed : 2600);
    return () => window.clearTimeout(t);
  }, [banner, ap.on, ap.speed]);

  /** true = applied, false = rejected/failed, null = skipped (another request or animation in progress). */
  const run = useCallback(async (fn: (revision: number) => Promise<GameState>): Promise<boolean | null> => {
    const cur = stateRef.current;
    if (busyRef.current || !cur) return null;
    busyRef.current = true;
    setInflight(true);
    try {
      apply(await fn(cur.revision), cur.stats.win_streak);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === "SESSION_NOT_FOUND") {
        try { await newSession(); setToast("세션이 만료되어 새 세션을 시작했습니다."); }
        catch (e2) { setToast(errMsg(e2)); }
      }
      else if (isConflict(e)) {
        // The session moved on elsewhere (another tab / a retried request): adopt the server's state.
        try {
          await resync(cur.session_id);
          setTiming({ deal: {}, flip: {} });
          setToast("다른 탭이나 이전 요청으로 게임 상태가 바뀌어 최신 상태로 동기화했습니다.");
        } catch (e2) { setToast(errMsg(e2)); }
      }
      else setToast(errMsg(e));
      return false;
    } finally {
      setInflight(false);
    }
  }, [apply, newSession, resync]);

  const deal = useCallback(async (bet: number) => {
    audio.unlock();
    audio.play("chips_stack");
    setChips([]);
    setAdvice(null);
    return run((rev) => api.deal(sid, bet, rev));
  }, [run, sid]);

  const act = useCallback((a: Action, source: "human" | "autopilot" = "human") => run((rev) => api.act(sid, a, source, rev)), [run, sid]);

  const canBetPhase = state ? state.phase !== "player_turn" : false;
  const onDeal = () => {
    if (!state || !canBetPhase) return;
    if (pending >= 10) void deal(pending);
    else if (state.last_bet > 0 && state.last_bet <= state.bankroll) void deal(Math.min(state.last_bet, state.max_bet));
  };
  const onRebet = () => { if (state && state.last_bet <= state.bankroll) setChips(decompose(state.last_bet)); };
  const onAllIn = () => { if (state) { audio.play("chips_stack"); setChips(decompose(Math.min(Math.floor(state.bankroll), state.max_bet))); } };
  const onApplyBet = (bet: number) => { if (state) setChips(decompose(Math.min(bet, state.max_bet, Math.floor(state.bankroll)))); };
  const onNewGame = async () => {
    if (inflight) return;
    audio.unlock();
    audio.play("shuffle");
    apRunRef.current++;
    setAp((p) => (p.on ? { ...p, on: false } : p));
    setApNote(null);
    setApHands(0);
    window.clearTimeout(animTimer.current);
    setAnimating(false);
    setBanner(false);
    setShuffleFlash(false);
    setChips([]);
    setAdvice(null);
    setAdviceError(null);
    setBetAdvice(null);
    setBetError(null);
    setTiming({ deal: {}, flip: {} });
    setDoubleDelay(null);
    busyRef.current = true;
    setInflight(true);
    try {
      await newSession();
      setToast("새 게임을 시작했습니다 ($1,000 · 새 슈)");
    } catch (e) {
      setToast(errMsg(e));
    } finally {
      busyRef.current = false;
      setInflight(false);
    }
  };

  useHotkeys({
    KeyH: () => state?.allowed_actions.includes("hit") && void act("hit"),
    KeyS: () => state?.allowed_actions.includes("stand") && void act("stand"),
    KeyD: () => state?.allowed_actions.includes("double") && void act("double"),
    Space: onDeal,
  }, activeTab === "table" && !ap.on);

  // ----- In-hand advice -----
  useEffect(() => {
    if (!state || state.phase !== "player_turn" || animating || !(coachOn || ap.on)) return;
    let cancelled = false;
    const key = adviceKey;
    setAdviceError(null);
    api.advice(state.session_id, selected)
      .then((a) => {
        if (cancelled) return;
        // Answered by another generation than the one committed: withhold it until that generation commits.
        if (a.bundle_version !== bundleVersion) { noteBundleVersion(a.bundle_version); return; }
        setAdvice({ key, data: a });
      })
      .catch((e) => { if (!cancelled) setAdviceError({ key, msg: errMsg(e) }); });
    return () => { cancelled = true; };
  }, [adviceKey, state?.phase, animating, selected, coachOn, ap.on, noteBundleVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // ----- Pre-deal bet advice -----
  useEffect(() => {
    if (!state || state.phase === "player_turn" || animating || !coachOn || ap.on) return;
    let cancelled = false;
    const key = betKey;
    setBetLoading(true);
    api.betAdvice(state.session_id, baseUnit, policy)
      .then((b) => {
        if (cancelled) return;
        if (b.bundle_version !== bundleVersion) { noteBundleVersion(b.bundle_version); return; } // stays stale → Apply disabled
        setBetAdvice({ key, data: b }); setBetError(null);
      })
      .catch((e) => { if (!cancelled) { setBetAdvice(null); setBetError(errMsg(e)); } })
      .finally(() => { if (!cancelled) setBetLoading(false); });
    return () => { cancelled = true; };
  }, [betKey, state?.phase, animating, coachOn, noteBundleVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // ----- Autopilot: leaving the table stops it immediately, whatever is animating or in flight -----
  const stopAp = useCallback((msg: string) => {
    apRunRef.current++;
    setAp((p) => ({ ...p, on: false }));
    setApNote(msg);
  }, []);
  useEffect(() => { apRunRef.current++; }, [ap.on]);
  useEffect(() => {
    if (activeTab === "table" || !apRef.current.on) return;
    stopAp("탭이 전환되어 오토파일럿을 중지했습니다.");
  }, [activeTab, stopAp]);

  // ----- Autopilot loop: advice → act(source:"autopilot") → wait for animation → deal -----
  useEffect(() => {
    if (!ap.on || !state || busy || activeTab !== "table") return;
    let cancelled = false;
    const runId = apRunRef.current;
    const live = () => apRunRef.current === runId; // still the same autopilot run (survives busy/animating re-runs)
    const stop = (msg: string) => { if (live()) stopAp(msg); };
    const wait = Math.max(15, (state.phase === "player_turn" ? 380 : 850) / ap.speed);
    const t = window.setTimeout(async () => {
      if (cancelled) return;
      if (state.phase === "player_turn") {
        if (adviceError?.key === adviceKey) { stop(`AI 추천을 불러오지 못해 오토파일럿을 중지했습니다: ${adviceError.msg}`); return; }
        if (!advice || advice.key !== adviceKey) return; // effect re-runs when fresh advice (or its error) lands
        const a = advice.data;
        const m = a.models.find((x) => x.model_id === selected) ?? a.models.find((x) => x.model_id === "optimal");
        let action: Action = m?.action ?? a.optimal.action;
        if (!state.allowed_actions.includes(action)) action = action === "double" ? "hit" : "stand";
        if ((await act(action, "autopilot")) === false) stop("행동 요청이 거부되어 오토파일럿을 중지했습니다. 상태를 확인한 뒤 다시 시작하세요.");
      } else {
        if (state.bankroll < 10) { stop("잔액이 부족하여 오토파일럿을 중지했습니다. 리바이 후 다시 시작하세요."); return; }
        let bet = state.last_bet || 10;
        if (ap.betMode !== "flat") {
          let b: BetAdvice;
          try { b = await api.betAdvice(state.session_id, baseUnit, ap.betMode); }
          catch (e) { stop(`동적 베팅 조회 실패: ${errMsg(e)}`); return; }
          // Other generation: never bet on it; the loop re-runs once that generation commits (adviceKey changes).
          if (b.bundle_version !== bundleVersion) { noteBundleVersion(b.bundle_version); return; }
          bet = b.recommended_bet;
        }
        bet = Math.min(bet, state.max_bet, Math.floor(state.bankroll));
        if (bet < 10) { stop("잔액이 부족하여 오토파일럿을 중지했습니다."); return; }
        if (cancelled || !live()) return;
        const ok = await deal(bet);
        if (ok) setApHands((h) => h + 1);
        else if (ok === false) stop("딜 요청이 실패하여 오토파일럿을 중지했습니다. 상태를 확인한 뒤 다시 시작하세요.");
      }
    }, wait);
    return () => { cancelled = true; window.clearTimeout(t); };
  }, [ap.on, ap.speed, ap.betMode, state, busy, advice, adviceError, adviceKey, activeTab, selected, baseUnit, act, deal, stopAp, bundleVersion, noteBundleVersion]);

  useEffect(() => { if (ap.on) setApNote(null); }, [ap.on]);
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(null), 4200); return () => window.clearTimeout(t); }, [toast]);

  if (!state) {
    return (
      <div className="panel mx-auto mt-10 flex max-w-md flex-col items-center gap-3 px-6 py-12 text-center">
        {sessionError ? (
          <>
            <p className="text-sm text-rose-300">{sessionError}</p>
            <button className="btn-gold flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold" onClick={() => void reload()}><RefreshCw size={15} />다시 연결</button>
          </>
        ) : <><Loader2 className="animate-spin text-gold-400" /><p className="text-sm text-stone-400">테이블을 준비하는 중…</p></>}
      </div>
    );
  }

  const phase = state.phase;
  const staged = phase !== "player_turn" && chips.length > 0;
  const spotAmount = staged ? pending : phase === "betting" ? 0 : state.bet;
  const tone: SettleTone = phase === "settled" && !staged && state.outcome ? OUTCOME_META[state.outcome].tone : null;
  const handTone = !animating && tone ? tone : null;
  const recommended = coachOn && advice?.key === adviceKey ? (advice.data.models.find((m) => m.model_id === selected)?.action ?? advice.data.optimal.action) : null;
  const currentBetAdvice = coachOn && betAdvice?.data.bundle_version === bundleVersion ? betAdvice.data : null;
  const betStale = betAdvice?.key !== betKey;

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="min-w-0 space-y-4">
        {/* Top strip */}
        <div className="panel flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <div>
            <div className="text-[11px] font-bold tracking-wider text-stone-400">보유 칩</div>
            <div className="font-display text-3xl font-black gold-text tabular-nums"><AnimatedMoney value={state.bankroll} delay={animating ? settleDelay : 0} fast={ap.on && ap.speed >= 8} /></div>
          </div>
          <div className="text-sm text-stone-400">라운드 <b className="font-mono text-ivory">#{state.round}</b></div>
          <div className="text-sm text-stone-400">베팅 한도 <b className="font-mono text-ivory">{money(state.min_bet)}–{money(state.max_bet)}</b></div>
          <StreakBadge streak={state.stats.win_streak} best={state.stats.best_streak} />
          <div className="ml-auto flex items-center gap-3">
            {state.can_rebuy && (
              <button className="btn-gold flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-bold" onClick={() => void run((rev) => api.rebuy(sid, rev))}>
                <CircleDollarSign size={15} />리바이 $1,000
              </button>
            )}
            <button type="button" disabled={inflight} onClick={() => void onNewGame()} title="보유 칩($1,000), 라운드, 슈, 통계를 처음부터 다시 시작합니다"
              className="flex items-center gap-1.5 rounded-xl border border-gold-500/30 bg-black/35 px-3 py-1.5 text-xs font-bold text-stone-200 transition hover:border-gold-400 hover:text-ivory disabled:cursor-not-allowed disabled:opacity-40">
              <RotateCcw size={13} />새 게임
            </button>
            <Toggle checked={coachOn} onChange={setCoachOn} label={<span className="flex items-center gap-1"><BrainCircuit size={15} className="text-ml" />AI 코치</span>} />
          </div>
        </div>

        {/* Table */}
        <div className="rail p-[18px]" style={FELT_RADIUS}>
          <div ref={feltRef} data-felt className="felt flex min-h-[640px] flex-col items-center overflow-hidden px-4 pb-12 pt-5" style={FELT_RADIUS}>
            <div className="absolute right-6 top-5 z-20"><ShoeBox ref={shoeRef} remaining={state.shoe.remaining} /></div>
            <div className="absolute left-6 top-5 z-10 hidden sm:block" title="버린 카드">
              <div className="relative h-[70px] w-[50px] rotate-[8deg] opacity-80">
                {Array.from({ length: Math.min(6, Math.ceil(state.shoe.dealt / 40)) }, (_, i) => (
                  <div key={i} className="absolute inset-0" style={{ transform: `translate(${i}px, ${-i * 1.5}px) rotate(${(i % 3) - 1}deg)` }}><CardBack uid={`dsc${i}`} /></div>
                ))}
              </div>
              <div className="mt-1 text-center font-display text-[9px] font-bold tracking-widest text-gold-400/60">DISCARD</div>
            </div>

            <div className="relative z-10">
              <Hand hand={state.dealer} label="DEALER" isDealer timing={timing} shoeRef={shoeRef} cardW={cardW} showTotal={!animating} />
            </div>
            <div className="relative z-0 -mb-10 -mt-3 w-[min(880px,96%)]"><ArcText /></div>
            <div className="relative z-10">
              <Hand hand={state.player} label="PLAYER" timing={timing} shoeRef={shoeRef} cardW={cardW} showTotal={!animating} tone={handTone} />
            </div>
            <div className="relative z-10 mt-2">
              <BetSpot roundKey={staged ? "staged" : `r${state.round}`} amount={spotAmount} staged={staged} doubled={!staged && state.doubled}
                doubleDelay={doubleDelay} settleTone={staged ? null : tone} payout={state.bet + state.net} settleDelay={settleDelay} />
            </div>

            <AnimatePresence>
              {shuffleFlash && (
                <motion.div key="shuffle" initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                  className="absolute left-1/2 top-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-gold-400/60 bg-black/75 px-4 py-2 text-sm font-bold text-gold-300">
                  <Shuffle size={16} />컷 카드 도달 · 새 슈를 셔플합니다
                </motion.div>
              )}
            </AnimatePresence>
            <OutcomeBanner outcome={state.outcome} net={state.net} show={banner && phase === "settled"} doubled={state.doubled} />
            {state.can_rebuy && !animating && phase !== "player_turn" && (
              <div className="absolute inset-0 z-50 grid place-items-center bg-black/55 backdrop-blur-[2px]">
                <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="panel max-w-sm px-8 py-7 text-center">
                  <CircleDollarSign className="mx-auto mb-2 text-gold-400" size={36} />
                  <h3 className="font-display text-2xl font-bold gold-text">칩이 모두 소진되었습니다</h3>
                  <p className="mt-2 text-sm text-stone-400">최소 베팅($10)에 필요한 잔액이 부족합니다. $1,000를 리바이하여 게임을 계속하세요.</p>
                  <button className="btn-gold mt-5 rounded-xl px-6 py-2.5 font-bold" onClick={() => { audio.play("chips_stack"); void run((rev) => api.rebuy(sid, rev)); }}>리바이 $1,000</button>
                </motion.div>
              </div>
            )}
          </div>
        </div>

        {/* Controls */}
        <div className="flex min-h-[96px] items-center justify-center">
          <AnimatePresence mode="wait">
            {phase === "player_turn" ? (
              <motion.div key="actions" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -14 }}>
                <ActionBar allowed={state.allowed_actions} busy={busy || ap.on} onHit={() => void act("hit")} onStand={() => void act("stand")}
                  onDouble={() => void act("double")} recommended={recommended} canAffordDouble={state.bankroll >= state.bet} />
              </motion.div>
            ) : (
              <motion.div key="bets" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -14 }}>
                <ChipTray pending={pending} bankroll={state.bankroll} maxBet={state.max_bet} lastBet={state.last_bet} disabled={busy || ap.on}
                  onAdd={(v) => setChips((c) => [...c, v])} onClear={() => setChips([])} onRebet={onRebet} onAllIn={onAllIn} onDeal={onDeal}
                  recommendedBet={currentBetAdvice?.recommended_bet ?? null}
                  recommendedMult={currentBetAdvice?.recommended_multiplier ?? null}
                  recommendedStale={betStale}
                  onApplyRecommended={onApplyBet} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <ShoeGauge shoe={state.shoe} />
        <p className="text-center text-[11px] text-stone-500">단축키: <kbd className="text-stone-300">H</kbd> 히트 · <kbd className="text-stone-300">S</kbd> 스탠드 · <kbd className="text-stone-300">D</kbd> 더블 · <kbd className="text-stone-300">Space</kbd> 딜/리벳 (한글 입력 상태에서도 동작)</p>
      </div>

      <aside className="min-w-0 space-y-4">
        <AutopilotControl ap={ap} setAp={setAp} model={selected} baseUnit={baseUnit} note={apNote} handsPlayed={apHands} />
        {coachOn && (
          <CoachHUD phase={phase} advice={advice?.key === adviceKey ? advice.data : null} adviceError={adviceError?.key === adviceKey ? adviceError.msg : null}
            selected={selected} setSelected={setSelected}
            betAdvice={currentBetAdvice} betStale={betStale} betLoading={betLoading} betError={betError} policy={policy} setPolicy={setPolicy}
            baseUnit={baseUnit} setBaseUnit={setBaseUnit} autopilot={ap.on} trueCount={state.shoe.true_count} />
        )}
        <SessionStats state={state} />
        <HistoryLog history={state.history} />
      </aside>

      <AnimatePresence>
        {toast && (
          <motion.div initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
            className="fixed bottom-6 left-1/2 z-[100] flex -translate-x-1/2 items-center gap-3 rounded-xl border border-lose/50 bg-stone-950/95 px-4 py-3 text-sm text-rose-200 shadow-2xl">
            {toast}<button onClick={() => setToast(null)} aria-label="닫기"><X size={15} /></button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
