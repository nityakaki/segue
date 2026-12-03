"""Orchestration: plans, renders, Teacher grading, ratings and blind tests."""

from __future__ import annotations

import hashlib
import json
import random
import threading
from pathlib import Path

import numpy as np
import soundfile as sf

from .. import config
from ..engine import candidates as cand_mod
from ..engine import harmony, performance, ranker, renderer, techniques
from ..engine.analysis import TrackAnalysis
from ..ml import models
from . import db, library

_render_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


class NotReady(Exception):
    pass


def _pair(a_id: str, b_id: str) -> tuple[dict, dict, TrackAnalysis, TrackAnalysis]:
    ta, tb = library.get_track(a_id), library.get_track(b_id)
    if not ta or not tb:
        raise KeyError("Track not found")
    aa, ab = library.get_analysis(a_id), library.get_analysis(b_id)
    if not aa or not ab:
        raise NotReady("Both tracks need to finish analysing first.")
    return ta, tb, aa, ab


def _summary(t: dict, an: TrackAnalysis) -> dict:
    return {"id": t["id"], "title": t["title"], "artist": t["artist"], "bpm": an.bpm,
            "key": an.key, "camelot": an.camelot, "key_confidence": an.key_confidence,
            "duration": an.duration, "is_preview": an.is_preview}


def _generate(a_id: str, b_id: str, aa: TrackAnalysis, ab: TrackAnalysis):
    """Candidates with the learned DJ features filled in."""
    cue_a = models.cue_curve(len(aa.bars), aa.bpm, aa.phrase_bar_offset)
    cue_b = models.cue_curve(len(ab.bars), ab.bpm, ab.phrase_bar_offset)
    p = models.pair_probability(library.get_descriptor(a_id), library.get_descriptor(b_id))
    if p is not None:   # trained with 2 random pairs per real one: rescale to even odds
        p = 2 * p / (2 * p + (1 - p))
    return cand_mod.generate(aa, ab, cue_a, cue_b, p), p


def plan(a_id: str, b_id: str) -> dict:
    ta, tb, aa, ab = _pair(a_id, b_id)
    cands, pair_p = _generate(a_id, b_id, aa, ab)
    state = ranker.load()
    ranked = ranker.rank(cands, state)
    for d in ranked:
        tech = techniques.choose(d)
        d["technique"] = {"id": tech.id, "name": tech.name, "reason": tech.reason}
        d["explanation"] = ranker.explain(d)
    key_score, key_move = harmony.compatibility(aa.camelot, ab.camelot)
    ratio = cand_mod.tempo_ratio(aa.bpm, ab.bpm)
    return {
        "a": _summary(ta, aa), "b": _summary(tb, ab),
        "compatibility": {"key_score": key_score, "key_move": key_move, "tempo_ratio": round(ratio, 5),
                          "stretch_pct": round((ratio - 1) * 100, 2),
                          "overall": ranked[0]["score"] if ranked else 0,
                          "pair_probability": round(pair_p, 3) if pair_p is not None else None},
        "candidates": ranked, "n_considered": len(cands),
        "model": {"source": state.source, "n_ratings": state.n_ratings},
        "features": [{"name": n, "label": l, "meaning": m} for n, (l, m) in cand_mod.FEATURES.items()],
        "techniques": list(techniques.TECHNIQUE_INFO.values()),
    }


def find_candidate(a_id: str, b_id: str, cand_id: str) -> tuple[dict, TrackAnalysis, TrackAnalysis, dict, dict]:
    ta, tb, aa, ab = _pair(a_id, b_id)
    for c in _generate(a_id, b_id, aa, ab)[0]:
        if c.id == cand_id:
            d = {**c.to_dict(), **ranker.score(c, ranker.load())}
            return d, aa, ab, ta, tb
    raise KeyError("Candidate not found")


def technique_for(d: dict, technique_id: str | None) -> techniques.Technique:
    if technique_id and technique_id in techniques.BUILDERS:
        auto = techniques.choose(d)
        t = techniques.build(technique_id, d["n_bars"])
        t.reason = auto.reason if auto.id == technique_id else f"You picked {t.name}. {t.tagline}."
        return t
    return techniques.choose(d)


def _lock_for(key: str) -> threading.Lock:
    with _locks_guard:
        return _render_locks.setdefault(key, threading.Lock())


def render(a_id: str, b_id: str, cand_id: str, technique_id: str | None = None) -> dict:
    d, aa, ab, ta, tb = find_candidate(a_id, b_id, cand_id)
    tech = technique_for(d, technique_id)
    key = hashlib.sha1(f"v3|{a_id}|{b_id}|{cand_id}|{tech.id}".encode()).hexdigest()[:20]
    wav, meta_p = config.RENDER_DIR / f"{key}.wav", config.RENDER_DIR / f"{key}.json"
    with _lock_for(key):
        if not (wav.exists() and meta_p.exists()):
            res = renderer.render_transition(ta["path"], tb["path"], aa, ab, d, tech)
            sf.write(wav, res.audio.T, renderer.SR, subtype="PCM_16")
            meta_p.write_text(json.dumps(res.meta))
    meta = json.loads(meta_p.read_text())
    return {**meta, "id": key, "url": f"/api/renders/{key}.wav", "candidate": d}


