import copy
import json
import random
import threading
import time
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest
from pydantic import ValidationError
from fastapi.testclient import TestClient

from backend.api import create_app
from backend.arena import ArenaParams, run_arena
from backend.betting import (ER2, KAPPA, Q_PRIOR_N, BetSizer, _utility, betting_report, prior_edge, prior_q,
                             recommended_bet, train_q_bet)
from backend.blackjack import Card, Round, RuleError, Shoe, hand_value
from backend.data import generate
from backend.features import FEATURE_ORDER, NUMERIC, Preprocessor
from backend.game import Session
from backend.jobs import Cancelled, Job, JobManager
from backend.models import ML_IDS, align_proba, mask_proba, select_device, stratified_subsample
from backend.pipeline import PipelineParams, run_pipeline
from backend.policies import Policies
from backend.registry import Registry, to_jsonable
from backend.strategy import OptimalTable

TINY = {"n_hands": 1500, "dealer_rollouts": 20000, "q_episodes": 10000, "mlp_epochs": 2, "rf_n_estimators": 20,
        "svc_max_samples": 500, "mlp_batch": 256}


def cards(*ranks):
    return [Card(r) for r in ranks]


def stacked_round(ranks, bet=10.0, allow_double=True):
    shoe = Shoe(stacked=list(ranks))
    return Round(bet, shoe.draw, shoe.draw, allow_double).start()


@pytest.fixture(scope="module")
def opt():
    return OptimalTable(2_000_000, 42)


# ------------------------------------------------------------------ engine
def test_hand_values():
    assert hand_value(cards("A", "A")) == (12, True)
    assert hand_value(cards("A", "6", "10")) == (17, False)
    assert hand_value(cards("A", "6")) == (17, True)
    assert hand_value(cards("K", "Q", "2")) == (22, False)


def test_natural_vs_three_card_21():
    r = stacked_round(["A", "9", "K", "7"])  # P: A,K  D: 9,7
    assert r.outcome == "blackjack" and r.payout == 25.0
    r = stacked_round(["7", "9", "4", "8", "10"])  # P 7,4 + 10 = 21 (3 cards); D 9,8 = 17
    r.act("hit")
    assert r.player_total == 21 and r.phase == "settled"
    assert r.outcome == "win" and r.payout == 20.0  # 1:1, not 3:2


def test_blackjack_vs_blackjack_push():
    r = stacked_round(["A", "A", "K", "Q"])
    assert r.outcome == "push" and r.payout == 10.0 and r.net == 0


def test_dealer_stands_soft_17():
    r = stacked_round(["10", "A", "8", "6", "5"])  # D: A,6 = soft 17
    r.act("stand")
    assert not any(e["type"] == "dealer_draw" for e in r.events)
    assert r.outcome == "win"


def test_bust_settles_without_dealer_draw():
    r = stacked_round(["10", "10", "6", "5", "9", "9"])  # P 16, D 15
    r.act("hit")
    assert r.outcome == "bust" and r.payout == 0
    assert not any(e["type"] == "dealer_draw" for e in r.events)
    assert any(e["type"] == "reveal" for e in r.events)


def test_cut_card_reshuffle_on_next_deal():
    s = Session("t")
    s.shoe.pos = 230
    ev = s.deal(10)
    assert ev[0]["type"] != "shuffle" and s.shoe.cut_card_reached
    while s.phase == "player_turn":
        s.act("stand", "human", OptimalTable(20000, 1))
    ev = s.deal(10)
    assert ev[0]["type"] == "shuffle"
    assert s.shoe.pos < 20  # fresh shoe


def test_hilo_ignores_hidden_hole_card():
    s = Session("t", Shoe(stacked=["5", "6", "4", "K", "2", "9"]))
    s.deal(10)  # P 5,4  D 6,(K)
    assert s.shoe.running_count == 3  # 5, 6, 4 -> +3 ; hidden K not counted
    s.act("stand", "human", OptimalTable(20000, 1))  # reveal K (-1), dealer draws 2 (+1) -> 18
    assert s.shoe.running_count == 3
    assert s.rnd.outcome == "lose"


def test_round_double_rules():
    r = stacked_round(["5", "6", "6", "10", "10", "10"])  # P 11 vs D 6,10
    r.act("double")
    assert r.doubled and r.bet == 20 and len(r.player) == 3
    assert r.outcome == "dealer_bust" and r.payout == 40
    r = stacked_round(["10", "6", "2", "10", "K"])  # P 12, double -> 22
    r.act("double")
    assert r.outcome == "bust" and r.net == -20
    assert not any(e["type"] == "dealer_draw" for e in r.events)
    r = stacked_round(["2", "9", "3", "7", "4"])
    r.act("hit")
    with pytest.raises(RuleError):
        r.act("double")


# ------------------------------------------------------------------ DP
@pytest.mark.parametrize("total,soft,up,action", [
    (11, False, 6, "double"), (10, False, 6, "double"), (9, False, 4, "double"), (18, True, 4, "double"),
    (18, True, 2, "stand"), (18, True, 10, "hit"), (12, False, 4, "stand"), (12, False, 2, "hit"),
    (17, False, 11, "stand"), (13, False, 2, "stand"), (17, True, 2, "hit")])
def test_dp_cells(opt, total, soft, up, action):
    assert opt.lookup(total, soft, up, True)["action"] == action


def test_dp_no_double_after_hit(opt):
    assert opt.lookup(11, False, 6, can_double=False)["action"] == "hit"
    assert opt.lookup(11, False, 6, can_double=False)["ev_double"] is None


def test_ev_double_matches_enumerated_one_card_then_stand(opt):
    """Independent enumeration from the dealer outcome distribution: exactly one card, then stand, 2x stake."""
    def ev_stand(t, up):
        row = opt.dealer[up - 2]
        pd_ = dict(zip(range(17, 22), row[:5]))
        return row[5] + sum(p for d, p in pd_.items() if d < t) - sum(p for d, p in pd_.items() if d > t)

    probs = {v: (4 / 13 if v == 10 else 1 / 13) for v in range(1, 11)}
    for total, soft, up in [(11, False, 6), (10, False, 10), (9, False, 3), (18, True, 4), (13, True, 5), (16, False, 11)]:
        exp = 0.0
        for v, p in probs.items():
            if soft:
                t = total + v - (10 if total + v > 21 else 0)
            else:
                t = total + (11 if v == 1 and total + 11 <= 21 else v)
            exp += p * (-2.0 if t > 21 else 2.0 * ev_stand(t, up))
        assert opt.lookup(total, soft, up)["ev_double"] == pytest.approx(exp, abs=1e-12)


# ------------------------------------------------------------------ leakage
def test_preprocessor_fit_on_train_only(opt):
    df, _ = generate(1500, opt, 0.3, 0.05, seed=3)
    test_ids = set(range(0, 1500, 5))
    is_test = df["hand_id"].isin(test_ids)
    train, test = df[~is_test], df[is_test]
    pre = Preprocessor("standard").fit(train)
    expect = pre.frame(train)[NUMERIC].mean().to_numpy()
    np.testing.assert_allclose(pre.scaler.mean_, expect)
    assert pre.tc_median == pytest.approx(train["true_count"].median())
    assert pre.bust_map["6"] == pytest.approx(train[train.dealer_up_label == "6"].dealer_busted.mean())
    full = Preprocessor("standard").fit(df)
    assert not np.allclose(full.scaler.mean_, pre.scaler.mean_)
    assert len(FEATURE_ORDER) == 12 and not any(f.startswith("ev_") for f in FEATURE_ORDER)
    assert "label" not in FEATURE_ORDER and "p_win_stand" not in FEATURE_ORDER
    X = pre.transform(test)
    assert X.shape == (len(test), 12) and not np.isnan(X).any()


