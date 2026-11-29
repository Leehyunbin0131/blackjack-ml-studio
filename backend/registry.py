"""ModelBundle, hot-swap registry, immutable generations/<version>/ + current.json pointer, to_jsonable()."""
from __future__ import annotations

import json
import math
import os
import shutil
import threading
import time
import uuid
from contextlib import contextmanager
from dataclasses import dataclass, replace
from pathlib import Path

import joblib
import numpy as np

from .betting import BetSizer
from .models import ML_IDS, MODEL_IDS
from .policies import Policies
from .strategy import OptimalTable

ROOT = Path(__file__).resolve().parent.parent
ARTIFACTS = ROOT / "artifacts"
REPORT_SCHEMA_VERSION = 3


def to_jsonable(o):
    """NaN/inf -> None, numpy -> python, recursively. Starlette rejects NaN."""
    if isinstance(o, dict):
        return {str(k): to_jsonable(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [to_jsonable(v) for v in o]
    if isinstance(o, np.ndarray):
        return to_jsonable(o.tolist())
    if isinstance(o, (bool, np.bool_)):
        return bool(o)
    if isinstance(o, (int, np.integer)):
        return int(o)
    if isinstance(o, (float, np.floating)):
        f = float(o)
        return f if math.isfinite(f) else None
    if hasattr(o, "model_dump"):
        return to_jsonable(o.model_dump())
    return o


@dataclass(frozen=True)
class ModelBundle:
    version: str
    trained_at: str
    params: dict
    preprocessor: object
    models: dict            # sklearn estimators by id
    optimal: OptimalTable
    betting: BetSizer
    tables: dict            # dense policy tables by model id
    maps: dict              # strategy maps by model id
    report: dict


def _upgrade_legacy_bundle(bundle: ModelBundle) -> ModelBundle:
    """Project a schema-2 generation onto the current API while keeping the trained estimators."""
    removed_models = {"qlearning", "mlp"}
    params = {key: value for key, value in bundle.params.items()
              if key != "device" and not key.startswith(("q_", "mlp_"))}
    report = {key: value for key, value in bundle.report.items() if key not in removed_models}
    report.update(schema_version=REPORT_SCHEMA_VERSION, params=params,
                  classifiers=[row for row in report["classifiers"] if row["model_id"] in ML_IDS],
                  durations={key: value for key, value in report["durations"].items() if key not in removed_models})
    betting = {key: value for key, value in report["betting"].items() if key not in {"q_bet_hands", "q_values"}}
    betting["tc_edge_curve"] = [{key: value for key, value in row.items() if key != "q_bet_mult"}
                                for row in betting["tc_edge_curve"]]
    betting["backtest"] = {key: value for key, value in betting["backtest"].items() if not key.startswith("q_bet_")}
    report["betting"] = betting
    return replace(bundle, params=params, report=report, betting=BetSizer(bundle.betting.ridge, bundle.betting.blend),
                   models={key: value for key, value in bundle.models.items() if key in ML_IDS or key == "linreg"},
                   tables={key: value for key, value in bundle.tables.items() if key in ML_IDS},
                   maps={key: value for key, value in bundle.maps.items() if key in MODEL_IDS})


GEN_FILES = ("blackjack_dataset.csv", "report.json", "bundle.joblib")  # one immutable generation directory
POINTER = "current.json"  # {"version", "dir"}: the single commit point of a generation
KEEP_GENERATIONS = 3
_IO_LOCK = threading.RLock()  # in-process: every commit and reload of an artifacts directory


@contextmanager
def commit_lock(directory: Path, stale_seconds: float = 300.0):
    """Serialise artifact commits/reloads: a thread lock plus an O_EXCL lock file (CLI vs API processes)."""
    with _IO_LOCK:
        lock = Path(directory) / ".commit.lock"
        while True:
            try:
                fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                break
            except FileExistsError:
                try:  # a crashed holder never releases: break locks older than stale_seconds
                    if time.time() - lock.stat().st_mtime > stale_seconds:
                        lock.unlink()
                except FileNotFoundError:
                    pass
                time.sleep(0.05)
        try:
            yield
        finally:
            os.close(fd)
            lock.unlink(missing_ok=True)


def save_bundle(bundle: ModelBundle, directory: Path = ARTIFACTS) -> None:
    """Write bundle.joblib + report.json into `directory` (a run's private staging dir)."""
    directory.mkdir(parents=True, exist_ok=True)
    joblib.dump(bundle, directory / "bundle.joblib", compress=3)
    (directory / "report.json").write_text(json.dumps(to_jsonable(bundle.report), ensure_ascii=False), encoding="utf-8")


def commit_generation(staging: Path, directory: Path, version: str) -> Path:
    """Caller holds commit_lock. `staging` (holding all GEN_FILES) becomes generations/<version>/, then ONE
    os.replace of current.json publishes it. Any failure before that leaves the previous pointer untouched."""
    directory = Path(directory)
    gen = directory / "generations" / version
    gen.parent.mkdir(exist_ok=True)
    os.replace(staging, gen)  # immutable from here on; not live until the pointer names it
    tmp = directory / f"{POINTER}.{uuid.uuid4().hex}.tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"version": version, "dir": f"generations/{version}"}, f)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, directory / POINTER)  # the commit
    except BaseException:
        tmp.unlink(missing_ok=True)
        shutil.rmtree(gen, ignore_errors=True)  # never pointed to: discard the orphan
        raise
    prune_generations(directory, version)
    return gen


def prune_generations(directory: Path, active: str, keep: int = KEEP_GENERATIONS) -> None:
    """Best effort: keep the newest `keep` generations (versions sort by time) and never the active one;
    legacy top-level artifacts are superseded once a pointer exists. Never raises after atomic pointer commit."""
    try:
        gens = sorted(d for d in (Path(directory) / "generations").iterdir() if d.is_dir())
        for d in gens[:-keep]:
            if d.name != active:
                shutil.rmtree(d, ignore_errors=True)
    except OSError:
        pass
    for name in GEN_FILES:
        try:
            (Path(directory) / name).unlink(missing_ok=True)
        except OSError:
            pass


def active_bundle_path(directory: Path) -> Path:
    """current.json's generation; legacy top-level bundle.joblib only when no pointer exists."""
    ptr = Path(directory) / POINTER
    if ptr.exists():
        return Path(directory) / json.loads(ptr.read_text(encoding="utf-8"))["dir"] / "bundle.joblib"
    return Path(directory) / "bundle.joblib"


class Registry:
    def __init__(self, directory: Path = ARTIFACTS, autoload: bool = True):
        self.dir = Path(directory)
        self._lock = threading.Lock()
        self._baseline_optimal: OptimalTable | None = None
        self._current: Policies | None = None
        if not (autoload and self.load()):
            self.publish(None)

    def baseline_optimal(self) -> OptimalTable:
        if self._baseline_optimal is None:
            self._baseline_optimal = OptimalTable(200_000, 42)
        return self._baseline_optimal

    def get(self) -> Policies:
        """Call once per request and use the returned snapshot throughout."""
        return self._current

    def publish(self, bundle: ModelBundle | None) -> Policies:
        """Hot-swap. Monotonic: a bundle older than the live one (e.g. a slow reload) never replaces it."""
        pol = Policies(self.baseline_optimal() if bundle is None else None, bundle)
        with self._lock:
            cur = self._current
            if bundle is not None and cur is not None and cur.version is not None and bundle.version < cur.version:
                return cur
            self._current = pol
        return pol

    def load(self) -> bool:
        if not self.dir.is_dir():
            return False
        with commit_lock(self.dir):  # never read while a run is committing / pruning generations
            path = active_bundle_path(self.dir)
            if not path.exists():
                return False
            bundle = joblib.load(path)
        if bundle.report.get("schema_version") == 2:
            bundle = _upgrade_legacy_bundle(bundle)
        self.publish(bundle)
        return True
