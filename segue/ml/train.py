"""Train and evaluate Segue's models.

    python -m segue.ml.train cues
    python -m segue.ml.train pairs

Writes data/models/<name>.joblib and data/models/<name>.json (metrics + what
the model learned), which the app shows on the Lab screen.
"""

from __future__ import annotations

import argparse
import json
import random
import time

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from .. import config
from . import datasets
from .features import CUE_FEATURES, PAIR_FEATURES, cue_frame, pair_vector

MODELS = config.DATA_DIR / "models"
MODELS.mkdir(parents=True, exist_ok=True)


def _save(name: str, model, card: dict) -> None:
    joblib.dump(model, MODELS / f"{name}.joblib")
    (MODELS / f"{name}.json").write_text(json.dumps(card, indent=2))
    print(json.dumps({k: v for k, v in card.items() if k != "importance"}, indent=2))


# ------------------------------------------------------------------ cue model

def _hit_rate(df: pd.DataFrame, scores: np.ndarray, tol_bars: int = 1) -> float:
    """For each track take as many top-scored bars as the DJ placed cues; count how many
    land within `tol_bars` of a real cue."""
    df = df.assign(s=scores)
    hits = total = 0
    for _, t in df.groupby("track"):
        true = t.loc[t["cue"], "bar"].to_numpy()
        if not len(true):
            continue
        k = len(true)
        picked = t.nlargest(k, "s")["bar"].to_numpy()
        hits += sum(np.min(np.abs(true - p)) <= tol_bars for p in picked)
        total += k
    return hits / max(total, 1)


def train_cues() -> None:
    raw = pd.read_parquet(datasets.CUES_PATH)
    X = cue_frame(raw["bar"].to_numpy(), raw["n_bars"].to_numpy(), raw["bpm"].to_numpy())
    y = raw["cue"].to_numpy()
    tr, te = raw["split"] == "train", raw["split"] != "train"

    model = HistGradientBoostingClassifier(max_iter=300, learning_rate=0.08, max_leaf_nodes=31,
                                           class_weight="balanced", random_state=0)
    model.fit(X[tr], y[tr])
    p = model.predict_proba(X[te])[:, 1]

    test = raw[te].reset_index(drop=True)
    every16 = ((test["bar"] % 16) == 0).astype(float) + np.random.default_rng(0).random(len(test)) * 1e-3
    rnd = np.random.default_rng(1).random(len(test))
    imp = permutation_importance(model, X[te].iloc[:40000], y[te][:40000], n_repeats=3,
                                 random_state=0, scoring="average_precision")
    card = {
        "name": "Cue point model",
        "dataset": "EDM-CUE (Argüello, Lanzendörfer & Wattenhofer, 2024), MIT license",
        "what": "Predicts the bars professional DJs choose as cue points (where they mix in or out).",
        "algorithm": "Histogram gradient-boosted trees (scikit-learn), class-balanced",
        "n_tracks": int(raw["track"].nunique()), "n_bars": int(len(raw)), "n_cues": int(y.sum()),
        "n_test_tracks": int(test["track"].nunique()),
        "metrics": {
            "roc_auc": round(float(roc_auc_score(y[te], p)), 3),
            "average_precision": round(float(average_precision_score(y[te], p)), 3),
            "hit_rate_1bar": round(_hit_rate(test, p), 3),
            "baseline_every_16_bars_hit_rate": round(_hit_rate(test, every16.to_numpy()), 3),
            "baseline_random_hit_rate": round(_hit_rate(test, rnd), 3),
        },
        "importance": sorted([{"feature": f, "value": round(float(v), 4)}
                              for f, v in zip(CUE_FEATURES, imp.importances_mean)],
                             key=lambda d: -d["value"]),
        "trained_at": time.time(),
    }
    _save("cue_model", model, card)


# ------------------------------------------------------------------ pair model

def train_pairs(neg_per_pos: int = 2, seed: int = 0) -> None:
    feats = pd.read_parquet(datasets.FEATURES_PATH).drop_duplicates("deezer_id").set_index("deezer_id")
    pairs = pd.read_parquet(datasets.PAIRS_PATH)
    ids = feats.index.to_numpy()
    rng = random.Random(seed)
    rows, labels, groups = [], [], []
    for _, r in pairs.iterrows():
        fa = feats.loc[r["a"]]
        rows.append(pair_vector(fa, feats.loc[r["b"]]))
        labels.append(1)
        groups.append(r["mix"])
        for _ in range(neg_per_pos):
            nb = rng.choice(ids)
            while nb in (r["a"], r["b"]):
                nb = rng.choice(ids)
            rows.append(pair_vector(fa, feats.loc[nb]))
            labels.append(0)
            groups.append(r["mix"])
    X = pd.DataFrame(rows, columns=PAIR_FEATURES)
    y = np.array(labels)
    g = np.array(groups)

    candidates = {
        "gbm": lambda: HistGradientBoostingClassifier(max_iter=250, learning_rate=0.05, max_leaf_nodes=15,
                                                      l2_regularization=1.0, random_state=0),
        "logreg": lambda: make_pipeline(StandardScaler(), LogisticRegression(C=0.5, max_iter=3000)),
    }
    cv = GroupKFold(n_splits=5)
    results = {}
    for name, make in candidates.items():
        aucs, aps = [], []
        for tr, te in cv.split(X, y, g):
            m = make().fit(X.iloc[tr], y[tr])
            p = m.predict_proba(X.iloc[te])[:, 1]
            aucs.append(roc_auc_score(y[te], p))
            aps.append(average_precision_score(y[te], p))
        results[name] = {"roc_auc": round(float(np.mean(aucs)), 3), "roc_auc_std": round(float(np.std(aucs)), 3),
                         "average_precision": round(float(np.mean(aps)), 3)}
        print(name, results[name])

    # Simple rule baseline: Camelot compatibility minus tempo gap
    rule = X["key_compat"] - X["bpm_gap"] / 10
    best = max(results, key=lambda k: results[k]["roc_auc"])
    model = candidates[best]().fit(X, y)
    imp = permutation_importance(model, X, y, n_repeats=5, random_state=0, scoring="roc_auc")
    card = {
        "name": "Pair model",
        "dataset": "DJ Mix Dataset tracklists (Kim et al., ISMIR 2020 / DAFx 2022) + Deezer 30 s previews",
        "what": "Predicts whether a DJ would play track B straight after track A, from their audio.",
        "algorithm": {"gbm": "Histogram gradient-boosted trees", "logreg": "Logistic regression"}[best],
        "n_mixes": int(pairs["mix"].nunique()), "n_real_transitions": int(len(pairs)),
        "n_tracks": int(len(feats)), "negatives_per_positive": neg_per_pos,
        "metrics": {**results[best], "rule_baseline_roc_auc": round(float(roc_auc_score(y, rule)), 3),
                    "cv": "5-fold grouped by mix (no mix in both train and test)", "all_models": results},
        "importance": sorted([{"feature": f, "value": round(float(v), 4)}
                              for f, v in zip(PAIR_FEATURES, imp.importances_mean)], key=lambda d: -d["value"]),
        "trained_at": time.time(),
    }
    _save("pair_model", model, card)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["cues", "pairs"])
    args = ap.parse_args()
    train_cues() if args.what == "cues" else train_pairs()