# ------------------------------------------------------------------ torch device
def test_select_device():
    import torch
    dev, info = select_device("auto")
    if info["fallback_reason"] is None:  # a failed CUDA probe legitimately falls back
        assert dev.type == ("cuda" if torch.cuda.is_available() else "cpu")
    else:
        assert dev.type == "cpu"
    assert info["device"] == dev.type and info["infer_device"] == "cpu"
    dev, info = select_device("cpu")
    assert dev.type == "cpu" and info["fallback_reason"] is None


# ------------------------------------------------------------------ bet sizing
def test_bet_sizing_monotonic(opt):
    _, hands = generate(3000, opt, behavior_epsilon=0.0, missing_rate=0.0, seed=5, record_decisions=False)
    q, n = train_q_bet(hands["pre_deal_true_count"].to_numpy(), hands["bet_units_reward"].to_numpy())
    for sizer in (BetSizer(), BetSizer({"coef": [0.004, 0.0, 0.0], "intercept": -0.004}, 0.3, q, n)):
        assert sizer.ml_kelly(4, 3, 0.5) > sizer.ml_kelly(-3, 3, 0.5)
        assert sizer.q_bet(4) > sizer.q_bet(-3)
        assert sizer.ml_kelly(-3, 3, 0.5) == 1 and sizer.q_bet(-3) == 1
    assert recommended_bet(10, 8, 1000) == 80
    assert recommended_bet(100, 8, 1000) == 250  # 25% bankroll cap
    assert recommended_bet(10, 8, 25) == 25
    assert recommended_bet(10, 1, 5) == 0
    assert recommended_bet(1000, 8, 100_000) == 5000


# ------------------------------------------------------------------ jobs
def test_job_cancel():
    jm = JobManager()

    def target(job):
        job.stage("optimal")
        while True:
            job.check()
            time.sleep(0.01)
    job = jm.start("pipeline", {}, target)
    time.sleep(0.05)
    job.cancel_event.set()
    for _ in range(200):
        if job.state == "cancelled":
            break
        time.sleep(0.01)
    snap = job.snapshot()
    assert snap["state"] == "cancelled" and snap["stages"][0]["state"] == "failed"


# ------------------------------------------------------------------ API (+ tiny pipeline through the job API)
def strict_json(resp):
    def bad(c):
        raise AssertionError(f"non-JSON constant {c}")
    return json.loads(resp.text, parse_constant=bad)


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    art = tmp_path_factory.mktemp("artifacts")
    app = create_app(art, tmp_path_factory.mktemp("nodist"))
    with TestClient(app) as c:
        r = c.get("/api/report")
        assert r.status_code == 404 and strict_json(r)["error"]["code"] == "BUNDLE_NOT_READY"
        r = c.post("/api/pipeline/run", json=TINY)
        assert r.status_code == 202
        jid = r.json()["job_id"]
        assert c.post("/api/pipeline/run", json=TINY).json()["error"]["code"] == "JOB_RUNNING"
        for _ in range(600):
            st = c.get(f"/api/jobs/{jid}").json()
            if st["state"] in ("succeeded", "failed", "cancelled"):
                break
            time.sleep(0.2)
        assert st["state"] == "succeeded", st["error"]
        gen = art / json.loads((art / "current.json").read_text(encoding="utf-8"))["dir"]
        assert all((gen / n).exists() for n in ("bundle.joblib", "report.json", "blackjack_dataset.csv"))
        assert not (art / "bundle.joblib").exists()
        c.app_ = app
        yield c


def test_health_models_defaults(client):
    h = strict_json(client.get("/api/health"))
    assert h["status"] == "ok" and h["bundle_version"].startswith("v3-")
    m = strict_json(client.get("/api/models"))
    assert [x["id"] for x in m["models"]] == ["random", "simple17", "optimal", "logistic", "knn", "svc", "rf",
                                              "qlearning", "mlp"]
    assert all(x["available"] for x in m["models"])
    assert m["device"]["infer_device"] == "cpu"
    d = strict_json(client.get("/api/pipeline/defaults"))
    assert d["defaults"]["n_hands"] == 30000 and d["bounds"]["n_hands"]["max"] == 200000


def test_report_and_maps(client):
    rep = strict_json(client.get("/api/report"))
    assert set(rep["dataset"]["class_balance"]) == {"stand", "hit", "double"}
    clf = {c["model_id"]: c for c in rep["classifiers"]}
    assert set(clf) == {"logistic", "knn", "svc", "rf", "qlearning", "mlp"}
    assert np.array(clf["rf"]["confusion"]).shape == (3, 3)
    assert set(clf["rf"]["per_class"]) == {"stand", "hit", "double"}
    assert rep["betting"]["multipliers"] == [1, 2, 4, 8] and len(rep["betting"]["tc_edge_curve"]) == 10
    assert rep["dataset"]["missing_before"]["true_count"] > 0 and rep["dataset"]["missing_after"]["true_count"] == 0
    maps = strict_json(client.get("/api/strategy/maps?models=optimal,rf"))
    assert maps["optimal"]["agreement_with_optimal"] == 1.0 and "ev" in maps["optimal"]
    assert len(maps["rf"]["hard"]["p_double"]) == 17 and len(maps["rf"]["soft"]["action"][0]) == 10
    assert client.get("/api/strategy/maps?models=nope").json()["error"]["code"] == "MODEL_UNAVAILABLE"
    pol = client.app_.state.registry.get()
    # masking: 3+ card / no-double states never put mass on double
    assert np.all(pol.bundle.tables["mlp"][..., 0, 2] == 0)


