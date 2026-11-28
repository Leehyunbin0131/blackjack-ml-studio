"""Models: linear regression, 4 sklearn classifiers, tabular Q-learning, PyTorch MLP, metrics."""
from __future__ import annotations

import os
import platform
import random
import time

import numpy as np
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.metrics import (confusion_matrix, mean_absolute_error, mean_absolute_percentage_error,
                             mean_squared_error, precision_recall_fscore_support, r2_score)
from sklearn.neighbors import KNeighborsClassifier
from sklearn.svm import SVC

from .blackjack import ACTIONS
from .features import FEATURE_ORDER

MODEL_IDS = ["random", "simple17", "optimal", "logistic", "knn", "svc", "rf", "qlearning", "mlp"]
ML_IDS = ["logistic", "knn", "svc", "rf", "qlearning", "mlp"]
NAME_KO = {"random": "무작위", "simple17": "단순 17 규칙", "optimal": "최적 기본 전략", "logistic": "로지스틱 회귀",
           "knn": "K-최근접 이웃(KNN)", "svc": "서포트 벡터 머신(SVC)", "rf": "랜덤 포레스트", "qlearning": "Q-러닝",
           "mlp": "PyTorch MLP"}
KIND = {"random": "baseline", "simple17": "baseline", "optimal": "oracle", "logistic": "sklearn", "knn": "sklearn",
        "svc": "sklearn", "rf": "sklearn", "qlearning": "rl", "mlp": "torch"}
COLOR = {"random": "#94A3B8", "simple17": "#F59E0B", "logistic": "#3B82F6", "knn": "#10B981", "svc": "#A855F7",
         "rf": "#84CC16", "qlearning": "#F43F5E", "mlp": "#06B6D4", "optimal": "#D4AF37"}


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


# ---------------------------------------------------------------- tabular Q-learning (play)
_DECK = (2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 10, 10, 11)


def _tot(hard, ace):
    return (hard + 10, 1) if ace and hard + 10 <= 21 else (hard, 0)


