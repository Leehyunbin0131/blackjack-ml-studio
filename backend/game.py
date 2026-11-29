"""Server-authoritative game sessions: engine + stats + history + coaching advice."""
from __future__ import annotations

import random
import threading
import time
import uuid
from collections import deque

from .betting import BetPolicy, bet_advice
from .blackjack import ACTIONS, MAX_BET_CAP, MIN_BET, Round, RuleError, Shoe, count_events, hand_value, is_natural
from .models import ML_IDS, NAME_KO

START_BANKROLL = 1000.0
WIN = ("blackjack", "win", "dealer_bust")
LOSS = ("lose", "bust", "dealer_blackjack")


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, details=None):
        super().__init__(message)
        self.status, self.code, self.message, self.details = status, code, message, details


def _card(c, hidden=False) -> dict:
    return {"id": c.cid, "hidden": True} if hidden else {"id": c.cid, "hidden": False, "rank": c.rank, "suit": c.suit}


def _hand(cards, hole_hidden=False) -> dict:
    visible = cards[:1] if hole_hidden else cards
    total, soft = hand_value(visible) if visible else (0, False)
    return {"cards": [_card(c, hole_hidden and i == 1) for i, c in enumerate(cards)], "total": total, "soft": soft,
            "blackjack": not hole_hidden and is_natural(cards), "busted": total > 21}