def test_game_flow_with_double(client):
    store = client.app_.state.store
    s = strict_json(client.post("/api/game/sessions", json={}))
    sid = s["session_id"]
    assert s["phase"] == "betting" and s["bankroll"] == 1000 and s["allowed_actions"] == ["deal"]
    ba = strict_json(client.get(f"/api/game/sessions/{sid}/bet-advice?base_bet=10&policy=ml_kelly"))
    assert ba["recommended_multiplier"] in (1, 2, 4, 8) and 10 <= ba["recommended_bet"] <= 1000
    ba = strict_json(client.get(f"/api/game/sessions/{sid}/bet-advice?base_bet=5000&policy=q_bet"))
    assert ba["recommended_bet"] <= 1000 and ba["q_bet"]["bet"] <= 1000
    store.get(sid).shoe = Shoe(stacked=["5", "6", "6", "10", "10", "10"])  # P 11 vs D 6 (10)
    st = strict_json(client.post(f"/api/game/sessions/{sid}/deal", json={"bet": 50, "expected_revision": 0}))
    assert st["phase"] == "player_turn" and "double" in st["allowed_actions"]
    assert st["dealer"]["cards"][1] == {"id": st["dealer"]["cards"][1]["id"], "hidden": True}
    assert st["dealer"]["total"] == 6
    adv = strict_json(client.get(f"/api/game/sessions/{sid}/advice?model=svc"))
    assert adv["optimal"]["action"] == "double" and adv["can_double"] and adv["selected"] == "svc"
    assert len(adv["models"]) == 9 and adv["consensus"] is not None
    assert all(abs(m["p_stand"] + m["p_hit"] + m["p_double"] - 1) < 1e-3 for m in adv["models"])
    assert client.get(f"/api/game/sessions/{sid}/bet-advice").status_code == 409
    st = strict_json(client.post(f"/api/game/sessions/{sid}/double", json={"source": "human", "expected_revision": st["revision"]}))
    types = [e["type"] for e in st["events"]]
    assert types[0] == "double" and types.count("deal") == 1 and types[-1] == "settle"
    assert st["events"][0] == {"type": "double", "added_bet": 50, "total_bet": 100}
    assert len(st["player"]["cards"]) == 3 and st["doubled"] and st["bet"] == 100
    assert st["outcome"] == "dealer_bust" and st["bankroll"] == 1100 and st["net"] == 100
    assert st["history"][0]["decisions"][0]["agreed"] and st["stats"]["agreement_rate"] == 1.0
    # double after a hit -> 409
    store.get(sid).shoe = Shoe(stacked=["2", "9", "3", "7", "4", "5"])
    st = client.post(f"/api/game/sessions/{sid}/deal", json={"bet": 10, "expected_revision": st["revision"]}).json()
    st = strict_json(client.post(f"/api/game/sessions/{sid}/hit", json={"expected_revision": st["revision"]}))
    assert st["phase"] == "player_turn" and "double" not in st["allowed_actions"]
    r = client.post(f"/api/game/sessions/{sid}/double", json={"expected_revision": st["revision"]})
    assert r.status_code == 409 and strict_json(r)["error"]["code"] == "INVALID_ACTION"
    st = strict_json(client.post(f"/api/game/sessions/{sid}/stand", json={"expected_revision": st["revision"]}))
    assert st["phase"] == "settled" and st["outcome"] is not None
    # insufficient bankroll for double -> 400
    store.get(sid).shoe = Shoe(stacked=["5", "6", "6", "10", "10", "10"])
    st = strict_json(client.post(f"/api/game/sessions/{sid}/deal", json={"bet": 600, "expected_revision": st["revision"]}))
    assert "double" not in st["allowed_actions"]
    r = client.post(f"/api/game/sessions/{sid}/double", json={"expected_revision": st["revision"]})
    assert r.status_code == 400 and r.json()["error"]["code"] == "INVALID_BET"
    adv = strict_json(client.get(f"/api/game/sessions/{sid}/advice"))
    assert not adv["can_double"] and adv["optimal"]["ev_double"] is None
    assert all(m["p_double"] == 0 for m in adv["models"])


def test_error_shapes(client):
    sid = client.post("/api/game/sessions", json={}).json()["session_id"]
    r = client.post(f"/api/game/sessions/{sid}/hit", json={"expected_revision": 0})
    assert r.status_code == 409 and set(r.json()["error"]) >= {"code", "message"}
    r = client.post(f"/api/game/sessions/{sid}/deal", json={"bet": "lots", "expected_revision": 0})
    assert r.status_code == 422 and r.json()["error"]["code"] == "VALIDATION_ERROR"
    deal = lambda bet: client.post(f"/api/game/sessions/{sid}/deal", json={"bet": bet, "expected_revision": 0})
    assert deal(5).json()["error"]["code"] == "INVALID_BET"
    assert deal(10.5).status_code == 400
    assert client.get(f"/api/game/sessions/{sid}/bet-advice?base_bet=3").status_code == 422
    assert client.post("/api/pipeline/run", json={"n_hands": 5}).status_code == 422
    r = client.get("/api/game/sessions/nope")
    assert r.status_code == 404 and r.json()["error"]["code"] == "SESSION_NOT_FOUND"
    assert client.get("/api/jobs/nope").json()["error"]["code"] == "JOB_NOT_FOUND"
    assert client.post(f"/api/game/sessions/{sid}/rebuy", json={"expected_revision": 0}).status_code == 409


def test_arena_crn_and_dynamic_bets(client):
    pol = client.app_.state.registry.get()
    p = ArenaParams(hands=300, models=["optimal", "rf", "simple17"], bet_policy="ml_kelly")
    res = run_arena(p, pol, Job("arena", p.model_dump()))
    rows = {r["model_id"]: r for r in res["standings"]}
    assert rows["optimal"]["bet_mode"] == "flat" and rows["rf"]["bet_mode"] == "dynamic"
    o = rows["optimal"]
    assert o["hands_played"] == 300 and o["total_wagered"] == 10 * (o["hands_played"] + o["doubles"])
    assert len(res["series"]["hand"]) == len(res["series"]["bankrolls"]["rf"]) <= 300
    json.dumps(res, allow_nan=False)
    res2 = run_arena(ArenaParams(hands=300, models=["simple17", "rf", "optimal"], bet_policy="ml_kelly"), pol,
                     Job("arena", {}))
    assert {r["model_id"]: r for r in res2["standings"]} == rows  # same cards whatever the order


def test_arena_job_polls_to_terminal_ledger(client):
    r = client.post("/api/arena/run", json={"hands": 200, "models": ["optimal", "random", "mlp"]})
    assert r.status_code == 202
    jid = r.json()["job_id"]
    for _ in range(300):
        st = strict_json(client.get(f"/api/jobs/{jid}"))
        if st["state"] in ("succeeded", "failed", "cancelled"):
            break
        time.sleep(0.05)
    assert st["state"] == "succeeded", st["error"]
    res = st["result"]
    assert res["hands_played"] == 200 and res["series"]["hand"][-1] == 200
    for row in res["standings"]:
        assert row["bet_mode"] == "flat" and row["broke_at_hand"] is None and row["hands_played"] == 200
        assert row["total_wagered"] == 10 * (row["hands_played"] + row["doubles"])
        assert row["final_bankroll"] == pytest.approx(1000 + row["net"])
        assert res["series"]["bankrolls"][row["model_id"]][-1] == row["final_bankroll"]


def test_static_spa_serving(tmp_path):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html>spa</html>", encoding="utf-8")
    (dist / "assets" / "app.js").write_text("console.log(1)", encoding="utf-8")
    with TestClient(create_app(tmp_path / "art", dist, autoload=False)) as c:
        assert c.get("/").text == "<html>spa</html>"
        assert c.get("/some/route").text == "<html>spa</html>"
        assert c.get("/assets/app.js").text == "console.log(1)"
        r = c.get("/api/nope")
        assert r.status_code == 404 and "error" in r.json()
        assert c.get("/api/models").json()["bundle_version"] is None


# ================================================================== review_1 regression tests
FAST = {"n_hands": 1500, "dealer_rollouts": 20000, "q_episodes": 10000, "mlp_epochs": 2, "rf_n_estimators": 20,
        "svc_max_samples": 500, "mlp_batch": 256}


