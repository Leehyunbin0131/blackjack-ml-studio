"""Leakage-free preprocessing: every statistic is fit on the train split only."""
from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.decomposition import PCA
from sklearn.linear_model import LogisticRegression
from sklearn.neighbors import KNeighborsClassifier
from sklearn.preprocessing import LabelEncoder, MinMaxScaler, RobustScaler, StandardScaler

NUMERIC = ["player_total", "dealer_up", "num_cards", "true_count", "bust_risk", "dealer_up_bust_rate"]
BITS = [f"dealer_up_label_{i}" for i in range(4)]
PASSTHRU = ["hand_type_code", "can_double", *BITS]
FEATURE_ORDER = NUMERIC + PASSTHRU   # 12 dims
RAW_FEATURES = ["player_total", "hand_type", "dealer_up_label", "dealer_up", "num_cards", "can_double", "true_count"]
UP_LABELS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "A"]
SCALERS = {"standard": StandardScaler, "minmax": MinMaxScaler, "robust": RobustScaler}

# P(next card value v) for v = 1(ace)..10, infinite deck
_P_VAL = np.array([1, 1, 1, 1, 1, 1, 1, 1, 1, 4]) / 13


def bust_risk(total, soft) -> np.ndarray:
    """P(one more card busts a hard total); 0 for soft hands. Deterministic, no fit."""
    total = np.asarray(total)
    need = 21 - total  # bust if card value > need
    risk = np.array([_P_VAL[max(0, n):].sum() if n < 10 else 0.0 for n in range(-1, 22)])
    out = risk[np.clip(need, -1, 21) + 1]
    return np.where(np.asarray(soft), 0.0, out)


class BuiltinBinaryEncoder:
    """Same output as ce.BinaryEncoder: ordinal (index+1) written as 4 bits; unknown -> zeros."""
    backend = "builtin"

    def fit(self, s: pd.Series):
        return self

    def transform(self, s: pd.Series) -> np.ndarray:
        idx = {lab: i + 1 for i, lab in enumerate(UP_LABELS)}
        ords = s.astype(str).map(idx).fillna(0).astype(int).to_numpy()
        return ((ords[:, None] >> np.arange(3, -1, -1)) & 1).astype(np.float32)


class CEBinaryEncoder:
    backend = "category_encoders"

    def fit(self, s: pd.Series):
        import category_encoders as ce
        self.enc = ce.BinaryEncoder(cols=["dealer_up_label"]).fit(pd.DataFrame({"dealer_up_label": s.astype(str)}))
        return self

    def transform(self, s: pd.Series) -> np.ndarray:
        return self.enc.transform(pd.DataFrame({"dealer_up_label": s.astype(str)})).to_numpy(np.float32)[:, :4]


def make_binary_encoder():
    try:
        import category_encoders  # noqa: F401
        return CEBinaryEncoder()
    except Exception:
        return BuiltinBinaryEncoder()


class Preprocessor:
    """fit(train_df) once; transform(any_df) is pure."""

    def __init__(self, scaler: str = "standard"):
        self.scaler_name = scaler

    def fit(self, train: pd.DataFrame) -> "Preprocessor":
        self.tc_median = float(train["true_count"].median())
        self.le = LabelEncoder().fit(train["hand_type"])
        self.encoder = make_binary_encoder().fit(train["dealer_up_label"])
        self.bust_global = float(train["dealer_busted"].mean())
        self.bust_map = {str(k): float(v) for k, v in train.groupby("dealer_up_label")["dealer_busted"].mean().items()}
        base = self.frame(train)
        self.scaler = SCALERS[self.scaler_name]().fit(base[NUMERIC].to_numpy()) if self.scaler_name in SCALERS else None
        return self

    def frame(self, df: pd.DataFrame) -> pd.DataFrame:
        """Unscaled features in FEATURE_ORDER (imputed + encoded)."""
        out = pd.DataFrame(index=df.index)
        out["player_total"] = df["player_total"].astype(float)
        out["dealer_up"] = df["dealer_up"].astype(float)
        out["num_cards"] = df["num_cards"].astype(float)
        out["true_count"] = df["true_count"].astype(float).fillna(self.tc_median)
        soft = df["hand_type"].to_numpy() == "soft"
        out["bust_risk"] = bust_risk(df["player_total"].to_numpy(int), soft)
        out["dealer_up_bust_rate"] = df["dealer_up_label"].astype(str).map(self.bust_map).fillna(self.bust_global)
        out["hand_type_code"] = self.le.transform(df["hand_type"])
        out["can_double"] = df["can_double"].astype(float)
        out[BITS] = self.encoder.transform(df["dealer_up_label"])
        return out[FEATURE_ORDER]

    def transform(self, df: pd.DataFrame) -> np.ndarray:
        f = self.frame(df)
        X = f.to_numpy(np.float64)
        if self.scaler is not None:
            X[:, :len(NUMERIC)] = self.scaler.transform(X[:, :len(NUMERIC)])
        return X.astype(np.float32)

    def encoding_report(self) -> dict:
        labs = pd.Series(UP_LABELS)
        bits = self.encoder.transform(labs)
        return {"backend": self.encoder.backend,
                "label_encoder": {"column": "hand_type", "classes": [str(c) for c in self.le.classes_],
                                  "codes": list(range(len(self.le.classes_)))},
                "binary_encoder": {"column": "dealer_up_label", "bits": 4,
                                   "mapping": [{"label": lab, "bits": [int(b) for b in row]} for lab, row in zip(UP_LABELS, bits)]}}