class Session:
    def __init__(self, sid: str, shoe: Shoe | None = None):
        self.id, self.lock = sid, threading.Lock()
        self.shoe = shoe or Shoe()
        self.bankroll, self.bet, self.last_bet, self.round_no, self.seq = START_BANKROLL, 0, 0, 0, 0
        self.revision = 0  # +1 on every state mutation (deal / hit / stand / double / rebuy)
        self.rnd: Round | None = None
        self.decisions: list[dict] = []
        self.history: deque = deque(maxlen=50)
        self.last_active = time.time()
        self.stats = {"hands": 0, "wins": 0, "losses": 0, "pushes": 0, "blackjacks": 0, "busts": 0, "net": 0.0,
                      "peak_bankroll": START_BANKROLL, "win_streak": 0, "best_streak": 0, "rebuys": 0,
                      "human_decisions": 0, "optimal_agreements": 0}

    @property
    def phase(self) -> str:
        return "betting" if self.rnd is None else self.rnd.phase

    def _draw(self):
        c = self.shoe.draw()
        c.cid = f"c{self.seq}"
        self.seq += 1
        return c

    # ---------------------------------------------------------------- actions (call under self.lock)
    def check_revision(self, expected: int) -> None:
        """Optimistic concurrency: a stale or retried request (expected != current) is rejected."""
        if expected != self.revision:
            raise ApiError(409, "INVALID_ACTION", "상태가 이미 변경되었습니다. 최신 상태를 다시 불러옵니다.",
                           {"expected_revision": expected, "revision": self.revision})

    def deal(self, bet) -> list[dict]:
        if self.phase == "player_turn":
            raise ApiError(400, "INVALID_BET", "진행 중인 핸드가 있어 새로 베팅할 수 없습니다")
        if not float(bet).is_integer():
            raise ApiError(400, "INVALID_BET", "베팅 금액은 정수여야 합니다")
        bet = int(bet)
        if bet < MIN_BET or bet > self.max_bet:
            raise ApiError(400, "INVALID_BET", f"베팅은 ${MIN_BET} 이상 ${self.max_bet} 이하여야 합니다",
                           {"min_bet": MIN_BET, "max_bet": self.max_bet})
        events = []
        if self.shoe.cut_card_reached:
            self.shoe.shuffle()
            events.append({"type": "shuffle"})
        self.bankroll -= bet
        self.bet = self.last_bet = bet
        self.round_no += 1
        self.decisions = []
        self.rnd = Round(bet, self._draw, self._draw, allow_double=self.bankroll >= bet).start()
        self.revision += 1
        return events + self._advance(0)

    def act(self, action: str, source: str, optimal) -> list[dict]:
        r = self.rnd
        if self.phase != "player_turn":
            raise ApiError(409, "INVALID_ACTION", "지금은 행동할 수 없습니다 (플레이어 차례 아님)")
        if action == "double":
            if len(r.player) != 2:
                raise ApiError(409, "INVALID_ACTION", "더블 다운은 처음 두 장에서만 가능합니다")
            if self.bankroll < r.bet:
                raise ApiError(400, "INVALID_BET", "잔액이 부족해 더블 다운할 수 없습니다",
                               {"bankroll": self.bankroll, "required": r.bet})
        total, soft, up = r.player_total, r.player_soft, r.dealer_up
        best = ACTIONS[optimal.action(total, soft, up, r.can_double)]
        self.decisions.append({"player_total": total, "soft": soft, "dealer_up": up, "action": action, "optimal": best,
                               "agreed": action == best, "source": source})
        if source == "human":
            self.stats["human_decisions"] += 1
            self.stats["optimal_agreements"] += action == best
        start = len(r.events)
        if action == "double":
            self.bankroll -= r.bet
        try:
            r.act(action)
        except RuleError as e:
            raise ApiError(409, "INVALID_ACTION", str(e)) from e
        self.revision += 1
        return self._advance(start)

    def rebuy(self) -> None:
        if not self.can_rebuy:
            raise ApiError(409, "INVALID_ACTION", "잔액이 $10 미만일 때만 리바이할 수 있습니다")
        self.bankroll = START_BANKROLL
        self.stats["rebuys"] += 1
        self.revision += 1

    def _advance(self, start: int) -> list[dict]:
        """Hi-Lo count newly visible cards, settle if finished, return view events."""
        r = self.rnd
        count_events(self.shoe, r.events, start)
        out = []
        for e in r.events[start:]:
            t = e["type"]
            if t == "deal":
                out.append({"type": "deal", "to": e["to"], "card": _card(e["card"], e.get("hidden", False))})
            elif t in ("reveal", "dealer_draw"):
                out.append({"type": t, "card": _card(e["card"])})
            elif t == "double":
                out.append({"type": "double", "added_bet": e["added_bet"], "total_bet": e["total_bet"]})
            elif t == "settle":
                out.append({"type": "settle", "outcome": e["outcome"], "net": round(e["net"], 2),
                            "payout": round(e["payout"], 2)})
                self._settle()
        return out

    def _settle(self) -> None:
        r, s = self.rnd, self.stats
        self.bankroll = round(self.bankroll + r.payout, 2)
        s["hands"] += 1
        s["net"] = round(s["net"] + r.net, 2)
        s["wins"] += r.outcome in WIN
        s["losses"] += r.outcome in LOSS
        s["pushes"] += r.outcome == "push"
        s["blackjacks"] += r.outcome == "blackjack"
        s["busts"] += r.outcome == "bust"
        if r.outcome in WIN:
            s["win_streak"] += 1
        elif r.outcome in LOSS:
            s["win_streak"] = 0
        s["best_streak"] = max(s["best_streak"], s["win_streak"])
        s["peak_bankroll"] = max(s["peak_bankroll"], self.bankroll)
        self.history.appendleft({
            "round": self.round_no, "bet": r.bet, "doubled": r.doubled,
            "player_cards": [_card(c) for c in r.player], "dealer_cards": [_card(c) for c in r.dealer],
            "player_total": r.player_total, "dealer_total": hand_value(r.dealer)[0], "outcome": r.outcome,
            "net": round(r.net, 2), "bankroll_after": self.bankroll, "decisions": list(self.decisions)})

    # ---------------------------------------------------------------- views
    @property
    def max_bet(self) -> int:
        return max(0, min(int(self.bankroll), MAX_BET_CAP))

    @property
    def can_rebuy(self) -> bool:
        return self.bankroll < MIN_BET and self.phase != "player_turn"

    def allowed_actions(self) -> list[str]:
        if self.phase == "player_turn":
            return ["hit", "stand"] + (["double"] if self.rnd.can_double and self.bankroll >= self.rnd.bet else [])
        return (["deal"] if self.bankroll >= MIN_BET else []) + (["rebuy"] if self.can_rebuy else [])

    def state(self, events=None) -> dict:
        r, s = self.rnd, self.stats
        empty = {"cards": [], "total": 0, "soft": False, "blackjack": False, "busted": False}
        settled = r is not None and r.phase == "settled"
        hd = s["human_decisions"]
        return {
            "session_id": self.id, "revision": self.revision, "phase": self.phase, "round": self.round_no, "bankroll": round(self.bankroll, 2),
            "bet": r.bet if r else 0, "last_bet": self.last_bet, "min_bet": MIN_BET, "max_bet": self.max_bet,
            "doubled": bool(r and r.doubled),
            "player": _hand(r.player) if r else empty, "dealer": _hand(r.dealer, r.hole_hidden) if r else empty,
            "outcome": r.outcome if settled else None, "net": round(r.net, 2) if settled else 0.0,
            "allowed_actions": self.allowed_actions(), "can_rebuy": self.can_rebuy, "shoe": self.shoe.view(),
            "stats": {**s, "agreement_rate": round(s["optimal_agreements"] / hd, 4) if hd else None},
            "history": list(self.history), "events": events or []}

    def advice(self, pol, selected: str) -> dict:
        if self.phase != "player_turn":
            raise ApiError(409, "INVALID_ACTION", "조언은 플레이어 차례에만 제공됩니다")
        if selected not in pol.available():
            raise ApiError(400, "MODEL_UNAVAILABLE", f"모델 '{selected}'을(를) 사용할 수 없습니다")
        r = self.rnd
        total, soft, up, nc, tc = r.player_total, r.player_soft, r.dealer_up, r.num_cards, self.shoe.true_count
        cd = r.can_double and self.bankroll >= r.bet
        lk = pol.optimal.lookup(total, soft, up, cd)
        # reproducible coach: same bundle seed + session + revision -> same sampled random-baseline action
        seed = (getattr(pol.bundle, "params", None) or {}).get("seed")
        rng = random.Random(f"{seed}:{self.id}:{self.revision}")
        rows = []
        for m in pol.available():
            t = time.perf_counter()
            p = pol.proba(m, total, soft, up, nc, tc, cd)
            ms = (time.perf_counter() - t) * 1000
            a = pol.action(m, total, soft, up, nc, tc, cd, rng=rng) if m == "random" else int(p.argmax())  # random samples
            rows.append({"model_id": m, "name_ko": NAME_KO[m], "action": ACTIONS[a], "p_stand": round(float(p[0]), 4),
                         "p_hit": round(float(p[1]), 4), "p_double": round(float(p[2]), 4),
                         "confidence": round(float(p.max()), 4), "latency_ms": round(ms, 3)})
        votes = [x["action"] for x in rows if x["model_id"] in ML_IDS]
        consensus = None
        if votes:
            tally = {a: votes.count(a) for a in ACTIONS}
            best = max(ACTIONS, key=lambda a: tally[a])
            consensus = {**tally, "action": best, "agrees_with_optimal": best == lk["action"]}
        return {"bundle_version": pol.version, "can_double": cd,
                "state": {"player_total": total, "soft": soft, "dealer_up": up, "num_cards": nc, "true_count": tc},
                "optimal": {k: lk[k] if k == "action" or lk[k] is None else round(lk[k], 5)
                            for k in ("action", "ev_stand", "ev_hit", "ev_double", "p_win_stand")},
                "selected": selected, "models": rows, "consensus": consensus,
                "matrix_cell": {"hand_type": "soft" if soft and total >= 12 else "hard", "row_total": total, "col_up": up}}

    def bet_advice(self, pol, policy: BetPolicy, base_bet: int) -> dict:
        if self.phase == "player_turn":
            raise ApiError(409, "INVALID_ACTION", "베팅 조언은 베팅 단계에서만 제공됩니다")
        sh = self.shoe
        # the next deal reshuffles if the cut card came out: advise on the fresh shoe
        tc, dr, pen = (0.0, (sh.TOTAL - 1) / 52, 1 / sh.TOTAL) if sh.cut_card_reached else \
            (sh.true_count, sh.decks_remaining, sh.penetration)
        return bet_advice(pol.betting, policy, base_bet, tc, dr, pen, self.bankroll, pol.version)


class SessionStore:
    MAX_SESSIONS, IDLE_SECONDS = 500, 6 * 3600

    def __init__(self):
        self._lock = threading.Lock()
        self._sessions: dict[str, Session] = {}

    def create(self) -> Session:
        now = time.time()
        with self._lock:
            for sid in [k for k, s in self._sessions.items() if now - s.last_active > self.IDLE_SECONDS]:
                del self._sessions[sid]
            if len(self._sessions) >= self.MAX_SESSIONS:
                del self._sessions[min(self._sessions, key=lambda k: self._sessions[k].last_active)]
            s = Session(uuid.uuid4().hex)
            self._sessions[s.id] = s
            return s

    def get(self, sid: str) -> Session:
        with self._lock:
            s = self._sessions.get(sid)
        if s is None:
            raise ApiError(404, "SESSION_NOT_FOUND", "게임 세션을 찾을 수 없습니다")
        s.last_active = time.time()
        return s
