"""run_pipeline(params, job): every stage from optimal labels to hot-swap deploy."""
from __future__ import annotations

import math
import shutil
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Literal, Optional, Union

import numpy as np
import pandas as pd
from pydantic import BaseModel, ConfigDict, Field, field_validator

from .betting import BetSizer, betting_report, fit_ml_kelly, train_q_bet
from .blackjack import ACTIONS
from .data import COLUMN_INFO, generate
from .features import FEATURE_ORDER, RAW_FEATURES, UP_LABELS, Preprocessor, compare_scalers, pca_report
from .models import (ML_IDS, MODEL_IDS, NAME_KO, classifier_report, make_classifiers, regression_report,
                     stratified_subsample, train_mlp, train_qlearning)
from .policies import TABLE_SHAPE, Policies, grid_frame, proba_df
from .registry import ARTIFACTS, ModelBundle, commit_generation, commit_lock, save_bundle, to_jsonable
from .strategy import OptimalTable

BOUNDS = {
    "seed": {"min": 0, "max": 2_147_483_647, "step": 1}, "n_hands": {"min": 1000, "max": 200_000, "step": 1000},
    "behavior_epsilon": {"min": 0, "max": 1, "step": 0.05}, "missing_rate": {"min": 0, "max": 0.2, "step": 0.01},
    "dealer_rollouts": {"min": 20_000, "max": 2_000_000, "step": 20_000}, "test_size": {"min": 0.1, "max": 0.4, "step": 0.05},
    "scaler": {"options": ["standard", "minmax", "robust"]}, "logreg_C": {"min": 0.01, "max": 100, "step": 0.01},
    "knn_k": {"min": 1, "max": 50, "step": 1}, "svc_C": {"min": 0.1, "max": 100, "step": 0.1},
    "svc_gamma": {"options": ["scale", 0.01, 0.1, 1.0, 10.0]}, "svc_max_samples": {"min": 500, "max": 20_000, "step": 500},
    "rf_n_estimators": {"min": 10, "max": 1000, "step": 10}, "rf_max_depth": {"min": 2, "max": 40, "step": 1},
    "q_episodes": {"min": 10_000, "max": 2_000_000, "step": 10_000}, "q_alpha": {"min": 0.001, "max": 0.5, "step": 0.001},
    "q_epsilon": {"min": 0, "max": 1, "step": 0.01}, "mlp_epochs": {"min": 1, "max": 300, "step": 1},
    "mlp_hidden": {"min": 8, "max": 512, "step": 8}, "mlp_lr": {"min": 1e-5, "max": 0.1, "step": 1e-5},
    "mlp_batch": {"min": 32, "max": 8192, "step": 32}, "device": {"options": ["auto", "cuda", "cpu"]},
}


def _f(name, default):
    b = BOUNDS[name]
    return Field(default, ge=b["min"], le=b["max"])


class PipelineParams(BaseModel):
    model_config = ConfigDict(extra="forbid")
    seed: int = _f("seed", 42)
    n_hands: int = _f("n_hands", 30_000)
    behavior_epsilon: float = _f("behavior_epsilon", 0.3)
    missing_rate: float = _f("missing_rate", 0.02)
    dealer_rollouts: int = _f("dealer_rollouts", 200_000)
    test_size: float = _f("test_size", 0.2)
    scaler: Literal["standard", "minmax", "robust"] = "standard"
    logreg_C: float = _f("logreg_C", 1.0)
    knn_k: int = _f("knn_k", 15)
    svc_C: float = _f("svc_C", 1.0)
    svc_gamma: Union[Literal["scale", "auto"], float] = "scale"
    svc_max_samples: int = _f("svc_max_samples", 5000)
    rf_n_estimators: int = _f("rf_n_estimators", 200)
    rf_max_depth: Optional[int] = _f("rf_max_depth", 12)
    q_episodes: int = _f("q_episodes", 200_000)
    q_alpha: float = _f("q_alpha", 0.05)
    q_epsilon: float = _f("q_epsilon", 0.1)
    mlp_epochs: int = _f("mlp_epochs", 30)
    mlp_hidden: int = _f("mlp_hidden", 64)
    mlp_lr: float = _f("mlp_lr", 0.001)
    mlp_batch: int = _f("mlp_batch", 512)
    device: Literal["auto", "cuda", "cpu"] = "auto"

    @field_validator("svc_gamma")
    @classmethod
    def _gamma(cls, v):
        if isinstance(v, str):
            return v
        if not math.isfinite(v) or v <= 0:
            raise ValueError("svc_gamma must be 'scale', 'auto' or a finite number > 0")
        return v