@pytest.fixture(scope="module")
def spied_run(tmp_path_factory):
    """Production run_pipeline with spies on every fit boundary (preprocessing, PCA, Ridge)."""
    import backend.pipeline as bp
    from sklearn.decomposition import PCA
    art = tmp_path_factory.mktemp("spied")
    fits, pcas, ridges = [], [], []
    pre_fit, pca_fit, ridge_fit = Preprocessor.fit, PCA.fit, bp.fit_ml_kelly

    def spy_pre(self, df):
        fits.append(df[["hand_id", "shoe_id", "true_count"]].copy())
        return pre_fit(self, df)

    def spy_pca(self, X, y=None):
        pcas.append(np.asarray(X).copy())
        return pca_fit(self, X, y)

    def spy_ridge(h):
        ridges.append(h[["hand_id", "shoe_id"]].copy())
        return ridge_fit(h)

    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(Preprocessor, "fit", spy_pre)
        mp.setattr(PCA, "fit", spy_pca)
        mp.setattr(bp, "fit_ml_kelly", spy_ridge)
        bundle, summary = run_pipeline(PipelineParams(**FAST, seed=7), Job("pipeline", {}), art)
    df = pd.read_csv(art / "generations" / bundle.version / "blackjack_dataset.csv")
    train_shoes = set(fits[0]["shoe_id"])
    return SimpleNamespace(bundle=bundle, summary=summary, df=df, fits=fits, pcas=pcas, ridges=ridges, art=art,
                           train_shoes=train_shoes, test=df[~df["shoe_id"].isin(train_shoes)])


def test_pipeline_split_is_shoe_disjoint_and_fits_train_only(spied_run):
    r, rep = spied_run, spied_run.bundle.report
    all_shoes = set(r.df["shoe_id"])
    test_shoes = all_shoes - r.train_shoes
    assert test_shoes and r.train_shoes
    n_train = int(r.df["shoe_id"].isin(r.train_shoes).sum())
    assert rep["dataset"]["split"] == "shoe_id"
    assert rep["dataset"]["n_train"] == n_train and rep["dataset"]["n_test"] == len(r.test)
    # outer preprocessing + 4 scaler-comparison fits: exactly the outer train rows (whole shoes only)
    for f in r.fits[:5]:
        assert len(f) == n_train and set(f["shoe_id"]) == r.train_shoes
    assert len(r.fits) == 6  # + the MLP's inner preprocessor
    assert r.pcas and all(len(X) == n_train for X in r.pcas)
    assert len(r.ridges) == 1 and not (set(r.ridges[0]["shoe_id"]) & test_shoes)
    assert set(r.ridges[0]["shoe_id"]) >= r.train_shoes
    # bet-sizing evaluation population = held-out hands only
    curve, bt = rep["betting"]["tc_edge_curve"], rep["betting"]["backtest"]
    assert sum(c["n_hands"] for c in curve) == bt["n_test_hands"]
    assert not list(r.art.glob(".staging-*"))


def test_mlp_validation_is_hand_and_preprocessing_disjoint(spied_run):
    r, rep = spied_run, spied_run.bundle.report
    inner = r.fits[5]
    split = rep["mlp"]["split"]
    inner_shoes = set(inner["shoe_id"])
    val_shoes = r.train_shoes - inner_shoes
    assert split["by"] == "shoe_id" and inner_shoes < r.train_shoes and val_shoes
    assert split["n_train_rows"] == len(inner) and split["n_val_rows"] == int(r.df["shoe_id"].isin(val_shoes).sum())
    assert split["n_train_rows"] + split["n_val_rows"] == rep["dataset"]["n_train"]
    tr_hands = set(inner["hand_id"])
    val_hands = set(r.df.loc[r.df["shoe_id"].isin(val_shoes), "hand_id"])
    assert not (tr_hands & val_hands)
    # the served MLP uses the transform fitted on its own inner-train partition
    mpre = r.bundle.mlp["pre"]
    assert mpre.tc_median == pytest.approx(inner["true_count"].median())
    mlp_rep = next(c for c in rep["classifiers"] if c["model_id"] == "mlp")
    assert mlp_rep["train_samples"] == split["n_train_rows"]


def test_reported_metrics_match_serving_path(spied_run):
    from sklearn.metrics import confusion_matrix
    b, test = spied_run.bundle, spied_run.test
    pol = Policies(None, b)
    rep = {c["model_id"]: c for c in b.report["classifiers"]}
    y = test["label"].to_numpy()
    for mid in ML_IDS:
        pred = np.array([pol.action(mid, int(t.player_total), t.hand_type == "soft", int(t.dealer_up), int(t.num_cards),
                                    t.true_count, bool(t.can_double)) for t in test.itertuples()])
        assert confusion_matrix(y, pred, labels=[0, 1, 2]).tolist() == rep[mid]["confusion"], mid
        assert rep[mid]["accuracy"] == pytest.approx(float(np.mean(pred == y)), abs=1e-12)
    base = {x["model_id"]: x for x in b.report["baselines"]}
    exp_random = float(np.mean(1 / (2 + test["can_double"].to_numpy())))
    assert base["random"]["accuracy"] == pytest.approx(exp_random, abs=1e-12)
    assert 0.33 <= base["random"]["accuracy"] <= 0.5
    assert base["random"]["accuracy"] != pytest.approx(float(np.mean(y == 0)), abs=1e-3)  # not stand-only
    assert base["optimal"]["accuracy"] == 1.0


def test_cancel_at_deploy_never_touches_live_artifacts(tmp_path):
    (tmp_path / "blackjack_dataset.csv").write_text("old-generation", encoding="utf-8")

    class CancelAtDeploy(Job):
        def stage(self, sid):
            super().stage(sid)
            if sid == "deploy":
                assert self.request_cancel() is True  # cancel wins before begin_commit()

    with pytest.raises(Cancelled):
        run_pipeline(PipelineParams(**{**FAST, "n_hands": 1000, "mlp_epochs": 1}), CancelAtDeploy("pipeline", {}), tmp_path)
    assert (tmp_path / "blackjack_dataset.csv").read_text(encoding="utf-8") == "old-generation"
    assert not (tmp_path / "current.json").exists() and not (tmp_path / "generations").exists()
    assert not list(tmp_path.glob(".staging-*"))


def test_commit_gate_interleavings():
    j = Job("pipeline", {})
    j.state = "running"
    assert j.request_cancel() is True
    with pytest.raises(Cancelled):
        j.begin_commit()
    j = Job("pipeline", {})
    j.state = "running"
    j.begin_commit()
    assert j.request_cancel() is False and not j.cancel_event.is_set() and j.committing


def test_cancel_endpoint_reports_already_committing(client):
    jobs = client.app_.state.jobs
    release = threading.Event()

    def target(job):
        job.stage("arena")
        job.begin_commit()
        release.wait(5)
        return {"ok": True}
    job = jobs.start("arena", {}, target)
    for _ in range(200):
        if job.committing:
            break
        time.sleep(0.01)
    body = strict_json(client.post(f"/api/jobs/{job.id}/cancel"))
    assert body["already_committing"] is True and body["cancel_accepted"] is False
    release.set()
    for _ in range(200):
        if job.state in ("succeeded", "failed", "cancelled"):
            break
        time.sleep(0.01)
    assert job.state == "succeeded"


