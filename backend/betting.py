"""Dynamic bet sizing over a 1/2/4/8 spread: ML Kelly (Ridge edge estimator) and tabular Q-learning."""
from __future__ import annotations

import numpy as np
from sklearn.linear_model import Ridge

from .blackjack import MAX_BET_CAP, MIN_BET

BET_MULTIPLIERS = (1, 2, 4, 8)
TC_BUCKETS = list(range(-4, 6))
PRIOR_SLOPE, PRIOR_SE = 0.005, 0.0025    # standard Hi-Lo edge prior: +0.5% per true count, 0 at TC +1
KAPPA, ER2 = 0.0015, 1.3                 # mean-variance penalty and E[r^2] per unit bet
Q_PRIOR_N = 20000                         # prior pseudo-hands per TC bucket for q_bet
BET_FEATURES = ["pre_deal_true_count", "pre_deal_decks_remaining", "pre_deal_penetration"]


def tc_bucket(tc):
    return np.clip(np.rint(np.asarray(tc, dtype=float)), -4, 5).astype(int)


def prior_edge(tc):
    return PRIOR_SLOPE * (np.asarray(tc, dtype=float) - 1)


def kelly_multiplier(edge):
    """Fractional-Kelly calibration of predicted edge -> 1/2/4/8."""
    e = np.asarray(edge, dtype=float)
    return np.select([e <= 0.002, e <= 0.012, e <= 0.025], [1, 2, 4], 8)


def _utility(m, r):
    """Blueprint §8.2 Q-bet reward: m*r - 0.0015*(m*r)^2 (Markowitz mean-variance; a linear penalty is bang-bang 1x/8x).

    win  (r=+1, m=8): 8 - 0.096 = 7.904 · loss (r=-1, m=8): -8.096 · push (r=0): 0.
    """
    return m * r - KAPPA * (m * r) ** 2


def prior_q() -> np.ndarray:
    """E[_utility(m, r)] under the Hi-Lo prior: m*E[r] - kappa*m^2*E[r^2] (same objective as the updates)."""
    m = np.array(BET_MULTIPLIERS, dtype=float)[None, :]
    e = prior_edge(np.array(TC_BUCKETS))[:, None]
    return m * e - KAPPA * m ** 2 * ER2


class BetSizer:
    def __init__(self, ridge: dict | None = None, blend: float = 0.0, q: np.ndarray | None = None,
                 q_counts: np.ndarray | None = None):
        self.ridge, self.blend = ridge, blend
        self.q = prior_q() if q is None else q
        self.q_counts = np.zeros(len(TC_BUCKETS), int) if q_counts is None else q_counts

    def predicted_edge(self, tc, dr, pen):
        prior = prior_edge(tc)
        if not self.ridge:
            return prior
        c = self.ridge["coef"]
        learned = self.ridge["intercept"] + c[0] * np.asarray(tc) + c[1] * np.asarray(dr) + c[2] * np.asarray(pen)
        return self.blend * learned + (1 - self.blend) * prior

    def ml_kelly(self, tc, dr, pen):
        return kelly_multiplier(self.predicted_edge(tc, dr, pen))

    def q_bet(self, tc):
        return np.array(BET_MULTIPLIERS)[np.argmax(self.q[tc_bucket(tc) + 4], axis=-1)]

    def multiplier(self, policy: str, tc, dr, pen) -> int:
        if policy == "ml_kelly":
            return int(self.ml_kelly(tc, dr, pen))
        if policy == "q_bet":
            return int(self.q_bet(tc))
        return 1


def fit_ml_kelly(train_hands) -> tuple[dict, float, float]:
    """Ridge(alpha=1) edge regression on train hands, shrunk toward the Hi-Lo prior by inverse variance."""
    X = train_hands[BET_FEATURES].to_numpy(float)
    y = train_hands["bet_units_reward"].to_numpy(float)
    r = Ridge(alpha=1.0).fit(X, y)
    resid_sd = float(np.std(y - r.predict(X)))
    se = resid_sd / (np.sqrt(len(y)) * max(float(np.std(X[:, 0])), 1e-6))
    blend = PRIOR_SE ** 2 / (PRIOR_SE ** 2 + se ** 2)
    return {"coef": [float(v) for v in r.coef_], "intercept": float(r.intercept_)}, float(blend), float(se)


def train_q_bet(tcs, rewards, check=None) -> tuple[np.ndarray, np.ndarray]:
    """Tabular Q-learning (one-step episodes, gamma=0) over TC bucket x multiplier.

    The hand outcome does not depend on the bet, so every multiplier is updated from each hand
    (counterfactual full-information update). Step size 1/(n0+n) starting from the Hi-Lo prior.
    """
    Q = prior_q()
    n = np.zeros(len(TC_BUCKETS), int)
    m = np.array(BET_MULTIPLIERS, dtype=float)
    for i, (b, r) in enumerate(zip(tc_bucket(tcs) + 4, rewards)):
        if check and i % 20_000 == 0:
            check()
        n[b] += 1
        Q[b] += (_utility(m, r) - Q[b]) / (Q_PRIOR_N + n[b])
    return Q, n