def _pred_timed(fn, n):
    t = time.perf_counter()
    P = fn()
    return P, (time.perf_counter() - t) * 1000 / max(n, 1) * 1000


def shoe_split(shoe_ids, frac: float, seed: int) -> set:
    """Held-out shoe ids: round(frac * n_shoes) whole shoes (at least one, never all)."""
    shoes = np.unique(np.asarray(shoe_ids))
    k = min(max(1, int(round(len(shoes) * frac))), len(shoes) - 1)
    return set(np.random.default_rng(seed).permutation(shoes)[:k].tolist())


def run_pipeline(p: PipelineParams, job, directory: Path = ARTIFACTS, publish=None):
    """Returns (bundle, summary). `publish(bundle)` hot-swaps into a live registry.

    Every file is written to a private `.staging-<uuid>/` dir first. At deploy, after `job.begin_commit()`
    (a cancel that wins first publishes nothing) and under `commit_lock`, the staging dir becomes the
    immutable `generations/<version>/` and ONE atomic `current.json` replace makes it live: the dataset,
    report and bundle a reader sees always come from the same run.
    """
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    staging = directory / f".staging-{uuid.uuid4().hex}"
    staging.mkdir()
    try:
        return _run(p, job, directory, staging, publish)
    finally:
        shutil.rmtree(staging, ignore_errors=True)


