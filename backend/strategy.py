"""Optimal 3-action basic strategy: Monte Carlo dealer rollouts + exact Bellman DP (infinite deck)."""
from __future__ import annotations

import numpy as np

from .blackjack import ACTIONS, DOUBLE, HIT, STAND

UPS = list(range(2, 12))                     # dealer upcard 2..11 (11 = ace)
CARD_P = {c: 1 / 13 for c in range(2, 12)}   # card values 2..11 (11 = ace)
CARD_P[10] = 4 / 13
HARD_ROWS = list(range(4, 21))               # 2-card strategy map rows
SOFT_ROWS = list(range(12, 21))
DEALER_OUT = ("17", "18", "19", "20", "21", "bust")


def _total(hard, ace):
    return np.where(ace & (hard + 10 <= 21), hard + 10, hard)


def dealer_distribution(rollouts: int, seed: int = 42) -> np.ndarray:
    """P[u_idx, k] over DEALER_OUT, conditioned on no dealer natural (peek). Dealer stands on soft 17."""
    rng = np.random.default_rng(seed)
    vals = np.array(list(CARD_P), dtype=np.int64)
    probs = np.array(list(CARD_P.values()))
    n = max(1000, rollouts // 10)
    out = np.zeros((10, 6))
    for i, u in enumerate(UPS):
        hard = np.full(n, 1 if u == 11 else u, dtype=np.int64)
        ace = np.full(n, u == 11)
        c = rng.choice(vals, size=n, p=probs)  # hole card
        hard += np.where(c == 11, 1, c)
        ace |= c == 11
        keep = _total(hard, ace) != 21          # reject dealer naturals
        hard, ace = hard[keep], ace[keep]
        total = _total(hard, ace)
        while (active := total < 17).any():
            c = rng.choice(vals, size=int(active.sum()), p=probs)
            hard[active] += np.where(c == 11, 1, c)
            ace[active] |= c == 11
            total = _total(hard, ace)
        for k, t in enumerate(range(17, 22)):
            out[i, k] = np.mean(total == t)
        out[i, 5] = np.mean(total > 21)
    return out


class OptimalTable:
    """ev_* arrays indexed [soft, total, up]; totals 0..21, ups 0..11 (only 2..11 used)."""

    def __init__(self, dealer_rollouts: int = 200_000, seed: int = 42):
        self.dealer_rollouts, self.seed = dealer_rollouts, seed
        self.dealer = dealer_distribution(dealer_rollouts, seed)
        P = np.zeros((12, 6))
        P[2:] = self.dealer
        t = np.arange(22)[:, None]
        d = np.arange(17, 22)[None, :]
        below = (P[None, :, :5] * (d[:, None, :] < t[:, :, None])).sum(-1)    # P(dealer < t)
        above = (P[None, :, :5] * (d[:, None, :] > t[:, :, None])).sum(-1)    # P(dealer > t)
        self.p_win_stand = P[None, :, 5] + below                               # [total, up]
        self.ev_stand_t = self.p_win_stand - above
        self.ev_hit = np.full((2, 22, 12), np.nan)
        self.ev_double = np.full((2, 22, 12), np.nan)
        V = np.full((2, 22, 12), np.nan)  # value of a 3+ card state (stand or hit only)
        es = self.ev_stand_t
        V[:, 21] = es[21]

        def nxt(t, soft, c):
            """(total, soft) after adding card value c (11=ace); total > 21 means bust."""
            v = 1 if c == 11 else c
            if soft:
                return (t + v, True) if t + v <= 21 else (t + v - 10, False)
            return (t + 11, True) if c == 11 and t + 11 <= 21 else (t + v, False)

        def hit_value(t, soft):
            ev = np.zeros(12)
            for c, p in CARD_P.items():
                nt, ns = nxt(t, soft, c)
                ev += p * (-1.0 if nt > 21 else V[int(ns), nt])
            return ev

        order = [(t, False) for t in range(20, 10, -1)] + [(t, True) for t in range(20, 11, -1)] + \
                [(t, False) for t in range(10, 3, -1)]
        for t, soft in order:
            s = int(soft)
            self.ev_hit[s, t] = hit_value(t, soft)
            V[s, t] = np.maximum(es[t], self.ev_hit[s, t])
            dbl = np.zeros(12)
            for c, p in CARD_P.items():
                nt, _ = nxt(t, soft, c)
                dbl += p * (-2.0 if nt > 21 else 2.0 * es[nt])
            self.ev_double[s, t] = dbl
        self.ev_hit[:, 21] = -1.0  # never hit 21 (auto-stand)

    def lookup(self, total: int, soft: bool, up: int, can_double: bool = True) -> dict:
        s = int(soft and total >= 12)
        es, eh = float(self.ev_stand_t[total, up]), float(self.ev_hit[s, total, up])
        ed = float(self.ev_double[s, total, up]) if can_double and total < 21 else None
        evs = [es, eh] + ([ed] if ed is not None else [])
        a = int(np.argmax(evs)) if total < 21 else STAND
        return {"action": ACTIONS[a], "label": a, "ev_stand": es, "ev_hit": eh, "ev_double": ed,
                "p_win_stand": float(self.p_win_stand[total, up])}

    def action(self, total: int, soft: bool, up: int, can_double: bool = True) -> int:
        if total >= 21:
            return STAND
        s = int(soft and total >= 12)
        es, eh = self.ev_stand_t[total, up], self.ev_hit[s, total, up]
        if can_double and self.ev_double[s, total, up] > max(es, eh):
            return DOUBLE
        return HIT if eh > es else STAND

    def proba(self, total, soft, up, can_double=True) -> np.ndarray:
        p = np.zeros(3)
        p[self.action(total, soft, up, can_double)] = 1.0
        return p


def build_strategy_map(model_id: str, proba_fn, optimal: OptimalTable, action_fn=None, expected: bool = False) -> dict:
    """260 two-card cells (num_cards=2, true_count=0, can_double). proba_fn(total, soft, up) -> [ps, ph, pd].

    `action_fn` gives the played action (default argmax). `expected=True` scores agreement as the
    probability mass on the optimal action (exact expectation for a stochastic policy)."""
    out = {"model_id": model_id, "cols": UPS}
    agree = n = 0
    for name, rows, soft in (("hard", HARD_ROWS, False), ("soft", SOFT_ROWS, True)):
        grid = {"rows": rows, "action": [], "p_stand": [], "p_hit": [], "p_double": []}
        evs = []
        for t in rows:
            acts, ps, ph, pd, ev_row = [], [], [], [], []
            for u in UPS:
                p = proba_fn(t, soft, u)
                a = int(np.argmax(p)) if action_fn is None else action_fn(t, soft, u)
                o = optimal.action(t, soft, u, True)
                acts.append(ACTIONS[a])
                ps.append(round(float(p[0]), 4)), ph.append(round(float(p[1]), 4)), pd.append(round(float(p[2]), 4))
                agree += float(p[o]) if expected else a == o
                n += 1
                if model_id == "optimal":
                    lk = optimal.lookup(t, soft, u, True)
                    ev_row.append({k: round(lk[k], 5) for k in ("ev_stand", "ev_hit", "ev_double")})
            for key, val in (("action", acts), ("p_stand", ps), ("p_hit", ph), ("p_double", pd)):
                grid[key].append(val)
            evs.append(ev_row)
        out[name] = grid
        if model_id == "optimal":
            out.setdefault("ev", {})[name] = evs
    out["agreement_with_optimal"] = round(agree / n, 4)
    return out