def test_registry_publish_is_monotonic_under_racing_reload(tmp_path, monkeypatch):
    import backend.registry as reg_mod
    o = OptimalTable(20000, 1)
    mk = lambda v: SimpleNamespace(version=v, optimal=o, betting=BetSizer(), maps={}, tables={})
    old, new = mk("v3-20260101-000000-000"), mk("v3-20260101-000001-000")
    (tmp_path / "bundle.joblib").write_bytes(b"x")
    entered, release = threading.Event(), threading.Event()

    def slow_load(path):
        entered.set()
        release.wait(5)
        return old
    monkeypatch.setattr(reg_mod.joblib, "load", slow_load)
    reg = Registry(tmp_path, autoload=False)
    reg._baseline_optimal = o
    t = threading.Thread(target=reg.load)
    t.start()
    assert entered.wait(5)
    reg.publish(new)  # newer generation published while the reload is still reading the older file
    release.set()
    t.join(5)
    assert reg.get().version == new.version


def test_job_retention_bounded():
    jm = JobManager()
    jobs = []
    for _ in range(jm.MAX_TERMINAL + 6):
        j = jm.start("arena", {}, lambda job: None)
        for _ in range(500):
            if j.state in ("succeeded", "failed", "cancelled"):
                break
            time.sleep(0.002)
        jobs.append(j)
    time.sleep(0.05)
    kept = [j for j in jm.jobs.values() if j.kind == "arena"]
    assert len(kept) == jm.MAX_TERMINAL and jm.current("arena") is jobs[-1] and jobs[-1].id in jm.jobs
    assert jobs[0].id not in jm.jobs


# ------------------------------------------------------------------ random baseline
def test_random_baseline_samples_uniform_legal_actions():
    pol = Policies(OptimalTable(20000, 1))
    rng = random.Random(0)
    a3 = np.bincount([pol.action("random", 12, False, 6, 2, 0.0, True, rng=rng) for _ in range(6000)], minlength=3)
    a2 = np.bincount([pol.action("random", 12, False, 6, 3, 0.0, True, rng=rng) for _ in range(6000)], minlength=3)
    assert np.all(np.abs(a3 / 6000 - 1 / 3) < 0.03)
    assert a2[2] == 0 and abs(a2[0] / 6000 - 0.5) < 0.03
    s1 = [pol.action("random", 12, False, 6, 2, 0.0, True, rng=random.Random(5)) for _ in range(50)]
    seq = random.Random(5)
    s2 = [pol.action("random", 12, False, 6, 2, 0.0, True, rng=seq) for _ in range(50)]
    assert len(set(s2)) > 1 and s1 == [s2[0]] * 50  # reproducible per seeded rng
    m = pol.strategy_map("random")
    assert m["agreement_with_optimal"] == pytest.approx(1 / 3, abs=1e-4)
    assert len({a for row in m["hard"]["action"] for a in row}) == 3


def test_arena_random_is_reproducible_and_order_independent(client):
    pol = client.app_.state.registry.get()
    a = run_arena(ArenaParams(hands=150, models=["random", "optimal"]), pol, Job("arena", {}))
    b = run_arena(ArenaParams(hands=150, models=["optimal", "random"]), pol, Job("arena", {}))
    ra = {r["model_id"]: r for r in a["standings"]}
    rb = {r["model_id"]: r for r in b["standings"]}
    assert ra == rb
    assert ra["random"]["busts"] > ra["optimal"]["busts"]  # it really hits sometimes


# ------------------------------------------------------------------ arena shoe / count / affordability
def test_arena_dynamic_bettor_affordability(client):
    pol = client.app_.state.registry.get()
    dyn = run_arena(ArenaParams(hands=100, bet=25, bankroll=20, models=["simple17"], bet_policy="ml_kelly"), pol,
                    Job("arena", {}))["standings"][0]
    assert dyn["bet_mode"] == "dynamic" and dyn["broke_at_hand"] != 1 and dyn["total_wagered"] >= 20
    flat = run_arena(ArenaParams(hands=100, bet=25, bankroll=20, models=["simple17"]), pol,
                     Job("arena", {}))["standings"][0]
    assert flat["broke_at_hand"] == 1 and flat["total_wagered"] == 0


# ------------------------------------------------------------------ session revision / locking
def _sess(client, ranks):
    sid = client.post("/api/game/sessions", json={}).json()["session_id"]
    client.app_.state.store.get(sid).shoe = Shoe(stacked=ranks)
    return sid


def test_stale_revision_rejected(client):
    sid = _sess(client, ["2", "9", "3", "7", "2", "2", "2", "10", "10"])  # P 2,3 vs D 9,(7)
    s0 = strict_json(client.get(f"/api/game/sessions/{sid}"))
    assert s0["revision"] == 0
    st = strict_json(client.post(f"/api/game/sessions/{sid}/deal", json={"bet": 10, "expected_revision": 0}))
    rev = st["revision"]
    assert rev == 1 and st["phase"] == "player_turn"
    ok = client.post(f"/api/game/sessions/{sid}/hit", json={"expected_revision": rev})
    assert ok.status_code == 200 and ok.json()["revision"] == rev + 1
    dup = client.post(f"/api/game/sessions/{sid}/hit", json={"expected_revision": rev})
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "INVALID_ACTION"
    cur = strict_json(client.get(f"/api/game/sessions/{sid}"))
    assert len(cur["player"]["cards"]) == 3 and cur["revision"] == rev + 1
    assert client.post(f"/api/game/sessions/{sid}/stand", json={"expected_revision": 0}).status_code == 409
    assert client.post(f"/api/game/sessions/{sid}/rebuy", json={"expected_revision": 0}).status_code == 409
    assert client.post(f"/api/game/sessions/{sid}/stand").status_code == 422  # revision is required


def test_concurrent_duplicate_actions_apply_once(client):
    sid = _sess(client, ["2", "9", "3", "7", "2", "2", "2", "10", "10"])
    rev = client.post(f"/api/game/sessions/{sid}/deal", json={"bet": 10, "expected_revision": 0}).json()["revision"]
    barrier, codes = threading.Barrier(2), []

    def hit():
        barrier.wait()
        codes.append(client.post(f"/api/game/sessions/{sid}/hit", json={"expected_revision": rev}).status_code)
    ts = [threading.Thread(target=hit) for _ in range(2)]
    [t.start() for t in ts]
    [t.join(10) for t in ts]
    assert sorted(codes) == [200, 409]
    assert len(client.get(f"/api/game/sessions/{sid}").json()["player"]["cards"]) == 3


def test_get_snapshot_waits_for_mutation(client):
    sid = _sess(client, ["5", "6", "4", "K", "2", "9", "3", "3"])
    s = client.app_.state.store.get(sid)
    entered, release = threading.Event(), threading.Event()
    real = s._draw

    def paused():
        c = real()
        if not entered.is_set():
            entered.set()
            release.wait(5)
        return c
    s._draw = paused
    out = {}
    t1 = threading.Thread(target=lambda: out.update(deal=client.post(f"/api/game/sessions/{sid}/deal", json={"bet": 10, "expected_revision": 0}).json()))
    t1.start()
    assert entered.wait(5)
    t2 = threading.Thread(target=lambda: out.update(get=client.get(f"/api/game/sessions/{sid}").json()))
    t2.start()
    t2.join(0.3)
    assert t2.is_alive()  # reader blocked on the session lock, not reading a half-dealt state
    release.set()
    t1.join(5)
    t2.join(5)
    g = out["get"]
    assert g["bet"] == 10 and g["bankroll"] == 990 and g["phase"] == "player_turn" and g["revision"] == 1
    assert g == {**out["deal"], "events": []}