def train_qlearning(episodes: int, alpha: float, epsilon: float, seed: int, check=None, progress=None):
    """Q[total, soft, up, can_double, action] on an infinite deck. gamma = 1, epsilon-greedy."""
    Q = np.zeros((22, 2, 12, 2, 3))
    N = np.zeros((22, 2, 12, 2), dtype=np.int64)
    rng = random.Random(seed)
    rand = rng.random
    draw = lambda: _DECK[int(rand() * 13)]
    curve, chunk = [], max(1, episodes // 50)
    acc_r = acc_n = 0
    for ep in range(episodes):
        if ep % 10_000 == 0 and check:
            check()
        if ep % chunk == 0 and ep:
            curve.append({"episode": ep, "avg_reward": acc_r / max(acc_n, 1), "epsilon": epsilon})
            acc_r = acc_n = 0
            if progress:
                progress(ep / episodes)
        c1, c2, up, hole = draw(), draw(), draw(), draw()
        ph, pa = (c1 if c1 != 11 else 1) + (c2 if c2 != 11 else 1), c1 == 11 or c2 == 11
        dh, da = (up if up != 11 else 1) + (hole if hole != 11 else 1), up == 11 or hole == 11
        if _tot(dh, da)[0] == 21 or _tot(ph, pa)[0] == 21:
            continue  # naturals settle before any decision
        dealer_final = None

        def dealer():
            nonlocal dealer_final
            if dealer_final is None:
                h, a = dh, da
                while _tot(h, a)[0] < 17:
                    c = draw()
                    h, a = h + (1 if c == 11 else c), a or c == 11
                dealer_final = _tot(h, a)[0]
            return dealer_final

        def settle(t):
            d = dealer()
            return 1.0 if d > 21 or t > d else (0.0 if t == d else -1.0)

        cd, ep_r = 1, 0.0
        while True:
            t, s = _tot(ph, pa)
            q = Q[t, s, up, cd]
            n_legal = 3 if cd else 2
            a = rng.randrange(n_legal) if rand() < epsilon else int(np.argmax(q[:n_legal]))
            N[t, s, up, cd] += 1
            if a == 0:
                r = settle(t)
                target, done = r, True
            else:
                c = draw()
                ph, pa = ph + (1 if c == 11 else c), pa or c == 11
                nt, ns = _tot(ph, pa)
                if a == 2:
                    r = -2.0 if nt > 21 else 2.0 * settle(nt)
                    target, done = r, True
                elif nt > 21:
                    r, target, done = -1.0, -1.0, True
                elif nt == 21:
                    r = settle(21)
                    target, done = r, True
                else:
                    r, done = 0.0, False
                    target = float(Q[nt, ns, up, 0, :2].max())
            q[a] += alpha * (target - q[a])
            ep_r += r
            if done:
                break
            cd = 0
        acc_r += ep_r
        acc_n += 1
    if acc_n:
        curve.append({"episode": episodes, "avg_reward": acc_r / acc_n, "epsilon": epsilon})
    return {"Q": Q, "N": N}, {"episodes": episodes, "states_visited": int((N > 0).sum()), "curve": curve}


def q_proba(q: dict, total, soft, up, can_double, temperature: float = 0.05) -> np.ndarray:
    """Vectorised softmax over legal Q-values; unseen states -> stand."""
    total, soft, up, cd = (np.asarray(v, dtype=np.int64).reshape(-1) for v in (total, soft, up, can_double))
    total = np.clip(total, 0, 21)
    Qs = q["Q"][total, soft, up, cd]
    seen = q["N"][total, soft, up, cd] > 0
    logits = Qs / temperature
    logits[cd == 0, 2] = -np.inf
    logits -= logits.max(1, keepdims=True)
    P = np.exp(logits)
    P /= P.sum(1, keepdims=True)
    P[~seen] = [1.0, 0.0, 0.0]
    return P


# ---------------------------------------------------------------- PyTorch MLP
def select_device(requested: str = "auto"):
    import torch
    info = {"requested": requested, "device": "cpu", "device_name": platform.processor() or "CPU",
            "torch_version": torch.__version__, "cuda_version": torch.version.cuda, "fallback_reason": None,
            "train_seconds": 0.0, "infer_device": "cpu"}
    if requested == "cpu":
        return torch.device("cpu"), info
    if torch.cuda.is_available():
        try:
            (torch.randn(64, 64, device="cuda") @ torch.randn(64, 64, device="cuda")).sum().item()  # sm_120 probe
            info.update(device="cuda", device_name=torch.cuda.get_device_name(0))
            return torch.device("cuda"), info
        except Exception as e:  # noqa: BLE001
            info["fallback_reason"] = f"CUDA 초기화 실패: {e}"
            return torch.device("cpu"), info
    if requested == "cuda":
        info["fallback_reason"] = "CUDA를 사용할 수 없어 CPU로 대체했습니다"
    return torch.device("cpu"), info


def _fit_mlp(device, Xtr, ytr, Xva, yva, p, check, progress):
    import torch
    from torch import nn
    torch.manual_seed(p.seed)
    h = p.mlp_hidden
    model = nn.Sequential(nn.Linear(Xtr.shape[1], h), nn.ReLU(), nn.Dropout(0.1),
                          nn.Linear(h, h), nn.ReLU(), nn.Dropout(0.1), nn.Linear(h, 3)).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=p.mlp_lr)
    loss_fn = nn.CrossEntropyLoss()
    Xt, yt = torch.tensor(Xtr, device=device), torch.tensor(ytr, dtype=torch.long, device=device)
    Xv, yv = torch.tensor(Xva, device=device), torch.tensor(yva, dtype=torch.long, device=device)
    g = torch.Generator(device="cpu").manual_seed(p.seed)
    curve = []
    t0 = time.perf_counter()
    for epoch in range(1, p.mlp_epochs + 1):
        if check:
            check()
        model.train()
        perm = torch.randperm(len(Xt), generator=g).to(device)
        tot = 0.0
        for i in range(0, len(Xt), p.mlp_batch):
            b = perm[i:i + p.mlp_batch]
            opt.zero_grad()
            loss = loss_fn(model(Xt[b]), yt[b])
            loss.backward()
            opt.step()
            tot += loss.item() * len(b)
        model.eval()
        with torch.no_grad():
            out = model(Xv)
            vl = loss_fn(out, yv).item()
            va = (out.argmax(1) == yv).float().mean().item()
        curve.append({"epoch": epoch, "train_loss": tot / len(Xt), "val_loss": vl, "val_accuracy": va})
        if progress:
            progress(epoch / p.mlp_epochs)
    if device.type == "cuda":
        torch.cuda.synchronize()
    secs = time.perf_counter() - t0
    model = model.cpu().eval()  # inference always on CPU
    weights = [m.weight.detach().numpy().copy() for m in model if isinstance(m, nn.Linear)]
    biases = [m.bias.detach().numpy().copy() for m in model if isinstance(m, nn.Linear)]
    return {"weights": weights, "biases": biases, "arch": [Xtr.shape[1], h, h, 3]}, curve, secs


def train_mlp(Xtr, ytr, Xva, yva, p, check=None, progress=None, log=None):
    """Train on (Xtr, ytr); (Xva, yva) is a caller-made, hand-disjoint partition used only for the curve."""
    device, info = select_device(p.device)
    args = (Xtr, ytr, Xva, yva, p, check, progress)
    try:
        mlp, curve, secs = _fit_mlp(device, *args)
    except RuntimeError as e:
        if device.type != "cuda":
            raise
        if log:
            log(f"CUDA 학습 오류, CPU로 재시도합니다: {e}", "warn")
        import torch
        device = torch.device("cpu")
        info.update(device="cpu", device_name=platform.processor() or "CPU", fallback_reason=f"CUDA 학습 실패: {e}")
        mlp, curve, secs = _fit_mlp(device, *args)
    info["train_seconds"] = round(secs, 3)
    return mlp, curve, info


def mlp_proba(mlp: dict, X) -> np.ndarray:
    """Numpy forward pass on CPU (dropout inactive at eval)."""
    a = np.asarray(X, dtype=np.float32)
    n = len(mlp["weights"])
    for i, (W, b) in enumerate(zip(mlp["weights"], mlp["biases"])):
        a = a @ W.T + b
        if i < n - 1:
            a = np.maximum(a, 0)
    a = a - a.max(1, keepdims=True)
    e = np.exp(a)
    return e / e.sum(1, keepdims=True)