def _box(X: np.ndarray, names) -> list[dict]:
    q = np.percentile(X, [0, 25, 50, 75, 100], axis=0)
    return [{"feature": n, "min": float(q[0, i]), "q1": float(q[1, i]), "median": float(q[2, i]),
             "q3": float(q[3, i]), "max": float(q[4, i])} for i, n in enumerate(names)]


def serving_frame(df: pd.DataFrame, tc_fill: float) -> pd.DataFrame:
    """The rows exactly as the deployed dense tables see them (mirrors Policies._index): missing count ->
    `tc_fill`, true_count rounded (np.rint) and clipped to [-6, 6], num_cards clipped to [2, 6],
    player_total to [4, 21], can_double only on two cards."""
    out = df.copy()
    nc = out["num_cards"].to_numpy()
    out["true_count"] = np.clip(np.rint(out["true_count"].astype(float).fillna(tc_fill)), -6, 6)
    out["can_double"] = ((out["can_double"].to_numpy() == 1) & (nc == 2)).astype(int)
    out["num_cards"] = np.clip(nc, 2, 6)
    out["player_total"] = np.clip(out["player_total"].to_numpy(), 4, 21)
    return out


def compare_scalers(train: pd.DataFrame, test: pd.DataFrame, knn_k: int, logreg_C: float, check=None) -> list[dict]:
    """Test accuracy per scaler, scored like the deployed models: fit on raw train rows, predicted on the
    serving-quantized test rows with legal-action masking (selected scaler == deployed accuracy)."""
    from .models import align_proba, mask_proba
    out = []
    for name in ("none", "standard", "minmax", "robust"):
        if check:
            check()
        pre = Preprocessor(name).fit(train)
        served = serving_frame(test, pre.tc_median)
        legal = served["can_double"].to_numpy() == 1
        acc = lambda est, X, y: float(np.mean(mask_proba(align_proba(est, X), legal).argmax(1) == y))
        Xtr, Xte = pre.transform(train), pre.transform(served)
        ytr, yte = train["label"].to_numpy(), test["label"].to_numpy()
        knn = KNeighborsClassifier(knn_k).fit(Xtr, ytr)
        lr = LogisticRegression(C=logreg_C, max_iter=1000).fit(Xtr, ytr)
        out.append({"scaler": name, "knn_accuracy": acc(knn, Xte, yte), "logistic_accuracy": acc(lr, Xte, yte),
                    "stats": _box(Xtr[:, :len(NUMERIC)], NUMERIC)})
    return out


def pca_report(Xtr: np.ndarray, Xte: np.ndarray, test: pd.DataFrame, seed: int, max_points: int = 1500) -> dict:
    p2 = PCA(2, random_state=seed).fit(Xtr)
    p3 = PCA(3, random_state=seed).fit(Xtr)
    Z = p3.transform(Xte)
    idx = np.random.default_rng(seed).permutation(len(Xte))[:max_points]
    return {"explained_variance_2d": [float(v) for v in p2.explained_variance_ratio_],
            "explained_variance_3d": [float(v) for v in p3.explained_variance_ratio_],
            "loadings": [{"feature": f, "pc": [float(p3.components_[k, i]) for k in range(3)]} for i, f in enumerate(FEATURE_ORDER)],
            "points": [{"x": float(Z[i, 0]), "y": float(Z[i, 1]), "z": float(Z[i, 2]), "label": int(test["label"].iat[i]),
                        "player_total": int(test["player_total"].iat[i]), "soft": bool(test["hand_type"].iat[i] == "soft"),
                        "dealer_up": int(test["dealer_up"].iat[i])} for i in idx]}