def test_bundle_version_headers(client):
    v = client.app_.state.registry.get().version
    for path in ("/api/models", "/api/report", "/api/strategy/maps"):
        assert client.get(path).headers["x-bundle-version"] == v


# ------------------------------------------------------------------ models / params
def test_align_proba_reordered_missing_classes_and_illegal_double_fallback():
    class Est:
        classes_ = np.array([2, 0])

        def predict_proba(self, X):
            return np.array([[0.7, 0.3]] * len(X))
    np.testing.assert_allclose(align_proba(Est(), np.zeros((2, 12))), [[0.3, 0, 0.7]] * 2)
    np.testing.assert_allclose(mask_proba([[0.3, 0, 0.7]], [False]), [[1, 0, 0]])
    np.testing.assert_allclose(mask_proba([[0, 0, 1.0]], [False]), [[0.5, 0.5, 0]])
    np.testing.assert_allclose(mask_proba([[0, 0, 1.0]], [True]), [[0, 0, 1]])


def test_svc_subsample_cap_n_minus_one():
    y = np.array([0] * 500 + [1] * 400 + [2] * 68)
    idx = stratified_subsample(y, len(y) - 1, 42)
    assert len(idx) == len(y) - 1 and len(np.unique(idx)) == len(idx)
    idx = stratified_subsample(y, 500, 42)
    assert len(idx) == 500 and np.all(np.abs(np.bincount(y[idx]) - np.bincount(y) * 500 / len(y)) <= 1)
    assert np.array_equal(idx, stratified_subsample(y, 500, 42))


def test_svc_gamma_validation(client):
    for g in (-1, 0, "bogus"):
        r = client.post("/api/pipeline/run", json={"svc_gamma": g})
        assert r.status_code == 422 and r.json()["error"]["code"] == "VALIDATION_ERROR"
    for bad in (float("nan"), float("inf"), -0.5):
        with pytest.raises(ValidationError):
            PipelineParams(svc_gamma=bad)
    assert PipelineParams(svc_gamma="auto").svc_gamma == "auto" and PipelineParams(svc_gamma=0.5).svc_gamma == 0.5


def test_select_device_probe_failure_falls_back(monkeypatch):
    import torch
    monkeypatch.setattr(torch.cuda, "is_available", lambda: True)

    def boom(*a, **k):
        raise RuntimeError("no kernel image is available")
    monkeypatch.setattr(torch, "randn", boom)
    dev, info = select_device("auto")
    assert dev.type == "cpu" and info["device"] == "cpu" and "no kernel image" in info["fallback_reason"]
    assert info["infer_device"] == "cpu"


def test_mlp_cuda_runtime_error_retries_once_on_cpu(monkeypatch):
    import torch
    import backend.models as bm
    real_sel, real_fit = bm.select_device, bm._fit_mlp

    def fake_sel(req):
        _, info = real_sel("cpu")
        info.update(device="cuda", device_name="Fake GPU")
        return torch.device("cuda"), info
    calls, logs = [], []

    def fit(device, *a, **k):
        calls.append(device.type)
        if device.type == "cuda":
            raise RuntimeError("CUDA error: an illegal memory access")
        return real_fit(device, *a, **k)
    monkeypatch.setattr(bm, "select_device", fake_sel)
    monkeypatch.setattr(bm, "_fit_mlp", fit)
    rng = np.random.default_rng(0)
    X, y = rng.normal(size=(200, 12)).astype(np.float32), rng.integers(0, 3, 200)
    mlp, curve, info = bm.train_mlp(X[:180], y[:180], X[180:], y[180:], PipelineParams(mlp_epochs=1),
                                    log=lambda *a: logs.append(a))
    assert calls == ["cuda", "cpu"] and len(logs) == 1
    assert info["device"] == "cpu" and "CUDA 학습 실패" in info["fallback_reason"] and info["infer_device"] == "cpu"
    assert len(curve) == 1 and mlp["arch"][0] == 12


# ------------------------------------------------------------------ bet sizing objective / curve
def test_q_bet_utility_and_exact_update():
    assert KAPPA == 0.0015
    assert _utility(8, 1.0) == pytest.approx(8 - 0.0015 * 64, abs=1e-15)   # win: 7.904
    assert _utility(8, -1.0) == pytest.approx(-8 - 0.0015 * 64, abs=1e-15)  # loss: -8.096
    assert _utility(8, 0.0) == 0.0                                          # push
    assert _utility(1, 1.5) == pytest.approx(1.5 - 0.0015 * 2.25, abs=1e-15)
    m = np.array([1, 2, 4, 8], dtype=float)
    q0 = prior_q()
    tcs = np.arange(-4, 6)
    np.testing.assert_allclose(q0, m[None] * prior_edge(tcs)[:, None] - KAPPA * m[None] ** 2 * ER2, atol=1e-15)
    Q, n = train_q_bet(np.array([0.2, 0.4]), np.array([1.0, -1.0]))  # both land in bucket TC 0 (index 4)
    exp = q0[4] + (_utility(m, 1.0) - q0[4]) / (Q_PRIOR_N + 1)
    exp = exp + (_utility(m, -1.0) - exp) / (Q_PRIOR_N + 2)
    np.testing.assert_allclose(Q[4], exp, rtol=0, atol=1e-15)
    assert n[4] == 2 and n.sum() == 2
    np.testing.assert_array_equal(np.delete(Q, 4, 0), np.delete(q0, 4, 0))


def test_tc_curve_on_test_hands_with_empty_bucket():
    o = OptimalTable(20000, 111)
    _, hands = generate(1000, o, seed=111)
    test = hands.iloc[::5]
    rep = betting_report(BetSizer(), test, 0.0, 0)
    curve = rep["tc_edge_curve"]
    assert sum(c["n_hands"] for c in curve) == rep["backtest"]["n_test_hands"] == len(test)
    empty = [c for c in curve if c["n_hands"] == 0]
    assert empty and all(c["mean_ev"] is None and c["win_rate"] is None for c in empty)
    json.dumps(to_jsonable(rep), allow_nan=False)


def test_generator_records_shoe_ids(opt):
    df, hands = generate(3000, opt, 0.3, 0.0, seed=9)
    assert "shoe_id" in df and "shoe_id" in hands
    assert hands["shoe_id"].is_monotonic_increasing
    starts = hands.groupby("shoe_id").head(1)
    assert (starts["pre_deal_true_count"] == 0).all() and (starts["pre_deal_penetration"] == round(1 / 312, 4)).all()
    assert hands.groupby("shoe_id").size().iloc[:-1].min() >= 30
    assert df.groupby("hand_id")["shoe_id"].nunique().max() == 1


# ================================================================== review_2 (fix cycle 2) regression tests
GEN_FILES = ("blackjack_dataset.csv", "report.json", "bundle.joblib")


def _read_gen(d):
    return {n: (d / n).read_bytes() for n in GEN_FILES}