def render_baseline(a_id: str, b_id: str) -> dict:
    ta, tb, aa, ab = _pair(a_id, b_id)
    key = hashlib.sha1(f"xf2|{a_id}|{b_id}".encode()).hexdigest()[:20]
    wav, meta_p = config.RENDER_DIR / f"{key}.wav", config.RENDER_DIR / f"{key}.json"
    with _lock_for(key):
        if not (wav.exists() and meta_p.exists()):
            res = renderer.render_crossfade(ta["path"], tb["path"], aa, ab)
            sf.write(wav, res.audio.T, renderer.SR, subtype="PCM_16")
            meta_p.write_text(json.dumps(res.meta))
    return {**json.loads(meta_p.read_text()), "id": key, "url": f"/api/renders/{key}.wav"}


def render_path(key: str) -> Path | None:
    p = config.RENDER_DIR / f"{key}.wav"
    return p if p.exists() else None


# ------------------------------------------------------------------ Teacher

def teacher_plan(a_id: str, b_id: str, cand_id: str, technique_id: str | None = None) -> dict:
    d, aa, ab, ta, tb = find_candidate(a_id, b_id, cand_id)
    tech = technique_for(d, technique_id)
    lead_beats = 32 if not aa.is_preview else 16
    start = max(0.0, d["a_out"] - lead_beats * aa.beat_period)
    return {
        "candidate": d, "technique": tech.to_dict(), "beat_period": aa.beat_period,
        "a_out": d["a_out"], "b_in": d["b_in"], "tempo_ratio": d["tempo_ratio"],
        "practice_start": round(start, 3),
        "a": _summary(ta, aa), "b": _summary(tb, ab),
    }


def grade(a_id: str, b_id: str, cand_id: str, technique_id: str | None, perf: dict,
          user_id: int | None = None) -> dict:
    p = teacher_plan(a_id, b_id, cand_id, technique_id)
    result = performance.grade(p, perf)
    with db.tx() as c:
        c.execute("INSERT INTO performances (a_id,b_id,cand_id,technique,score,grade,metrics,created_at,user_id)"
                  " VALUES (?,?,?,?,?,?,?,?,?)",
                  (a_id, b_id, cand_id, perf.get("lesson") or p["technique"]["id"], result["score"], result["grade"],
                   db.dumps({k: v["score"] for k, v in result.get("metrics", {}).items()}), db.now(), user_id))
    result["history"] = db.query("SELECT score, grade, created_at FROM performances"
                                 " WHERE a_id=? AND b_id=? ORDER BY created_at", (a_id, b_id))
    return result


# ------------------------------------------------------------------ learning loop

def rate(a_id: str, b_id: str, cand_id: str, technique_id: str | None, stars: int, note: str | None,
         user_id: int | None = None) -> dict:
    d, *_ = find_candidate(a_id, b_id, cand_id)
    vec = [d["features"][n] for n in cand_mod.FEATURE_NAMES]
    with db.tx() as c:
        c.execute("INSERT INTO ratings (a_id,b_id,cand_id,technique,stars,features,note,created_at,user_id)"
                  " VALUES (?,?,?,?,?,?,?,?,?)",
                  (a_id, b_id, cand_id, technique_id, int(stars), db.dumps(vec), note, db.now(), user_id))
    rows = [(json.loads(r["features"]), r["stars"]) for r in db.query("SELECT features, stars FROM ratings")]
    state = ranker.fit(rows)
    ranker.save(state)
    return state.to_dict()


def model_info() -> dict:
    return ranker.load().to_dict()


def blind_new(a_id: str, b_id: str, cand_id: str, technique_id: str | None) -> dict:
    seg = render(a_id, b_id, cand_id, technique_id)
    base = render_baseline(a_id, b_id)
    slot = random.choice([1, 2])
    with db.tx() as c:
        cur = c.execute("INSERT INTO blind_trials (a_id,b_id,cand_id,technique,segue_slot,created_at)"
                        " VALUES (?,?,?,?,?,?)", (a_id, b_id, cand_id, seg["technique"]["id"], slot, db.now()))
        trial_id = cur.lastrowid
    clips = [seg["url"], base["url"]] if slot == 1 else [base["url"], seg["url"]]
    return {"id": trial_id, "clips": clips}


def blind_answer(trial_id: int, choice: int) -> dict:
    t = db.one("SELECT * FROM blind_trials WHERE id=?", (trial_id,))
    if not t:
        raise KeyError("Trial not found")
    with db.tx() as c:
        c.execute("UPDATE blind_trials SET choice=?, answered_at=? WHERE id=?", (choice, db.now(), trial_id))
    return {"segue_slot": t["segue_slot"], "picked_segue": choice == t["segue_slot"], "stats": stats()}


