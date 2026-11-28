"""Blackjack rules: cards, 6-deck shoe, Hi-Lo, and the one-hand state machine.

This is the single rules implementation; the web game, dataset generator and arena
all drive `Round`. Rules: S17, 3:2 natural, dealer peek, double on any two cards,
no split / surrender / insurance.
"""
from __future__ import annotations

import random
import secrets

RANKS = ("A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K")
SUITS = ("S", "H", "D", "C")
RANK_VALUE = {"A": 1, "J": 10, "Q": 10, "K": 10, **{str(v): v for v in range(2, 11)}}
ACTIONS = ("stand", "hit", "double")
STAND, HIT, DOUBLE = 0, 1, 2
MIN_BET, MAX_BET_CAP = 10, 5000


class RuleError(Exception):
    """Illegal action for the current round state."""


class Card:
    __slots__ = ("rank", "suit", "value", "cid")

    def __init__(self, rank: str, suit: str = "S", cid: str = ""):
        self.rank, self.suit, self.value, self.cid = rank, suit, RANK_VALUE[rank], cid

    def __repr__(self) -> str:
        return f"{self.rank}{self.suit}"


def hand_value(cards) -> tuple[int, bool]:
    hard = sum(c.value for c in cards)
    if any(c.value == 1 for c in cards) and hard + 10 <= 21:
        return hard + 10, True
    return hard, False


def is_natural(cards) -> bool:
    return len(cards) == 2 and hand_value(cards)[0] == 21


def up_value(card: Card) -> int:
    """Dealer upcard as 2..11 (ace = 11)."""
    return 11 if card.value == 1 else card.value


def up_label(up: int) -> str:
    return "A" if up == 11 else str(up)


def hilo(card: Card) -> int:
    v = card.value
    return 1 if 2 <= v <= 6 else (-1 if v in (1, 10) else 0)


class Shoe:
    DECKS, TOTAL, CUT_INDEX = 6, 312, 234

    def __init__(self, rng: random.Random | None = None, stacked: list[str] | None = None):
        self.rng = rng or random.Random(secrets.randbits(64))
        if stacked is not None:  # test helper: deterministic order, no burn
            self.cards = [Card(r) for r in stacked]
            self.pos, self.running_count, self.cut_card_reached = 0, 0, False
        else:
            self.shuffle()

    def shuffle(self) -> None:
        self.cards = [Card(r, s) for _ in range(self.DECKS) for s in SUITS for r in RANKS]
        self.rng.shuffle(self.cards)  # Fisher-Yates
        self.pos = 1  # burn one card: not counted, not shown
        self.running_count, self.cut_card_reached = 0, False

    def draw(self) -> Card:
        if self.pos >= len(self.cards):  # safety only; cannot happen at 75% penetration
            self.shuffle()
        c = self.cards[self.pos]
        self.pos += 1
        if self.pos >= self.CUT_INDEX:
            self.cut_card_reached = True
        return c

    def count(self, card: Card) -> None:
        self.running_count += hilo(card)

    @property
    def remaining(self) -> int:
        return len(self.cards) - self.pos

    @property
    def decks_remaining(self) -> float:
        return self.remaining / 52

    @property
    def true_count(self) -> float:
        return round(self.running_count / max(self.remaining / 52, 0.25), 2)

    @property
    def penetration(self) -> float:
        return self.pos / self.TOTAL

    def view(self) -> dict:
        return {"decks": self.DECKS, "total_cards": self.TOTAL, "remaining": self.remaining,
                "dealt": self.pos, "cut_index": self.CUT_INDEX, "penetration": round(self.penetration, 4),
                "cut_card_reached": self.cut_card_reached, "running_count": self.running_count,
                "true_count": self.true_count, "decks_remaining": round(self.decks_remaining, 2)}


def count_events(shoe: Shoe, events: list[dict], start: int) -> int:
    """Hi-Lo count every card that became visible in events[start:]; returns new cursor."""
    for e in events[start:]:
        if e["type"] in ("deal", "reveal", "dealer_draw") and not e.get("hidden"):
            shoe.count(e["card"])
    return len(events)


def card_stream(cards: list[Card], seed: int):
    """Draw function over a fixed card list; deterministic fallback once exhausted (CRN-safe)."""
    it, rng = iter(cards), None

    def draw() -> Card:
        nonlocal rng
        for c in it:
            return c
        rng = rng or random.Random(seed)
        return Card(rng.choice(RANKS), rng.choice(SUITS))
    return draw