def test_generation_pointer_crash_keeps_previous_generation(tmp_path, monkeypatch):
    """#8: a crash at the single pointer commit leaves generation A complete, consistent and live."""
    import os
    from pathlib import Path
    small = PipelineParams(**{**FAST, "n_hands": 1000, "mlp_epochs": 1})
    a, _ = run_pipeline(small, Job("pipeline", {}), tmp_path)
    ptr = json.loads((tmp_path / "current.json").read_text(encoding="utf-8"))
    assert ptr == {"version": a.version, "dir": f"generations/{a.version}"}
    gen = tmp_path / ptr["dir"]
    before = _read_gen(gen)
    real = os.replace

    def crash(src, dst):
        if Path(dst).name == "current.json":
            raise OSError("injected crash at pointer commit")
        return real(src, dst)
    monkeypatch.setattr(os, "replace", crash)
    published = []
    with pytest.raises(OSError, match="injected"):
        run_pipeline(small.model_copy(update={"seed": 8}), Job("pipeline", {}), tmp_path, publish=published.append)
    monkeypatch.undo()
    assert not published  # nothing hot-swapped
    assert json.loads((tmp_path / "current.json").read_text(encoding="utf-8")) == ptr
    assert _read_gen(gen) == before
    assert [d.name for d in (tmp_path / "generations").iterdir()] == [a.version]
    assert not list(tmp_path.glob(".staging-*")) and not list(tmp_path.glob("current.json.*"))
    assert not (tmp_path / ".commit.lock").exists()
    b = Registry(tmp_path).get().bundle
    rep = json.loads((gen / "report.json").read_text(encoding="utf-8"))
    assert b.version == a.version == rep["bundle_version"]
    assert json.loads(json.dumps(b.report)) == rep
    assert rep["dataset"]["csv_path"] == f"artifacts/generations/{a.version}/blackjack_dataset.csv"
    assert len(pd.read_csv(gen / "blackjack_dataset.csv")) == rep["dataset"]["n_rows"]
    assert rep["schema_version"] == 2


def test_prune_generations_keeps_latest_three_and_active(tmp_path):
    from backend.registry import prune_generations
    for v in ("v1", "v2", "v3", "v4", "v5"):
        (tmp_path / "generations" / v).mkdir(parents=True)
    prune_generations(tmp_path, active="v1")
    assert sorted(d.name for d in (tmp_path / "generations").iterdir()) == ["v1", "v3", "v4", "v5"]


def _arena_trace(pol, monkeypatch, models, seed=1, hands=400):
    """Per hand: pre-deal (tc, decks_remaining) bet inputs and every competitor's Round."""
    import backend.arena as ar
    pol = copy.copy(pol)
    trace = []

    class Rec:
        def multiplier(self, policy, tc, dr, pen):
            trace.append({"tc": tc, "dr": dr, "rounds": []})
            return 1
    pol.betting = Rec()
    real = ar.play_hand

    def spy(*a, **k):
        r = real(*a, **k)
        trace[-1]["rounds"].append(r)
        return r
    monkeypatch.setattr(ar, "play_hand", spy)
    run_arena(ArenaParams(hands=hands, seed=seed, bankroll=1_000_000, models=models), pol, Job("arena", {}))
    return trace


def test_arena_never_redeals_a_physical_card(client, monkeypatch):
    """#5(a): with diverging policies, no physical card object appears in two different hands."""
    trace = _arena_trace(client.app_.state.registry.get(), monkeypatch, ["simple17", "optimal"])
    assert len(trace) == 400
    rounds = [h["rounds"][-2:] for h in trace]  # the two competitors' Rounds
    assert sum(len(a.player) != len(b.player) for a, b in rounds) > 20  # the policies really diverge
    seen = set()
    for i, h in enumerate(trace):
        ids = {id(c) for r in h["rounds"] for c in r.player + r.dealer}
        assert ids.isdisjoint(seen), f"hand {i + 1} re-dealt a card"
        seen |= ids


def test_arena_true_count_matches_visible_card_ledger(client, monkeypatch):
    """#5(b): pre-deal count/decks equal an independent ledger of every card any competitor exposed."""
    from backend.blackjack import hilo
    trace = _arena_trace(client.app_.state.registry.get(), monkeypatch, ["simple17", "optimal"])
    assert all(len(h["rounds"]) == 2 for h in trace)  # one Round per competitor, nothing else
    rc, dealt, shuffles = 0, 1, 0
    for i, h in enumerate(trace):
        if dealt >= Shoe.CUT_INDEX:
            rc, dealt, shuffles = 0, 1, shuffles + 1
        assert h["dr"] == pytest.approx((312 - dealt) / 52), i
        assert h["tc"] == pytest.approx(round(rc / max((312 - dealt) / 52, 0.25), 2)), i
        exposed = {id(c): c for r in h["rounds"] for c in r.player + r.dealer}.values()  # union by identity
        rc += sum(hilo(c) for c in exposed)
        dealt += len(exposed)
    assert 400 / (shuffles + 1) >= 35  # a 6-deck shoe still lasts ~40 hands


def test_arena_results_invariant_to_competitor_order(client):
    """#5(c)."""
    pol = client.app_.state.registry.get()
    runs = [run_arena(ArenaParams(hands=300, seed=1, models=ms), pol, Job("arena", {}))
            for ms in (["simple17", "optimal", "random", "rf"], ["rf", "random", "optimal", "simple17"])]
    a, b = ({r["model_id"]: r for r in res["standings"]} for res in runs)
    assert a == b
    assert runs[0]["series"]["bankrolls"] == runs[1]["series"]["bankrolls"]


def test_mutations_require_expected_revision(client):
    """#6: missing / null revision -> 422, stale -> 409, on every mutation; nothing is applied."""
    sid = _sess(client, ["2", "9", "3", "7", "2", "2", "2", "10", "10"])
    for action, body in (("deal", {"bet": 10}), ("hit", {"source": "human"}), ("stand", {}), ("double", {}), ("rebuy", {})):
        url = f"/api/game/sessions/{sid}/{action}"
        for b in (body, {**body, "expected_revision": None}):
            r = client.post(url, json=b)
            assert r.status_code == 422 and r.json()["error"]["code"] == "VALIDATION_ERROR", (action, b)
        if action != "deal":
            assert client.post(url).status_code == 422, action  # no body at all
        r = client.post(url, json={**body, "expected_revision": 7})
        assert r.status_code == 409 and r.json()["error"]["code"] == "INVALID_ACTION", action
    st = strict_json(client.get(f"/api/game/sessions/{sid}"))
    assert st["revision"] == 0 and st["phase"] == "betting" and st["bankroll"] == 1000
    rev = client.post(f"/api/game/sessions/{sid}/deal", json={"bet": 10, "expected_revision": 0}).json()["revision"]
    codes = [client.post(f"/api/game/sessions/{sid}/hit", json={}).status_code for _ in range(2)]
    assert codes == [422, 422]
    cur = strict_json(client.get(f"/api/game/sessions/{sid}"))
    assert len(cur["player"]["cards"]) == 2 and cur["revision"] == rev


