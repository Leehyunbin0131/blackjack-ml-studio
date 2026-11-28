"""Head-to-head arena: every model plays identical cards (common random numbers) on one shared shoe.

Exposure rule: each hand, every model sees the same 4 initial cards and the same player / dealer draw
streams (peeked from the shoe). With max_p / max_d = the most player / dealer stream cards ANY competitor
drew, `initial + p_stream[:max_p] + d_stream[:max_d]` is retired for good and counted once in Hi-Lo; only
the untouched stream tails go back on top of the shoe. So no physical card is ever dealt twice, bet inputs
before a hand equal the visible-card ledger, and results are model-order independent (max is symmetric).
"""
from __future__ import annotations

import random
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from .betting import recommended_bet
from .blackjack import MIN_BET, Shoe, card_stream, hilo, play_hand
from .models import NAME_KO

ModelId = Literal["random", "simple17", "optimal", "logistic", "knn", "svc", "rf", "qlearning", "mlp"]
DEFAULT_MODELS = ["random", "simple17", "logistic", "knn", "svc", "rf", "qlearning", "mlp", "optimal"]
WIN = ("blackjack", "win", "dealer_bust")
LOSS = ("lose", "bust", "dealer_blackjack")


class ArenaParams(BaseModel):
    model_config = ConfigDict(extra="forbid")
    hands: int = Field(2000, ge=100, le=50_000)
    bet: int = Field(10, ge=10, le=500)
    bankroll: float = Field(1000, ge=10, le=1_000_000)
    seed: int = Field(42, ge=0, le=2_147_483_647)
    models: list[ModelId] = Field(default_factory=lambda: list(DEFAULT_MODELS), min_length=1)
    bet_policy: Literal["flat", "ml_kelly", "q_bet"] = "flat"
    apply_dynamic_to_optimal: bool = False


