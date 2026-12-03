"""Explainable transition ranker.

A logistic model over the ten candidate features:

    score = sigmoid(bias + sum_i w_i * (x_i - 0.5) * SCALE)

It starts from an expert prior (weights a working DJ would agree with). Every
time you rate a rendered transition, the rating becomes a labelled example and
the model is refit with scikit-learn; the fitted weights are blended with the
prior in proportion to how much data there is, so a handful of ratings nudges
the model instead of overturning it.

Because the model is linear, each feature's contribution w_i * (x_i - 0.5) is
exactly why a moment scored the way it did. Teacher mode shows those.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass

import numpy as np

from .. import config
from .candidates import FEATURE_NAMES, FEATURES, Candidate

SCALE = 1.0
PRIOR_STRENGTH = 24  # ratings needed before the data and the prior count equally

PRIOR_WEIGHTS = {
    "energy_match": 1.4,
    "energy_flow": 0.6,
    "key": 1.1,
    "tempo": 0.8,
    "exit_position": 0.9,
    "entry_position": 0.7,
    "exit_section": 1.0,
    "entry_section": 1.0,
    "bass_room": 0.7,
    "vocal_room": 0.6,
    "dj_exit": 1.2,
    "dj_entry": 1.0,
    "dj_pair": 1.2,
}
PRIOR_BIAS = -0.4


@dataclass
class RankerState:
    weights: dict
    bias: float
    n_ratings: int
    trained_at: float | None
    source: str  # "expert prior" or "prior + N ratings"

    def to_dict(self) -> dict:
        return {
            "weights": self.weights, "bias": self.bias, "n_ratings": self.n_ratings,
            "trained_at": self.trained_at, "source": self.source,
            "features": [{"name": n, "label": FEATURES[n][0], "meaning": FEATURES[n][1],
                          "weight": round(self.weights[n], 3),
                          "prior": PRIOR_WEIGHTS[n]} for n in FEATURE_NAMES],
        }


def _prior() -> RankerState:
    return RankerState(dict(PRIOR_WEIGHTS), PRIOR_BIAS, 0, None, "expert prior")


def load() -> RankerState:
    if config.MODEL_PATH.exists():
        try:
            d = json.loads(config.MODEL_PATH.read_text())
            weights = {**PRIOR_WEIGHTS, **{k: v for k, v in d["weights"].items() if k in PRIOR_WEIGHTS}}
            return RankerState(weights, d["bias"], d["n_ratings"], d["trained_at"], d["source"])
        except (KeyError, ValueError):
            pass
    return _prior()


def save(state: RankerState) -> None:
    config.MODEL_PATH.write_text(json.dumps(state.to_dict(), indent=2))


def score(c: Candidate, state: RankerState) -> dict:
    x = c.vector() - 0.5
    w = np.array([state.weights[n] for n in FEATURE_NAMES])
    contrib = w * x * SCALE
    z = state.bias + contrib.sum()
    p = 1 / (1 + np.exp(-z))
    order = np.argsort(-contrib)
    return {
        "score": round(float(p) * 100, 1),
        "contributions": {n: round(float(v), 3) for n, v in zip(FEATURE_NAMES, contrib)},
        "strengths": [FEATURE_NAMES[i] for i in order[:3] if contrib[i] > 0.05],
        "weaknesses": [FEATURE_NAMES[i] for i in order[::-1][:2] if contrib[i] < -0.05],
    }


def rank(cands: list[Candidate], state: RankerState | None = None, top: int = 12) -> list[dict]:
    state = state or load()
    scored = []
    for c in cands:
        s = score(c, state)
        scored.append({**c.to_dict(), **s})
    scored.sort(key=lambda d: d["score"], reverse=True)
    # Keep variety: at most two suggestions per exit point
    seen: dict[float, int] = {}
    result = []
    for d in scored:
        if seen.get(d["a_out"], 0) >= 2:
            continue
        seen[d["a_out"]] = seen.get(d["a_out"], 0) + 1
        result.append(d)
        if len(result) >= top:
            break
    for i, d in enumerate(result):
        d["rank"] = i + 1
    return result


def explain(d: dict) -> str:
    """A one-sentence reason a learner can read."""
    good = [FEATURES[n][0].lower() for n in d.get("strengths", [])]
    bad = [FEATURES[n][0].lower() for n in d.get("weaknesses", [])]
    text = (f"Bring B in at {d['a_out']:.1f}s, when A moves into its {d['a_section']}, "
            f"starting B from its {d['b_section']}")
    if good:
        text += f". Strongest reasons: {', '.join(good)}"
    if bad:
        text += f". Watch out for {' and '.join(bad)}"
    return text + "."


def fit(rows: list[tuple[list[float], float]]) -> RankerState:
    """Refit from (feature vector, stars 1-5) rows and blend with the prior."""
    n = len(rows)
    if n < 6:
        st = _prior()
        st.n_ratings = n
        st.source = f"expert prior ({n} ratings, needs 6 to learn)"
        return st
    from sklearn.linear_model import LogisticRegression

    X = (np.array([r[0] for r in rows]) - 0.5) * SCALE
    stars = np.array([r[1] for r in rows])
    y = (stars >= 4).astype(int)
    if y.min() == y.max():  # all good or all bad: fall back to a median split
        y = (stars >= np.median(stars)).astype(int)
    if y.min() == y.max():
        st = _prior()
        st.n_ratings = n
        return st
    clf = LogisticRegression(C=0.5, max_iter=2000)
    clf.fit(X, y, sample_weight=np.abs(stars - 3) + 0.5)
    lam = n / (n + PRIOR_STRENGTH)
    w_fit = clf.coef_[0]
    weights = {name: float((1 - lam) * PRIOR_WEIGHTS[name] + lam * w_fit[i])
               for i, name in enumerate(FEATURE_NAMES)}
    bias = float((1 - lam) * PRIOR_BIAS + lam * clf.intercept_[0])
    return RankerState(weights, bias, n, time.time(), f"prior + {n} ratings")