def test_mlp_missing_count_uses_inner_median():
    """#3: NaN true_count is imputed with mlp['pre'].tc_median for the MLP, the outer median otherwise."""
    from backend.policies import TABLE_SHAPE
    tab = np.zeros(TABLE_SHAPE, np.float32)
    tab[..., 0] = 1  # stand everywhere ...
    tab[:, :, :, :, 5] = [0, 1, 0]  # ... except TC bucket -1 -> hit
    b = SimpleNamespace(version="v", optimal=OptimalTable(20000, 1), betting=BetSizer(), maps={},
                        tables={"mlp": tab, "rf": tab.copy()}, params={"seed": 1},
                        preprocessor=SimpleNamespace(tc_median=0.2),       # rounds to bucket 0
                        mlp={"pre": SimpleNamespace(tc_median=-0.8)})       # rounds to bucket -1
    pol = Policies(None, b)
    assert pol.action("mlp", 12, False, 6, 2, None, True) == 1
    assert pol.action("rf", 12, False, 6, 2, None, True) == 0
    df = pd.DataFrame({"player_total": [12], "hand_type": ["hard"], "dealer_up": [6], "num_cards": [2],
                       "true_count": [np.nan], "can_double": [1]})
    assert pol.proba_frame("mlp", df).argmax(1).tolist() == [1]
    assert pol.proba_frame("rf", df).argmax(1).tolist() == [0]


def test_scaler_comparison_matches_deployed_models(spied_run):
    """#10: the selected scaler's comparison accuracy == the deployed (served) model accuracy."""
    rep = spied_run.bundle.report
    comp = {c["scaler"]: c for c in rep["scaling"]["comparison"]}[rep["scaling"]["selected"]]
    clf = {c["model_id"]: c for c in rep["classifiers"]}
    assert comp["knn_accuracy"] == clf["knn"]["accuracy"]
    assert comp["logistic_accuracy"] == clf["logistic"]["accuracy"]
    assert rep["schema_version"] == 2
    assert all(c["predict_ms_per_1k"] > 0 for c in rep["classifiers"])


def test_coach_random_advice_is_reproducible(client):
    """#2: coach sampling is seeded by (bundle seed, session id, revision): stable across calls and reloads."""
    reg = client.app_.state.registry
    s = Session("coach", Shoe(stacked=["10", "9", "2", "7", "5", "5"]))  # P 12 vs D 9
    s.deal(10)
    pick = lambda pol: next(m["action"] for m in s.advice(pol, "optimal")["models"] if m["model_id"] == "random")
    acts = {pick(reg.get()) for _ in range(30)}
    assert len(acts) == 1
    assert pick(Registry(reg.dir).get()) in acts  # same bundle reloaded from disk -> same coach action


@pytest.mark.parametrize("cancel_first", [True, False])
def test_arena_cancel_vs_commit_barrier(client, cancel_first):
    """#18: an accepted cancel never finishes as succeeded; a late cancel reports already_committing."""
    pol = client.app_.state.registry.get()
    at, go = threading.Event(), threading.Event()

    class Gate(Job):
        def begin_commit(self):
            if cancel_first:
                at.set()
                go.wait(5)
            super().begin_commit()
            if not cancel_first:
                at.set()
                go.wait(5)
    job = Gate("arena", {})
    t = threading.Thread(target=JobManager()._run, args=(job, lambda j: run_arena(ArenaParams(hands=100), pol, j)))
    t.start()
    assert at.wait(10), "arena never reached its commit boundary"
    accepted = job.request_cancel()
    go.set()
    t.join(10)
    if cancel_first:
        assert accepted and job.state == "cancelled" and job.result is None
    else:
        assert not accepted and job.committing and job.state == "succeeded"



# ================================================================== review_3 (fix cycle 3) regression tests
def test_arena_eleventh_player_hit_retires_and_counts_all_exposed_cards(client, monkeypatch):
    """#5: a valid 6-deck shoe where a player takes 11 hits retires every exposed card and counts them accurately."""
    import backend.arena as ar
    from backend.blackjack import Card, hilo
    pol = copy.copy(client.app_.state.registry.get())
    # Valid 312-card shoe: P=[A, A], D=[7, K] (stand 17).
    # P hits 8 Aces (soft 13..20), then 2 (hard 12, skipping 21!), then 2 Aces (hard 13, hard 14 -> stand): 11 hits!
    stacked_ranks = ["A", "7", "A", "K"] + ["A"] * 8 + ["2", "A", "A"] + ["5"] * 297
    stacked = [Card(r, "S") for r in stacked_ranks[:312]]

    class FixedShoe(Shoe):
        def shuffle(self):
            self.cards = list(stacked)
            self.pos = 0
            self.running_count = 0
            self.cut_card_reached = False

    tcs = []
    class Rec:
        def multiplier(self, policy, tc, dr, pen):
            tcs.append((tc, dr))
            return 1
    pol.betting = Rec()
    monkeypatch.setattr(ar, "Shoe", FixedShoe)
    # simple17 stands at 17; P starts A+A (soft 12), hits 5 Aces -> 17 -> wait: force hit until 13 cards
    # Use a custom policy that always hits below 14 cards so we explicitly reach 11+ hits!
    orig_action = pol.action
    def always_hit_11(model_id, total, soft, up, n_cards, tc, can_double, rng=None):
        return 1 if n_cards < 13 else 0
    pol.action = always_hit_11
    run_arena(ArenaParams(hands=100, seed=0, bankroll=100_000, models=["simple17"]), pol, Job("arena", {}))
    # Hand 1 exposed: initial 4 (A,7,A,K -> -1+0-1-1 = -3) + 11 player hits (11 Aces -> -11) + 0 dealer draws (D=7+K=17)
    # Total exposed = 15 cards, running_count = -14, remaining = 312 - 15 = 297
    expected_rc = sum(hilo(c) for c in stacked[:4] + stacked[4:15])
    expected_rem = 312 - 15
    expected_tc = round(expected_rc / (expected_rem / 52), 2)
    assert tcs[1][0] == pytest.approx(expected_tc, abs=0.01)
    assert tcs[1][1] == pytest.approx(round(expected_rem / 52, 2), abs=0.01)


def test_prune_oserror_does_not_abort_publish_after_pointer_commit(tmp_path, monkeypatch):
    """#8: an OSError during best-effort pruning after pointer commit must not escape or prevent publish()."""
    from pathlib import Path
    small = PipelineParams(**{**FAST, "n_hands": 1000, "mlp_epochs": 1})
    real_iterdir = Path.iterdir
    def boom_on_gens(self):
        if self.name == "generations":
            raise OSError("simulated directory-listing failure during prune")
        return real_iterdir(self)
    monkeypatch.setattr(Path, "iterdir", boom_on_gens)
    published = []
    b, _ = run_pipeline(small, Job("pipeline", {}), tmp_path, publish=published.append)
    monkeypatch.undo()
    assert len(published) == 1 and published[0].version == b.version
    ptr = json.loads((tmp_path / "current.json").read_text(encoding="utf-8"))
    assert ptr["version"] == b.version


def test_late_cancel_on_succeeded_arena_reports_not_committing(client):
    """#18: cancelling an already-succeeded arena job returns already_committing=False."""
    r = client.post("/api/arena/run", json={"hands": 100, "bet": 10, "bankroll": 1000, "seed": 1, "models": ["optimal"]})
    jid = r.json()["job_id"]
    for _ in range(100):
        st = client.get(f"/api/jobs/{jid}").json()
        if st["state"] == "succeeded":
            break
        time.sleep(0.05)
    assert st["state"] == "succeeded"
    c_resp = client.post(f"/api/jobs/{jid}/cancel").json()
    assert c_resp["state"] == "succeeded"
    assert c_resp["cancel_accepted"] is False
    assert c_resp["already_committing"] is False
