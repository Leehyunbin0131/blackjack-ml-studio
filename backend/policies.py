"""Policy wrappers: baselines, oracle and trained models behind one 3-way probability interface."""
from __future__ import annotations

import itertools
import random

import numpy as np
import pandas as pd

from .betting import BetSizer
from .blackjack import up_label
from .models import MODEL_IDS, ML_IDS, align_proba, mask_proba, mlp_proba, q_proba
from .strategy import OptimalTable, build_strategy_map

# Dense per-bundle policy tables replace a per-row LRU cache: one batch predict per model at
# deploy time, then O(1) lookups for advice, strategy maps, the arena and report metrics.
TOTALS, SOFTS, UPS_, NCS, TCS, CDS = range(4, 22), (0, 1), range(2, 12), range(2, 7), range(-6, 7), (0, 1)
TABLE_SHAPE = (len(TOTALS), 2, len(UPS_), len(NCS), len(TCS), 2, 3)


def grid_frame() -> pd.DataFrame:
    g = pd.DataFrame(list(itertools.product(TOTALS, SOFTS, UPS_, NCS, TCS, CDS)),
                     columns=["player_total", "soft", "dealer_up", "num_cards", "true_count", "can_double"])
    g["hand_type"] = np.where(g["soft"] == 1, "soft", "hard")
    g["dealer_up_label"] = g["dealer_up"].map(up_label)
    g["true_count"] = g["true_count"].astype(float)
    return g


def proba_df(model_id: str, df: pd.DataFrame, pre, models: dict, q: dict | None, mlp: dict | None,
             X: np.ndarray | None = None) -> np.ndarray:
    """Masked [p_stand, p_hit, p_double] for every row of a raw-feature frame.

    The MLP always uses the preprocessor fitted on its own inner-train partition (`mlp["pre"]`).
    """
    if model_id == "qlearning":
        P = q_proba(q, df["player_total"], (df["hand_type"] == "soft").astype(int), df["dealer_up"], df["can_double"])
    elif model_id == "mlp":
        P = mlp_proba(mlp, mlp["pre"].transform(df))
    else:
        P = align_proba(models[model_id], pre.transform(df) if X is None else X)
    return mask_proba(P, df["can_double"].to_numpy() == 1)


class Policies:
    """Read-only view over one bundle (or the baseline-only state when none is deployed)."""

    def __init__(self, optimal: OptimalTable, bundle=None):
        self.bundle = bundle
        self.optimal = bundle.optimal if bundle is not None else optimal
        self.betting = bundle.betting if bundle is not None else BetSizer()
        self.version = bundle.version if bundle is not None else None
        self._maps = dict(bundle.maps) if bundle is not None else {}
        # missing count -> the train median of the preprocessor each model was trained with
        pre = getattr(bundle, "preprocessor", None)
        mlp_pre = (getattr(bundle, "mlp", None) or {}).get("pre", pre)
        self._tc_fill = float(getattr(pre, "tc_median", 0.0))
        self._tc_fill_mlp = float(getattr(mlp_pre, "tc_median", self._tc_fill))

    def available(self) -> list[str]:
        tables = self.bundle.tables if self.bundle is not None else {}
        return [m for m in MODEL_IDS if m not in ML_IDS or m in tables]

    def _index(self, model_id, total, soft, up, num_cards, true_count, cd):
        """Dense-table index; works on scalars and arrays alike (the one serving transform;
        features.serving_frame mirrors it for the scaler comparison)."""
        total, up, nc = (np.asarray(v, dtype=np.int64) for v in (total, up, num_cards))
        tc = np.asarray(true_count, dtype=float)
        tc = np.where(np.isnan(tc), self._tc_fill_mlp if model_id == "mlp" else self._tc_fill, tc)
        return (np.clip(total, 4, 21) - 4, (np.asarray(soft, dtype=bool) & (total >= 12)).astype(np.int64), up - 2,
                np.clip(nc, 2, 6) - 2, np.clip(np.rint(tc), -6, 6).astype(np.int64) + 6, np.asarray(cd, dtype=np.int64))

    def proba(self, model_id, total, soft, up, num_cards=2, true_count=0.0, can_double=True) -> np.ndarray:
        cd = bool(can_double and num_cards == 2)
        if model_id == "random":
            p = np.full(3, 1 / 3)
        elif model_id == "simple17":
            p = np.array([0.0, 1.0, 0.0]) if total < 17 else np.array([1.0, 0.0, 0.0])
        elif model_id == "optimal":
            return self.optimal.proba(total, soft, up, cd)
        else:
            tc = np.nan if true_count is None else true_count
            return self.bundle.tables[model_id][self._index(model_id, total, soft, up, num_cards, tc, cd)].astype(float)
        return mask_proba(p[None], [cd])[0]

    def proba_frame(self, model_id, df: pd.DataFrame) -> np.ndarray:
        """Served probabilities for every row of a raw decision frame (same path as `proba`)."""
        cd = (df["can_double"].to_numpy() == 1) & (df["num_cards"].to_numpy() == 2)
        soft = df["hand_type"].to_numpy() == "soft"
        if model_id in ML_IDS:
            idx = self._index(model_id, df["player_total"], soft, df["dealer_up"], df["num_cards"], df["true_count"], cd)
            return self.bundle.tables[model_id][idx].astype(float)
        return np.array([self.proba(model_id, int(t), bool(s), int(u), 2, 0.0, bool(c))
                         for t, s, u, c in zip(df["player_total"], soft, df["dealer_up"], cd)]).reshape(-1, 3)

    def action(self, model_id, total, soft, up, num_cards=2, true_count=0.0, can_double=True,
               rng: random.Random | None = None) -> int:
        if model_id == "random":  # uniform over legal actions, never argmax of a tie; callers seed `rng`
            if rng is None:
                raise ValueError("the random baseline needs a seeded rng")
            return rng.randrange(3 if can_double and num_cards == 2 else 2)
        return int(np.argmax(self.proba(model_id, total, soft, up, num_cards, true_count, can_double)))

    def strategy_map(self, model_id: str) -> dict:
        if model_id not in self._maps:
            rng = random.Random(0)  # displayed sample for the random baseline; agreement is its expectation
            self._maps[model_id] = build_strategy_map(
                model_id, lambda t, s, u: self.proba(model_id, t, s, u, 2, 0.0, True), self.optimal,
                action_fn=lambda t, s, u: self.action(model_id, t, s, u, 2, 0.0, True, rng=rng),
                expected=model_id == "random")
        return self._maps[model_id]