def stats() -> dict:
    trials = db.query("SELECT segue_slot, choice FROM blind_trials WHERE choice IS NOT NULL")
    wins = sum(1 for t in trials if t["choice"] == t["segue_slot"])
    n = len(trials)
    # Wilson 95% interval for the win rate
    if n:
        p, z = wins / n, 1.96
        denom = 1 + z * z / n
        centre = (p + z * z / (2 * n)) / denom
        half = z * np.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
        ci = [round(max(0, centre - half) * 100, 1), round(min(1, centre + half) * 100, 1)]
    else:
        ci = None
    perfs = db.query("SELECT score, grade, technique, created_at FROM performances ORDER BY created_at")
    ratings = db.query("SELECT stars, technique, created_at FROM ratings ORDER BY created_at")
    return {
        "blind": {"trials": n, "segue_wins": wins, "win_rate": round(wins / n * 100, 1) if n else None, "ci95": ci},
        "ratings": {"count": len(ratings), "mean": round(float(np.mean([r["stars"] for r in ratings])), 2) if ratings else None},
        "performances": perfs,
        "library": {"tracks": len(library.list_tracks())},
    }


def order_set(track_ids: list[str]) -> dict:
    """Order a set so every hand-off is as strong as possible (greedy from the best pair)."""
    ids = [t for t in track_ids if library.get_analysis(t)]
    if len(ids) < 2:
        return {"order": ids, "links": []}
    an = {t: library.get_analysis(t) for t in ids}
    state = ranker.load()
    best: dict[tuple[str, str], dict] = {}
    for x in ids:
        for y in ids:
            if x == y:
                continue
            r = ranker.rank(_generate(x, y, an[x], an[y])[0], state, top=1)
            if r:
                best[(x, y)] = r[0]
    start = max(ids, key=lambda x: -np.mean([an[x].bar_energy[:16]]))  # calmest opener
    order, left = [start], set(ids) - {start}
    while left:
        cur = order[-1]
        nxt = max(left, key=lambda y: best.get((cur, y), {"score": 0})["score"])
        order.append(nxt)
        left.discard(nxt)
    links = [{"from": a, "to": b, "score": best.get((a, b), {}).get("score"),
              "cand_id": best.get((a, b), {}).get("id")} for a, b in zip(order, order[1:])]
    return {"order": order, "links": links}


def suggest(a_id: str, pool: list[str]) -> list[dict]:
    """Rank library tracks by how well they follow A (best transition score for each)."""
    aa = library.get_analysis(a_id)
    if not aa:
        raise NotReady("Track A isn't analysed yet.")
    state = ranker.load()
    out = []
    for b_id in pool:
        ab = library.get_analysis(b_id)
        if not ab or b_id == a_id:
            continue
        r = ranker.rank(_generate(a_id, b_id, aa, ab)[0], state, top=1)
        if r:
            out.append({"id": b_id, "score": r[0]["score"], "cand_id": r[0]["id"]})
    return sorted(out, key=lambda d: -d["score"])


def best_pair(pool: list[str]) -> dict:
    """The easiest strong pair in the pool for practice: best transition score, small tempo gap."""
    ids = [t for t in pool if library.get_analysis(t)]
    an = {t: library.get_analysis(t) for t in ids}
    state = ranker.load()
    # Cheap pre-screen on key and tempo, so only the most promising pairs get the full analysis.
    def quick(x: str, y: str) -> float:
        gap = abs(cand_mod.tempo_ratio(an[x].bpm, an[y].bpm) - 1) * 100
        return harmony.compatibility(an[x].camelot, an[y].camelot)[0] - gap / 6 + (0.3 if not an[x].is_preview and not an[y].is_preview else 0)
    shortlist = sorted(((x, y) for x in ids for y in ids if x != y), key=lambda p: -quick(*p))[:14]
    scored = []
    for x, y in shortlist:
        if True:
            r = ranker.rank(_generate(x, y, an[x], an[y])[0], state, top=1)
            if not r:
                continue
            gap = abs(r[0]["tempo_ratio"] - 1) * 100
            key = r[0]["score"] - max(0.0, gap - 2) * 8 + (5 if not an[x].is_preview and not an[y].is_preview else 0)
            scored.append((key, x, y, r[0]))
    if not scored:
        raise NotReady("Add at least two analysed songs first.")
    # Vary it between presses: pick one of the three strongest pairs.
    unique, seen = [], set()
    for item in sorted(scored, key=lambda s: -s[0]):
        k = frozenset(item[1:3])
        if k not in seen:
            seen.add(k)
            unique.append(item)
    best = random.choice(unique[:4])
    return {"a": best[1], "b": best[2], "cand_id": best[3]["id"], "score": best[3]["score"]}
