"""Grade a transition a learner performed live in Teacher mode.

The browser records every mixer move (~30 times a second) along with deck
positions. We replay it against the plan and measure what a DJ teacher listens
for:

  timing   did B come in on the 1 of the right phrase?
  tempo    was B synced to A's tempo?
  bass     were two basslines ever playing at full power together?
  level    did the overall volume stay steady (no dip, no spike)?
  guide    how closely did the moves follow the technique?
  finish   was A fully out by the end, with B carrying the floor?
"""

from __future__ import annotations

import numpy as np

from .techniques import eq_gain_db, fader_gain, sample

WEIGHTS = {"timing": 0.25, "tempo": 0.1, "bass": 0.2, "level": 0.15, "guide": 0.2, "finish": 0.1}
LABELS = {"timing": "Timing", "tempo": "Beatmatch", "bass": "Bass control", "level": "Volume flow",
          "guide": "Technique", "finish": "Clean exit"}
TIPS = {
    "timing": "Count the bars out loud. B should start on the first beat of A's next phrase, the moment the countdown hits zero.",
    "tempo": "Press SYNC on deck B (or match its pitch fader) before you start it, so the kicks don't drift apart.",
    "bass": "Keep B's low EQ fully down until the swap, then turn A's bass down and B's up on the same downbeat.",
    "level": "Move faders gradually. When one goes up the other should go down at the same rate, so the room never gets quieter or louder.",
    "guide": "Follow the ghost lines on the faders. They show where each control should be on every beat.",
    "finish": "Finish the job: by the end of the transition A's fader should be all the way down.",
}


def _grade(score: float) -> str:
    for g, cut in (("S", 95), ("A", 86), ("B", 74), ("C", 60)):
        if score >= cut:
            return g
    return "D"


def _low_power(vol, low, filt):
    g = fader_gain(vol) * 10 ** (eq_gain_db(low) / 20)
    hp = np.clip((filt - 0.15) / 0.5, 0, 1)   # a high-pass removes the bass
    return g * (1 - hp)


