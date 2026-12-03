"""Feature definitions shared by training and inference (so they can't drift apart)."""

from __future__ import annotations

import numpy as np
import pandas as pd

from ..engine import harmony

CUE_FEATURES = ["rel_pos", "bar", "bars_left", "mod8", "mod16", "mod32", "left_mod8", "left_mod16",
                "left_mod32", "on8", "on16", "on32", "n_bars", "bpm"]


def cue_frame(bar, n_bars, bpm) -> pd.DataFrame:
    bar = np.asarray(bar, dtype=int)
    n_bars = np.broadcast_to(np.asarray(n_bars, dtype=int), bar.shape)
    bpm = np.broadcast_to(np.asarray(bpm, dtype=float), bar.shape)
    left = n_bars - bar
    return pd.DataFrame({
        "rel_pos": bar / n_bars, "bar": bar, "bars_left": left,
        "mod8": bar % 8, "mod16": bar % 16, "mod32": bar % 32,
        "left_mod8": left % 8, "left_mod16": left % 16, "left_mod32": left % 32,
        "on8": (bar % 8 == 0).astype(int), "on16": (bar % 16 == 0).astype(int),
        "on32": (bar % 32 == 0).astype(int), "n_bars": n_bars, "bpm": bpm,
    })[CUE_FEATURES]


PAIR_FEATURES = ["bpm_gap", "key_compat", "same_key", "adjacent_key", "relative_key", "key_clash",
                 "key_conf", "loud_gap", "loud_delta", "dyn_gap", "low_gap", "high_gap", "centroid_ratio",
                 "onset_gap", "pulse_gap", "timbre_dist", "chroma_corr"]


def _fold_gap(bpm_a: float, bpm_b: float) -> float:
    r = bpm_a / bpm_b
    while r > 1.42:
        r /= 2
    while r < 0.7:
        r *= 2
    return abs(r - 1) * 100


def pair_vector(a, b) -> list[float]:
    """a, b: mappings with the keys produced by datasets.track_features()."""
    score, move = harmony.compatibility(a["camelot"], b["camelot"])
    ma = np.array([a[f"mfcc{i}"] for i in range(1, 13)])
    mb = np.array([b[f"mfcc{i}"] for i in range(1, 13)])
    ca = np.array([a[f"chroma{i}"] for i in range(12)])
    cb = np.array([b[f"chroma{i}"] for i in range(12)])
    return [
        _fold_gap(a["bpm"], b["bpm"]), score, float(move == "Same key"),
        float(move.startswith("Adjacent")), float(move == "Relative major/minor"), float(move == "Key clash"),
        min(a["key_conf"], b["key_conf"]),
        abs(a["loudness"] - b["loudness"]), b["loudness"] - a["loudness"],
        abs(a["dynamics"] - b["dynamics"]), abs(a["low_ratio"] - b["low_ratio"]),
        abs(a["high_ratio"] - b["high_ratio"]), abs(np.log(a["centroid"] / b["centroid"])),
        abs(a["onset_rate"] - b["onset_rate"]), abs(a["pulse_clarity"] - b["pulse_clarity"]),
        float(np.linalg.norm((ma - mb) / 20)), float(np.corrcoef(ca, cb)[0, 1]),
    ]
