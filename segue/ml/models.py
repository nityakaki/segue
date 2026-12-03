"""Load the trained models and use them inside the engine."""

from __future__ import annotations

import json
import threading
from functools import lru_cache

import joblib
import numpy as np

from .. import config
from .features import PAIR_FEATURES, cue_frame, pair_vector

MODELS = config.DATA_DIR / "models"
_lock = threading.Lock()


@lru_cache(maxsize=4)
def _load(name: str, mtime: float):
    return joblib.load(MODELS / f"{name}.joblib")


def _model(name: str):
    p = MODELS / f"{name}.joblib"
    if not p.exists():
        return None
    with _lock:
        return _load(name, p.stat().st_mtime)


def card(name: str) -> dict | None:
    p = MODELS / f"{name}.json"
    return json.loads(p.read_text()) if p.exists() else None


@lru_cache(maxsize=256)
def cue_curve(n_bars: int, bpm: float, phrase_offset: int = 0) -> np.ndarray | None:
    """Probability, per bar of a track, that a professional DJ would put a cue there.

    Bars are counted from the track's first phrase boundary (what the cue model saw
    in training: grids that start on a downbeat). Scaled so the best bar = 1.
    """
    m = _model("cue_model")
    if m is None or n_bars < 4:
        return None
    bars = np.arange(n_bars) - phrase_offset
    valid = bars >= 0
    X = cue_frame(np.clip(bars, 0, None), max(n_bars - phrase_offset, 1), bpm)
    p = m.predict_proba(X)[:, 1]
    p[~valid] *= 0.3
    return p / (p.max() + 1e-9)


def pair_probability(desc_a: dict | None, desc_b: dict | None) -> float | None:
    """How likely a DJ is to play B straight after A, judged from their audio."""
    m = _model("pair_model")
    if m is None or not desc_a or not desc_b:
        return None
    import pandas as pd
    X = pd.DataFrame([pair_vector(desc_a, desc_b)], columns=PAIR_FEATURES)
    return float(m.predict_proba(X)[0, 1])