def run_arena(p: ArenaParams, pol, job) -> dict:
    """`pol` is a Policies snapshot taken at start, so a hot-swap mid-run does not affect the race."""
    shoe = Shoe(random.Random(p.seed))
    models = list(dict.fromkeys(p.models))
    st = {m: {"bankroll": float(p.bankroll), "peak": float(p.bankroll), "dd": 0.0, "played": 0, "w": 0, "pu": 0, "l": 0,
              "bj": 0, "busts": 0, "doubles": 0, "wagered": 0.0, "broke": None,
              "dynamic": p.bet_policy != "flat" and (m != "optimal" or p.apply_dynamic_to_optimal)} for m in models}
    step = -(-p.hands // 298)  # <= 300 series points incl. start and final
    tick = max(1, p.hands // 100)
    series = {"hand": [0], "bankrolls": {m: [float(p.bankroll)] for m in models}}
    rngs = {m: random.Random(f"{p.seed}:{m}") for m in models}  # random baseline: per-model seeded draws

    def result(played: int) -> dict:
        rows = []
        for m in models:
            s, n = st[m], max(st[m]["played"], 1)
            net = s["bankroll"] - p.bankroll
            rows.append({"model_id": m, "name_ko": NAME_KO[m], "hands_played": s["played"],
                         "final_bankroll": round(s["bankroll"], 2),
                         "net": round(net, 2), "roi": round(net / p.bankroll, 4), "win_rate": round(s["w"] / n, 4),
                         "push_rate": round(s["pu"] / n, 4), "loss_rate": round(s["l"] / n, 4), "blackjacks": s["bj"],
                         "busts": s["busts"], "max_drawdown": round(s["dd"], 2), "broke_at_hand": s["broke"],
                         "agreement_with_optimal": pol.strategy_map(m)["agreement_with_optimal"],
                         "avg_bet": round(s["wagered"] / n, 2), "total_wagered": round(s["wagered"], 2),
                         "roi_on_wagered": round(net / s["wagered"], 4) if s["wagered"] else 0.0,
                         "doubles": s["doubles"], "bet_mode": "dynamic" if s["dynamic"] else "flat"})
        rows.sort(key=lambda r: -r["final_bankroll"])
        return {"hands_played": played, "hands_total": p.hands, "bet": p.bet, "starting_bankroll": p.bankroll,
                "bundle_version": pol.version, "bet_policy": p.bet_policy,
                "series": {"hand": list(series["hand"]), "bankrolls": {m: list(v) for m, v in series["bankrolls"].items()}},
                "standings": rows}

    job.stage("arena")
    for h in range(1, p.hands + 1):
        if shoe.cut_card_reached:
            shoe.shuffle()
        rc0, rem0 = shoe.running_count, shoe.remaining
        tc0, dr0, pen0 = shoe.true_count, shoe.decks_remaining, shoe.penetration
        # 4 initial + 20 player + 18 dealer = 42 cards (guaranteed <= 78 cards left past 75% cut in 6-deck shoe;
        # a player cannot draw >20 cards nor a dealer >16 without busting/standing, so off-shoe fallback never runs)
        P_CAP, D_CAP = 20, 18
        cards = shoe.cards[shoe.pos:shoe.pos + 4 + P_CAP + D_CAP]
        streams = lambda: (card_stream(cards[4:4 + P_CAP], p.seed * 7919 + 2 * h),
                           card_stream(cards[4 + P_CAP:4 + P_CAP + D_CAP], p.seed * 7919 + 2 * h + 1))
        max_p = max_d = 0
        mult = pol.betting.multiplier(p.bet_policy, tc0, dr0, pen0)
        for m in models:
            s = st[m]
            if s["broke"] is not None:
                continue
            # dynamic bettors: the clamped wager decides affordability; flat bettors need the full base bet
            bet = recommended_bet(p.bet, mult, s["bankroll"]) if s["dynamic"] else p.bet
            if bet < MIN_BET or s["bankroll"] < bet:
                s["broke"] = h
                continue

            def policy(r, m=m):
                dealt = len(r.player) + len(r.dealer)  # this hand's dealt cards (hole included, as Shoe.remaining)
                tc = (rc0 + sum(hilo(c) for c in r.player) + hilo(r.dealer[0])) / max((rem0 - dealt) / 52, 0.25)
                return pol.action(m, r.player_total, r.player_soft, r.dealer_up, r.num_cards, tc, r.can_double,
                                  rng=rngs[m])

            r = play_hand(policy, *streams(), initial=cards[:4], bet=bet, allow_double=s["bankroll"] - bet >= bet)
            max_p, max_d = max(max_p, len(r.player) - 2), max(max_d, len(r.dealer) - 2)
            s["bankroll"] += r.net
            s["played"] += 1
            s["wagered"] += r.bet
            s["doubles"] += r.doubled
            s["w"] += r.outcome in WIN
            s["pu"] += r.outcome == "push"
            s["l"] += r.outcome in LOSS
            s["bj"] += r.outcome == "blackjack"
            s["busts"] += r.outcome == "bust"
            s["peak"] = max(s["peak"], s["bankroll"])
            s["dd"] = max(s["dd"], s["peak"] - s["bankroll"])
        # retire every card any competitor exposed; only the untouched stream tails return, on top of the shoe, in order
        n_p, n_d = min(max_p, P_CAP), min(max_d, D_CAP)
        exposed = cards[:4] + cards[4:4 + n_p] + cards[4 + P_CAP:4 + P_CAP + n_d]
        shoe.cards[shoe.pos:shoe.pos + len(cards)] = exposed + cards[4 + n_p:4 + P_CAP] + cards[4 + P_CAP + n_d:]
        shoe.pos += len(exposed)
        for c in exposed:
            shoe.count(c)
        shoe.cut_card_reached = shoe.pos >= shoe.CUT_INDEX
        if h % step == 0 or h == p.hands:
            series["hand"].append(h)
            for m in models:
                series["bankrolls"][m].append(round(st[m]["bankroll"], 2))
        if h % tick == 0:
            job.check()
            job.set_progress(h / p.hands)
            job.set_partial(result(h))
    out = result(p.hands)
    job.begin_commit()  # cancel accepted before this -> Cancelled; after it a cancel is refused (already_committing)
    best = out["standings"][0]
    job.log(f"아레나 완료: {p.hands:,}핸드 · 1위 {best['name_ko']} (${best['final_bankroll']:,.2f})")
    return out