PAYOUT = {"blackjack": 2.5, "win": 2.0, "dealer_bust": 2.0, "push": 1.0}


class Round:
    """One hand. `draw_player` / `draw_dealer` return Cards (both are shoe.draw in the web game)."""

    def __init__(self, bet: float, draw_player, draw_dealer, allow_double: bool = True):
        self.base_bet = self.bet = bet
        self.draw_p, self.draw_d = draw_player, draw_dealer
        self.allow_double = allow_double  # caller's bankroll check (bankroll >= bet)
        self.player: list[Card] = []
        self.dealer: list[Card] = []
        self.hole_hidden, self.doubled = True, False
        self.phase, self.outcome = "player_turn", None
        self.payout = self.net = 0.0
        self.events: list[dict] = []

    # --- state ---
    @property
    def player_total(self) -> int:
        return hand_value(self.player)[0]

    @property
    def player_soft(self) -> bool:
        return hand_value(self.player)[1]

    @property
    def dealer_up(self) -> int:
        return up_value(self.dealer[0])

    @property
    def num_cards(self) -> int:
        return len(self.player)

    @property
    def can_double(self) -> bool:
        return self.phase == "player_turn" and len(self.player) == 2 and self.allow_double

    # --- transitions ---
    def start(self, initial: list[Card] | None = None) -> "Round":
        p1, up, p2, hole = initial or (self.draw_p(), self.draw_d(), self.draw_p(), self.draw_d())
        self.player, self.dealer = [p1, p2], [up, hole]
        self.events += [{"type": "deal", "to": "player", "card": p1}, {"type": "deal", "to": "dealer", "card": up},
                        {"type": "deal", "to": "player", "card": p2},
                        {"type": "deal", "to": "dealer", "card": hole, "hidden": True}]
        pn, dn = is_natural(self.player), is_natural(self.dealer)  # dealer peeks on A / ten
        if pn or dn:
            self._reveal()
            self._settle("push" if pn and dn else "blackjack" if pn else "dealer_blackjack")
        return self

    def act(self, action) -> None:
        a = ACTIONS[action] if isinstance(action, int) else action
        if self.phase != "player_turn":
            raise RuleError("플레이어 차례가 아닙니다")
        if a == "hit":
            self._player_card()
            t = self.player_total
            if t > 21:
                self._reveal()
                self._settle("bust")
            elif t == 21:
                self._dealer_play()  # auto-stand
        elif a == "stand":
            self._dealer_play()
        elif a == "double":
            if len(self.player) != 2:
                raise RuleError("더블 다운은 처음 두 장에서만 가능합니다")
            if not self.allow_double:
                raise RuleError("잔액이 부족해 더블 다운할 수 없습니다")
            added, self.bet, self.doubled = self.bet, self.bet * 2, True
            self.events.append({"type": "double", "added_bet": added, "total_bet": self.bet})
            self._player_card()
            if self.player_total > 21:
                self._reveal()
                self._settle("bust")
            else:
                self._dealer_play()
        else:
            raise RuleError(f"알 수 없는 행동: {a}")

    def _player_card(self) -> None:
        c = self.draw_p()
        self.player.append(c)
        self.events.append({"type": "deal", "to": "player", "card": c})

    def _reveal(self) -> None:
        if self.hole_hidden:
            self.hole_hidden = False
            self.events.append({"type": "reveal", "card": self.dealer[1]})

    def _dealer_play(self) -> None:
        self._reveal()
        while hand_value(self.dealer)[0] < 17:  # S17: soft 17 counts as 17 and stands
            c = self.draw_d()
            self.dealer.append(c)
            self.events.append({"type": "dealer_draw", "card": c})
        d, p = hand_value(self.dealer)[0], self.player_total
        self._settle("dealer_bust" if d > 21 else "win" if p > d else "push" if p == d else "lose")

    def _settle(self, outcome: str) -> None:
        self.outcome, self.phase = outcome, "settled"
        self.payout = PAYOUT.get(outcome, 0.0) * self.bet
        self.net = self.payout - self.bet
        self.events.append({"type": "settle", "outcome": outcome, "net": self.net, "payout": self.payout})


def play_hand(policy, draw_player, draw_dealer, initial=None, bet: float = 1.0, allow_double: bool = True) -> Round:
    """Simulate a full hand; `policy(round) -> action` must return a legal action."""
    r = Round(bet, draw_player, draw_dealer, allow_double).start(initial)
    while r.phase == "player_turn":
        r.act(policy(r))
    return r