def grade(plan: dict, perf: dict) -> dict:
    period = plan["beat_period"]
    lanes = plan["technique"]["lanes"]
    T = plan["technique"]["beats"]
    a_out = plan["a_out"]
    req_ratio = plan["tempo_ratio"]

    samples = perf.get("samples") or []
    if not samples or perf.get("b_start_a_time") is None:
        return {"score": 0, "grade": "D", "metrics": {}, "tips": ["Deck B never started. Press play on B when the countdown reaches zero."],
                "summary": "B never came in."}

    # ---- timing
    err_beats = (perf["b_start_a_time"] - a_out) / period
    err_ms = err_beats * period * 1000
    nearest_bar = round(err_beats / 4) * 4
    if abs(err_beats) < 2:
        timing = float(100 * np.exp(-(err_ms / 70) ** 2))
    elif abs(err_beats - nearest_bar) < 0.15:     # on a downbeat, wrong bar
        timing = 40 if nearest_bar % 32 else 55
    else:
        timing = max(0.0, 40 - abs(err_beats - nearest_bar) * 30)
    cue_err = abs(perf.get("b_start_offset", plan["b_in"]) - plan["b_in"]) / (period * req_ratio)
    if cue_err > 0.25:
        timing *= 0.6

    # ---- tempo (rate error accumulates into drift over the blend)
    rate = perf.get("b_rate", 1.0)
    rate_err = abs(rate - req_ratio) / req_ratio
    drift_ms = rate_err * T * period * 1000
    tempo = 100 * float(np.clip(1 - drift_ms / 70, 0, 1))

    # ---- replay controls on the plan's beat axis
    a_t = np.array([s["a_t"] for s in samples])
    beats = (a_t - perf["b_start_a_time"]) / period
    win = (beats >= 0) & (beats <= T)
    if win.sum() < 5:
        win = beats >= 0
    def col(name, default):
        return np.array([s.get(name, default) for s in samples], dtype=float)

    a_vol, b_vol = col("a_vol", 1), col("b_vol", 0)
    a_low, b_low = col("a_low", 0), col("b_low", 0)
    a_f, b_f = col("a_filter", 0), col("b_filter", 0)
    b_on = beats >= 0

    low_a = _low_power(a_vol, a_low, a_f)
    low_b = _low_power(b_vol, b_low, b_f) * b_on
    clash = np.minimum(low_a, low_b)
    plan_clash = np.minimum(
        _low_power(sample(lanes, "a_vol", beats), sample(lanes, "a_low", beats), sample(lanes, "a_filter", beats)),
        _low_power(sample(lanes, "b_vol", beats), sample(lanes, "b_low", beats), sample(lanes, "b_filter", beats)))
    excess = np.clip(clash - plan_clash, 0, None)
    bass = 100 * float(np.clip(1 - (excess[win].mean() if win.any() else 1) / 0.15, 0, 1))

    total = np.sqrt(fader_gain(a_vol) ** 2 + (fader_gain(b_vol) * b_on) ** 2)
    plan_total = np.sqrt(fader_gain(sample(lanes, "a_vol", beats)) ** 2
                         + (fader_gain(sample(lanes, "b_vol", beats)) * b_on) ** 2)
    level_dev = np.abs(total - plan_total)[win].mean() if win.any() else 1
    level = 100 * float(np.clip(1 - max(level_dev - 0.02, 0) / 0.22, 0, 1))

    # Only judge the controls the learner was responsible for; Segue moves the rest perfectly.
    focus = set(perf.get("focus") or ["a_vol", "b_vol", "a_low", "b_low", "a_filter", "b_filter"])
    diffs = []
    for name, user, rng in (("a_vol", a_vol, 1), ("b_vol", b_vol, 1), ("a_low", a_low, 1),
                            ("b_low", b_low, 1), ("a_filter", a_f, 1), ("b_filter", b_f, 1)):
        if name not in focus:
            continue
        target = sample(lanes, name, beats)
        diffs.append(np.abs(user - target)[win] / rng)
    guide_err = float(np.mean([d.mean() for d in diffs if d.size])) if diffs else 0.0
    guide = 100 * float(np.clip(1 - max(guide_err - 0.03, 0) / 0.2, 0, 1))

    end = beats >= T
    if end.any():
        a_end = fader_gain(a_vol[end]).mean()
        b_end = fader_gain(b_vol[end]).mean()
    else:
        a_end, b_end = fader_gain(a_vol[-1]), fader_gain(b_vol[-1])
    finish = 100 * float(np.clip(1 - a_end / 0.3, 0, 1) * np.clip((b_end - 0.6) / 0.35, 0, 1))

    metrics = {"timing": timing, "tempo": tempo, "bass": bass, "level": level, "guide": guide, "finish": finish}
    # A metric only counts if the learner controlled something it measures.
    owns = {"timing": True, "tempo": True,
            "bass": bool(focus & {"a_low", "b_low", "a_vol", "b_vol"}),
            "level": bool(focus & {"a_vol", "b_vol"}),
            "guide": bool(diffs),
            "finish": bool(focus & {"a_vol", "b_vol"})}
    weights = {k: w for k, w in WEIGHTS.items() if owns[k]}
    total_score = sum(metrics[k] * w for k, w in weights.items()) / sum(weights.values())
    metrics = {k: v for k, v in metrics.items() if owns[k]}
    weakest = sorted(metrics, key=metrics.get)[:2]
    strongest = max(metrics, key=metrics.get)

    step = max(1, len(beats) // 240)
    return {
        "score": round(total_score, 1),
        "grade": _grade(total_score),
        "metrics": {k: {"label": LABELS[k], "score": round(v, 1), "weight": round(weights[k] / sum(weights.values()), 3)} for k, v in metrics.items()},
        "details": {
            "timing_error_ms": round(err_ms, 1), "timing_error_beats": round(err_beats, 2),
            "tempo_drift_ms": round(drift_ms, 1), "bass_clash": round(float(excess[win].mean()) if win.any() else 0, 3),
            "level_deviation": round(float(level_dev), 3),
        },
        "strongest": LABELS[strongest],
        "tips": [TIPS[k] for k in weakest if metrics[k] < 85],
        "trace": {
            "beats": np.round(beats[::step], 2).tolist(),
            "a_vol": np.round(a_vol[::step], 3).tolist(), "b_vol": np.round(b_vol[::step], 3).tolist(),
            "a_vol_target": np.round(sample(lanes, "a_vol", beats[::step]), 3).tolist(),
            "b_vol_target": np.round(sample(lanes, "b_vol", beats[::step]), 3).tolist(),
            "clash": np.round(clash[::step], 3).tolist(),
        },
    }