def recommended_bet(base_bet: float, multiplier: int, bankroll: float) -> int:
    cap = min(int(bankroll), MAX_BET_CAP)
    if cap < MIN_BET:
        return 0
    want = base_bet * multiplier
    if bankroll >= MIN_BET * 4:
        want = min(want, int(bankroll * 0.25))  # never risk more than 25% of the bankroll
    bet = min(cap, max(MIN_BET, int(want)))
    return max(MIN_BET, bet // 5 * 5)


def bet_advice(sizer: BetSizer, policy: str, base_bet: int, tc: float, dr: float, pen: float, bankroll: float,
               bundle_version) -> dict:
    edge = float(sizer.predicted_edge(tc, dr, pen))
    mk, mq = int(sizer.ml_kelly(tc, dr, pen)), int(sizer.q_bet(tc))
    mult = {"ml_kelly": mk, "q_bet": mq}.get(policy, 1)
    bet = recommended_bet(base_bet, mult, bankroll)
    name = {"ml_kelly": "ML 켈리", "q_bet": "Q-러닝", "flat": "고정 베팅"}[policy]
    reason = (f"트루 카운트 {tc:+.1f}, 예측 엣지 {edge * 100:+.2f}% → {name} 정책은 {mult}배 베팅을 권장합니다"
              if policy != "flat" else "고정 베팅: 카운트와 무관하게 기본 베팅을 유지합니다")
    if bet < base_bet * mult:
        reason += f" (잔액·한도 제한으로 ${bet})"
    return {"bundle_version": bundle_version, "policy": policy, "base_bet": base_bet, "shoe_true_count": tc,
            "decks_remaining": round(dr, 2), "penetration": round(pen, 4), "predicted_edge": round(edge, 5),
            "recommended_multiplier": mult, "recommended_bet": bet,
            "ml_kelly": {"multiplier": mk, "bet": recommended_bet(base_bet, mk, bankroll), "predicted_edge": round(edge, 5)},
            "q_bet": {"multiplier": mq, "bet": recommended_bet(base_bet, mq, bankroll)}, "reason_ko": reason}


def betting_report(sizer: BetSizer, hands_test, se: float, q_hands: int) -> dict:
    """Curve and backtest both on held-out test hands only (bucket counts sum to n_test_hands)."""
    curve = []
    dr_mean = float(hands_test["pre_deal_decks_remaining"].mean())
    pen_mean = float(hands_test["pre_deal_penetration"].mean())
    buckets = tc_bucket(hands_test["pre_deal_true_count"])
    r_all = hands_test["bet_units_reward"].to_numpy(float)
    for b in TC_BUCKETS:
        sel = buckets == b
        curve.append({"tc_bucket": b, "n_hands": int(sel.sum()),
                      "mean_ev": float(r_all[sel].mean()) if sel.any() else None,
                      "win_rate": float((r_all[sel] > 0).mean()) if sel.any() else None,
                      "predicted_edge": float(sizer.predicted_edge(b, dr_mean, pen_mean)),
                      "ml_kelly_mult": int(sizer.ml_kelly(b, dr_mean, pen_mean)), "q_bet_mult": int(sizer.q_bet(b))})
    X = [hands_test[c].to_numpy(float) for c in BET_FEATURES]
    r = hands_test["bet_units_reward"].to_numpy(float)
    mk, mq = sizer.ml_kelly(*X).astype(float), sizer.q_bet(X[0]).astype(float)
    bt = {"flat_ev_per_hand": float(r.mean()), "ml_kelly_ev_per_hand": float((mk * r).mean()),
          "q_bet_ev_per_hand": float((mq * r).mean()), "flat_roi": float(r.mean()),
          "ml_kelly_roi": float((mk * r).sum() / mk.sum()), "q_bet_roi": float((mq * r).sum() / mq.sum()),
          "ml_kelly_avg_mult": float(mk.mean()), "q_bet_avg_mult": float(mq.mean()), "n_test_hands": int(len(r))}
    c = sizer.ridge or {"coef": [0.0, 0.0, 0.0], "intercept": 0.0}
    return {"multipliers": list(BET_MULTIPLIERS),
            "ridge_coef": {"true_count": c["coef"][0], "decks_remaining": c["coef"][1], "penetration": c["coef"][2],
                           "intercept": c["intercept"]},
            "blend_weight": sizer.blend, "slope_se": se, "prior_slope": PRIOR_SLOPE, "q_bet_hands": q_hands,
            "q_values": sizer.q.round(5).tolist(), "tc_edge_curve": curve, "backtest": bt}
