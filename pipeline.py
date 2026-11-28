"""CLI: python pipeline.py [--n-hands 5000 --q-episodes 20000 --mlp-epochs 5 --seed 42 ...]"""
import argparse
import sys
import typing

from pydantic import ValidationError

from backend.jobs import Job
from backend.pipeline import PipelineParams, run_pipeline


def main(argv=None) -> int:
    sys.stdout.reconfigure(errors="replace")
    ap = argparse.ArgumentParser(description="Blackjack ML pipeline (leakage-free) → artifacts/")
    for name, f in PipelineParams.model_fields.items():
        opt = "--" + name.replace("_", "-")
        if name == "svc_gamma":
            ap.add_argument(opt, default=f.default, type=lambda v: v if v in ("scale", "auto") else float(v))
        elif name == "rf_max_depth":
            ap.add_argument(opt, default=f.default, type=lambda v: None if v.lower() == "none" else int(v))
        elif typing.get_origin(f.annotation) is typing.Literal:
            ap.add_argument(opt, default=f.default, choices=typing.get_args(f.annotation))
        else:
            ap.add_argument(opt, default=f.default, type=f.annotation)
    ap.add_argument("--out", default=None, help="artifacts directory (default: ./artifacts)")
    args = vars(ap.parse_args(argv))
    out = args.pop("out")
    try:
        params = PipelineParams(**args)
    except ValidationError as e:
        ap.error(str(e))
    job = Job("pipeline", params.model_dump(), echo=True)
    kw = {"directory": out} if out else {}
    _, summary = run_pipeline(params, job, **kw)
    d = summary["device"]
    print(f"\n장치: {d['device']} · {d['device_name']} · MLP 학습 {d['train_seconds']:.2f}s"
          + (f" · 대체 사유: {d['fallback_reason']}" if d["fallback_reason"] else ""))
    print(f"번들: {summary['bundle_version']} · 총 {summary['total_seconds']:.1f}s")
    print(f"활성 세대: {summary['generation_dir']} (current.json)")
    print(f"{'model':<10} {'accuracy':>9} {'agreement':>10}")
    for h in summary["headline"]:
        print(f"{h['model_id']:<10} {h['accuracy']:>9.4f} {h['agreement_with_optimal']:>10.4f}")
    for b in summary["baselines"]:
        print(f"{b['model_id'] + '*':<10} {b['accuracy']:>9.4f} {b['agreement_with_optimal']:>10.4f}")
    print("* baseline (expected accuracy)")
    rg, bt = summary["regression"], summary["backtest"]
    print(f"회귀(p_win_stand): RMSE {rg['rmse']:.4f} · MAE {rg['mae']:.4f} · R² {rg['r2_test']:.4f}")
    print(f"베팅 백테스트({bt['n_test_hands']:,} 테스트 핸드): 고정 {bt['flat_ev_per_hand']:+.4f} · "
          f"ML 켈리 {bt['ml_kelly_ev_per_hand']:+.4f} ({bt['ml_kelly_avg_mult']:.2f}배) · "
          f"Q-베팅 {bt['q_bet_ev_per_hand']:+.4f} ({bt['q_bet_avg_mult']:.2f}배) 단위/핸드")
    return 0


if __name__ == "__main__":
    sys.exit(main())
