"""Linear regression, scikit-learn classifiers, and their evaluation metrics."""
from __future__ import annotations

import os

import numpy as np
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.metrics import (confusion_matrix, mean_absolute_error, mean_absolute_percentage_error,
                             mean_squared_error, precision_recall_fscore_support, r2_score)
from sklearn.neighbors import KNeighborsClassifier
from sklearn.svm import SVC

from .blackjack import ACTIONS
from .features import FEATURE_ORDER

ML_IDS = ["logistic", "knn", "svc", "rf"]
MODEL_IDS = ["random", "simple17", "optimal", *ML_IDS]
NAME_KO = {"random": "무작위", "simple17": "단순 17 규칙", "optimal": "최적 기본 전략", "logistic": "로지스틱 회귀",
           "knn": "K-최근접 이웃(KNN)", "svc": "서포트 벡터 머신(SVC)", "rf": "랜덤 포레스트"}
KIND = {"random": "baseline", "simple17": "baseline", "optimal": "oracle", "logistic": "sklearn", "knn": "sklearn",
        "svc": "sklearn", "rf": "sklearn"}
COLOR = {"random": "#94A3B8", "simple17": "#F59E0B", "logistic": "#3B82F6", "knn": "#10B981", "svc": "#A855F7",
         "rf": "#84CC16", "optimal": "#D4AF37"}


# ---------------------------------------------------------------- probabilities
def align_proba(est, X) -> np.ndarray:
    """predict_proba re-ordered via est.classes_ into canonical [p_stand, p_hit, p_double]."""
    raw = est.predict_proba(X)
    out = np.zeros((len(X), 3))
    for j, c in enumerate(est.classes_):
        out[:, int(c)] = raw[:, j]
    return out


def mask_proba(P: np.ndarray, can_double) -> np.ndarray:
    """Zero p_double where doubling is illegal and renormalise stand/hit (0.5/0.5 if both zero)."""
    P = np.array(P, dtype=float, copy=True)
    nd = ~np.asarray(can_double, dtype=bool).reshape(-1)
    if nd.any():
        sub = P[nd]
        sub[:, 2] = 0.0
        s = sub[:, :2].sum(1)
        zero = s <= 0
        sub[zero, :2] = 0.5
        sub[~zero, :2] /= s[~zero, None]
        P[nd] = sub
    return P


# ---------------------------------------------------------------- metrics
def classifier_report(model_id, y_true, y_pred, train_samples, train_acc, fit_seconds, predict_ms_per_1k) -> dict:
    labels = [0, 1, 2]
    cm = confusion_matrix(y_true, y_pred, labels=labels)
    rows = cm.sum(1, keepdims=True)
    cmn = np.divide(cm, rows, out=np.zeros_like(cm, dtype=float), where=rows > 0)
    prf = lambda avg: precision_recall_fscore_support(y_true, y_pred, labels=labels, average=avg, zero_division=0)
    pm, rm, fm, _ = prf("macro")
    _, rmi, _, _ = prf("micro")
    _, rw, fw, _ = prf("weighted")
    pc, rc, fc, sc = prf(None)
    return {"model_id": model_id, "name_ko": NAME_KO[model_id], "train_samples": int(train_samples),
            "train_accuracy": float(train_acc), "accuracy": float(np.mean(np.asarray(y_true) == np.asarray(y_pred))),
            "precision": float(pm), "recall": float(rm), "f1": float(fm),  # aliases of the macro averages
            "precision_macro": float(pm), "recall_macro": float(rm), "recall_micro": float(rmi),
            "recall_weighted": float(rw), "f1_macro": float(fm), "f1_weighted": float(fw),
            "confusion": cm.tolist(), "confusion_normalized": cmn.round(4).tolist(), "confusion_labels": list(ACTIONS),
            "per_class": {a: {"precision": float(pc[i]), "recall": float(rc[i]), "f1": float(fc[i]), "support": int(sc[i])}
                          for i, a in enumerate(ACTIONS)},
            "fit_seconds": round(float(fit_seconds), 4), "predict_ms_per_1k": round(float(predict_ms_per_1k), 4),
            "agreement_with_optimal": None}


def regression_report(Xtr, ytr, Xte, yte, seed: int) -> tuple[LinearRegression, dict]:
    lr = LinearRegression().fit(Xtr, ytr)
    ptr, pte = lr.predict(Xtr), lr.predict(Xte)
    mse = mean_squared_error(yte, pte)
    idx = np.random.default_rng(seed).permutation(len(yte))[:500]
    return lr, {"target": "p_win_stand", "mse": float(mse), "rmse": float(np.sqrt(mse)),
                "mae": float(mean_absolute_error(yte, pte)), "mape": float(mean_absolute_percentage_error(yte, pte)),
                "r2_train": float(r2_score(ytr, ptr)), "r2_test": float(r2_score(yte, pte)),
                "intercept": float(lr.intercept_),
                "coefficients": [{"feature": f, "coef": float(c)} for f, c in zip(FEATURE_ORDER, lr.coef_)],
                "scatter": [{"actual": float(yte[i]), "predicted": float(pte[i])} for i in idx]}


def make_classifiers(p) -> dict:
    return {"logistic": LogisticRegression(C=p.logreg_C, max_iter=1000),
            "knn": KNeighborsClassifier(p.knn_k),
            "svc": SVC(kernel="rbf", C=p.svc_C, gamma=p.svc_gamma, probability=True, random_state=p.seed),
            "rf": RandomForestClassifier(n_estimators=p.rf_n_estimators, max_depth=p.rf_max_depth,
                                         n_jobs=max(1, (os.cpu_count() or 2) - 2), random_state=p.seed)}


def stratified_subsample(y, n, seed):
    """Proportional per-class sample of exactly n rows (largest-remainder quotas). Never fails for n < len(y)."""
    y = np.asarray(y)
    if n >= len(y):
        return np.arange(len(y))
    classes, counts = np.unique(y, return_counts=True)
    exact = counts * n / len(y)
    quota = np.floor(exact).astype(int)
    quota[np.argsort(quota - exact, kind="stable")[:n - quota.sum()]] += 1
    rng = np.random.default_rng(seed)
    idx = [rng.choice(np.flatnonzero(y == c), q, replace=False) for c, q in zip(classes, quota)]
    return np.sort(np.concatenate(idx))