def _run(p: PipelineParams, job, directory: Path, staging: Path, publish):
    T0 = time.perf_counter()
    log = job.log

    # 1. optimal labels -------------------------------------------------------------
    job.stage("optimal")
    opt = OptimalTable(p.dealer_rollouts, p.seed)
    lk = opt.lookup(11, False, 6)
    log(f"딜러 롤아웃 {p.dealer_rollouts:,}회 완료 · 하드 11 vs 6 → {lk['action']} (EV 더블 {lk['ev_double']:+.3f})")

    # 2. dataset (staged; the live CSV is only replaced at commit) --------------------
    job.stage("generate")
    df, hands = generate(p.n_hands, opt, p.behavior_epsilon, p.missing_rate, p.seed, check=job.check,
                         progress=job.set_progress)
    csv_name = "blackjack_dataset.csv"
    df.to_csv(staging / csv_name, index=False)
    log(f"{p.n_hands:,}핸드 → 결정 {len(df):,}행 생성 · 슈 {hands['shoe_id'].nunique()}개 · CSV 스테이징")

    # 3. split by shoe_id (whole shoes: no card is shared across train/test) + leakage-free preprocessing
    job.stage("preprocess")
    test_shoes = shoe_split(hands["shoe_id"], p.test_size, p.seed)
    is_test = df["shoe_id"].isin(test_shoes).to_numpy()
    train, test = df[~is_test].reset_index(drop=True), df[is_test].reset_index(drop=True)
    hands_test_mask = hands["shoe_id"].isin(test_shoes).to_numpy()
    hands_train, hands_test = hands[~hands_test_mask], hands[hands_test_mask]
    pre = Preprocessor(p.scaler).fit(train)
    Xtr, Xte = pre.transform(train), pre.transform(test)
    ytr, yte = train["label"].to_numpy(), test["label"].to_numpy()
    missing_before = {c: int(v) for c, v in df[RAW_FEATURES].isna().sum().items()}
    Xall = np.vstack([Xtr, Xte])
    missing_after = {c: int(np.isnan(Xall[:, i]).sum()) for i, c in enumerate(FEATURE_ORDER)}
    n_shoes = int(hands["shoe_id"].nunique())
    log(f"슈 단위 분할: 학습 {n_shoes - len(test_shoes)}슈 {len(train):,}행 / 테스트 {len(test_shoes)}슈 {len(test):,}행 · "
        f"true_count 결측 {missing_before['true_count']}개 → 학습 중앙값 {pre.tc_median:+.2f}로 대치 · 인코더: {pre.encoder.backend}")
    counts = df["label"].value_counts()
    gb = []
    for lab in UP_LABELS:
        g = train[train["dealer_up_label"] == lab]
        gb.append({"dealer_up_label": lab, "n": int(len(g)), "dealer_bust_rate": float(g["dealer_busted"].mean()),
                   "hit_rate": float((g["label"] == 1).mean()), "double_rate": float((g["label"] == 2).mean()),
                   "mean_reward": float(g["final_reward"].mean())})
    report = {"dataset": {
        "n_rows": int(len(df)), "n_hands": int(p.n_hands), "csv_path": None,  # set at deploy
        "n_train": int(len(train)), "n_test": int(len(test)), "split": "shoe_id",
        "n_train_shoes": n_shoes - len(test_shoes), "n_test_shoes": len(test_shoes),
        "columns": [{"name": n, "dtype": str(df[n].dtype), "role": r, "description_ko": d} for n, r, d in COLUMN_INFO if n in df],
        "missing_before": missing_before, "missing_after": missing_after,
        "class_balance": {a: int(counts.get(i, 0)) for i, a in enumerate(ACTIONS)},
        "preview": df.head(20).astype(object).where(df.head(20).notna(), None).to_dict("records"),
        "groupby_dealer_up": gb}, "encoding": pre.encoding_report()}

    # 4. scaler comparison -------------------------------------------------------------
    job.stage("scaling")
    comp = compare_scalers(train, test, p.knn_k, p.logreg_C, check=job.check)  # scored on serving-quantized test rows
    report["scaling"] = {"selected": p.scaler, "features": FEATURE_ORDER[:6], "comparison": comp}
    log("스케일러 비교: " + ", ".join(f"{c['scaler']} KNN {c['knn_accuracy']:.3f}/LR {c['logistic_accuracy']:.3f}" for c in comp))

    # 5. PCA -----------------------------------------------------------------------------
    job.stage("pca")
    report["pca"] = pca_report(Xtr, Xte, test, p.seed)
    log(f"PCA 설명 분산(3D): {[round(v, 3) for v in report['pca']['explained_variance_3d']]}")

    # 6. linear regression ----------------------------------------------------------------
    job.stage("regression")
    linreg, report["regression"] = regression_report(Xtr, train["p_win_stand"].to_numpy(), Xte,
                                                     test["p_win_stand"].to_numpy(), p.seed)
    r = report["regression"]
    log(f"선형 회귀(p_win_stand): RMSE {r['rmse']:.4f} · MAE {r['mae']:.4f} · MAPE {r['mape']:.4f} · R² {r['r2_test']:.4f}")

    # 7. sklearn classifiers (metrics are computed later, through the serving path) ---------
    job.stage("classifiers")
    models, fits = {}, {}  # fits[mid] = (train row positions, fit seconds, train_samples)
    clfs = make_classifiers(p)
    for i, (mid, est) in enumerate(clfs.items()):
        job.check()
        idx = stratified_subsample(ytr, p.svc_max_samples, p.seed) if mid == "svc" else np.arange(len(ytr))
        t = time.perf_counter()
        est.fit(Xtr[idx], ytr[idx])
        fit_s = time.perf_counter() - t
        if mid == "rf":
            est.set_params(n_jobs=1)  # single-row inference: thread-pool overhead dominates
        models[mid] = est
        fits[mid] = (idx, fit_s, len(idx))
        job.set_progress((i + 1) / len(clfs))
        log(f"{NAME_KO[mid]}: 학습 {fit_s:.2f}s ({len(idx):,}행)")

    # 8. Q-learning ---------------------------------------------------------------------------
    job.stage("qlearning")
    t = time.perf_counter()
    q, qrep = train_qlearning(p.q_episodes, p.q_alpha, p.q_epsilon, p.seed, check=job.check, progress=job.set_progress)
    fit_s = time.perf_counter() - t
    fits["qlearning"] = (np.arange(len(train)), fit_s, p.q_episodes)
    report["qlearning"] = qrep
    log(f"Q-러닝 {p.q_episodes:,} 에피소드 · 방문 상태 {qrep['states_visited']} · {fit_s:.2f}s")

    # 9. PyTorch MLP: inner shoe-disjoint 90/10 split; its own Preprocessor is fit on inner-train only
    job.stage("mlp")
    val_shoes = shoe_split(train["shoe_id"], 0.1, p.seed + 1)
    in_val = train["shoe_id"].isin(val_shoes).to_numpy()
    mtr, mva = train[~in_val], train[in_val]
    mpre = Preprocessor(p.scaler).fit(mtr)
    mlp, curve, dev = train_mlp(mpre.transform(mtr), mtr["label"].to_numpy(), mpre.transform(mva),
                                mva["label"].to_numpy(), p, check=job.check, progress=job.set_progress, log=log)
    mlp["pre"] = mpre  # served transform == the one the MLP was trained and validated with
    log(f"장치: {dev['device']} · {dev['device_name']}" + (f" (대체 사유: {dev['fallback_reason']})" if dev["fallback_reason"] else ""))
    fits["mlp"] = (np.flatnonzero(~in_val), dev["train_seconds"], len(mtr))
    report["mlp"] = {"device": dev, "curve": curve,
                     "split": {"by": "shoe_id", "n_train_shoes": int(mtr["shoe_id"].nunique()), "n_val_shoes": len(val_shoes),
                               "n_train_rows": int(len(mtr)), "n_val_rows": int(len(mva))}}
    log(f"MLP {p.mlp_epochs} 에폭 · 학습 {dev['train_seconds']:.2f}s · 내부 검증 {len(val_shoes)}슈 {len(mva):,}행 "
        f"(검증 정확도 {curve[-1]['val_accuracy']:.4f}) · 추론: CPU")

    # 10. dynamic bet sizing (Ridge on train shoes; curve + backtest on test shoes) -------------------
    job.stage("betting")
    ridge, blend, se = fit_ml_kelly(hands_train)
    q_hands = min(p.q_episodes // 2, 100_000)
    _, sim = generate(q_hands, opt, behavior_epsilon=0.0, missing_rate=0.0, seed=p.seed + 7,
                      record_decisions=False, check=job.check, progress=job.set_progress)
    qb, qn = train_q_bet(sim["pre_deal_true_count"].to_numpy(), sim["bet_units_reward"].to_numpy(), check=job.check)
    sizer = BetSizer(ridge, blend, qb, qn)
    report["betting"] = betting_report(sizer, hands_test, se, q_hands)
    bt = report["betting"]["backtest"]
    log(f"ML 켈리 Ridge 계수(TC) {ridge['coef'][0]:+.5f} · 사전분포 혼합 가중치 {blend:.2f} · Q-베팅 {q_hands:,}핸드 학습")
    log(f"백테스트(테스트 핸드 {bt['n_test_hands']:,}): 고정 {bt['flat_ev_per_hand']:+.4f} · ML 켈리 {bt['ml_kelly_ev_per_hand']:+.4f} "
        f"(평균 {bt['ml_kelly_avg_mult']:.2f}배) · Q-베팅 {bt['q_bet_ev_per_hand']:+.4f} (평균 {bt['q_bet_avg_mult']:.2f}배) 단위/핸드")

    # 11. evaluate: dense serving tables, then every metric through the exact serving path ----------
    job.stage("evaluate")
    grid = grid_frame()
    Xg = pre.transform(grid)
    tables = {}
    for i, mid in enumerate(ML_IDS):
        job.check()
        tables[mid] = proba_df(mid, grid, pre, models, q, mlp, X=Xg).reshape(TABLE_SHAPE).astype(np.float32)
        job.set_progress((i + 1) / (len(ML_IDS) + 1))
    tmp = ModelBundle("tmp", "", {}, pre, models, q, mlp, opt, sizer, tables, {}, {})
    pol = Policies(None, tmp)
    maps = {mid: pol.strategy_map(mid) for mid in MODEL_IDS}
    reports = []
    for mid in ML_IDS:
        idx, fit_s, n = fits[mid]
        P, ms = _pred_timed(lambda: pol.proba_frame(mid, test), len(test))  # timed on the deployed serving path
        pred = P.argmax(1)  # == Policies.action row by row
        tr = train.iloc[idx]
        train_acc = float(np.mean(pol.proba_frame(mid, tr).argmax(1) == tr["label"].to_numpy()))
        rep = classifier_report(mid, yte, pred, n, train_acc, fit_s, ms)
        rep["agreement_with_optimal"] = maps[mid]["agreement_with_optimal"]
        reports.append(rep)
        log(f"{NAME_KO[mid]}: 테스트 정확도 {rep['accuracy']:.4f} · F1(macro) {rep['f1_macro']:.4f} · 학습 정확도 {train_acc:.4f}")
    report["classifiers"] = reports
    rows = np.arange(len(test))
    # expected accuracy = mean probability on the true label (exact for the uniform random baseline)
    report["baselines"] = [{"model_id": mid, "accuracy": float(pol.proba_frame(mid, test)[rows, yte].mean()),
                            "agreement_with_optimal": maps[mid]["agreement_with_optimal"]}
                           for mid in ("random", "simple17", "optimal")]
    log("최적 대비 일치율: " + ", ".join(f"{m} {maps[m]['agreement_with_optimal']:.3f}" for m in ML_IDS))

    # 12. deploy: commit boundary, then one atomic generation under the artifacts lock ---------------
    job.stage("deploy")
    job.begin_commit()  # cancel accepted before this point -> Cancelled, nothing published
    with commit_lock(directory):
        now = datetime.now()
        version = f"v3-{now:%Y%m%d-%H%M%S}-{now.microsecond // 1000:03d}"  # sortable: publish is monotonic
        report.update(schema_version=2, bundle_version=version, trained_at=now.isoformat(timespec="seconds"),
                      params=p.model_dump(), durations=job.durations())
        report["dataset"]["csv_path"] = f"artifacts/generations/{version}/{csv_name}"
        report = to_jsonable(report)
        bundle = ModelBundle(version, report["trained_at"], p.model_dump(), pre, {**models, "linreg": linreg}, q, mlp,
                             opt, sizer, tables, maps, report, dev)
        save_bundle(bundle, staging)
        gen = commit_generation(staging, directory, version)  # the single atomic pointer commit
        if publish:
            publish(bundle)
    total = time.perf_counter() - T0
    log(f"번들 {version} 커밋 완료 ({gen}) · 총 {total:.1f}s")
    summary = {"bundle_version": version, "generation_dir": str(gen), "total_seconds": round(total, 2), "device": dev,
               "headline": [{"model_id": r["model_id"], "accuracy": r["accuracy"],
                             "agreement_with_optimal": r["agreement_with_optimal"]} for r in reports],
               "baselines": report["baselines"], "regression": {k: report["regression"][k] for k in ("rmse", "mae", "r2_test")},
               "backtest": report["betting"]["backtest"]}
    return bundle, summary
