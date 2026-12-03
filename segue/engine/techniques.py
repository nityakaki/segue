"""Transition techniques and the automation that performs them.

Every technique is written as automation lanes: breakpoints (beat, value) for
each mixer control, with beat 0 = the moment B comes in. The same lanes drive
three things, so they can never disagree:
  * the offline renderer (Auto DJ's mix),
  * the animated mixer in the UI,
  * the ghost guide a learner follows in Teacher mode, and the grader.

Control units (match the UI):
  vol      channel fader, 0..1   (gain = sin(v * pi/2), an equal-power taper)
  low/mid/high   EQ knob, -1..1   (-1 = kill, 0 = unity, +1 = +6 dB)
  filter   one-knob filter, -1..1 (<0 low-pass closing, >0 high-pass opening)
  echo     echo send on/off, 0..1
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

CONTROLS = ["a_vol", "b_vol", "a_low", "b_low", "a_mid", "b_mid", "a_high", "b_high",
            "a_filter", "b_filter", "a_echo"]
DEFAULTS = {"a_vol": 1.0, "b_vol": 0.0, "a_low": 0.0, "b_low": 0.0, "a_mid": 0.0, "b_mid": 0.0,
            "a_high": 0.0, "b_high": 0.0, "a_filter": 0.0, "b_filter": 0.0, "a_echo": 0.0}


@dataclass
class Step:
    beat: float
    title: str
    detail: str
    controls: list[str] = field(default_factory=list)


@dataclass
class Technique:
    id: str
    name: str
    tagline: str
    beats: int
    lanes: dict
    steps: list[Step]
    reason: str = ""

    def to_dict(self) -> dict:
        return {"id": self.id, "name": self.name, "tagline": self.tagline, "beats": self.beats,
                "lanes": self.lanes, "reason": self.reason,
                "steps": [s.__dict__ for s in self.steps]}


def eq_gain_db(v: float | np.ndarray):
    v = np.asarray(v, dtype=float)
    return np.where(v >= 0, v * 6.0, np.where(v <= -0.98, -60.0, v * 30.0))


def fader_gain(v):
    return np.sin(np.clip(v, 0, 1) * np.pi / 2)


def sample(lanes: dict, control: str, beats: np.ndarray) -> np.ndarray:
    pts = lanes.get(control)
    if not pts:
        return np.full_like(beats, DEFAULTS[control], dtype=float)
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return np.interp(beats, xs, ys)


# ------------------------------------------------------------------ builders

def bass_swap(n_bars: int) -> Technique:
    T = n_bars * 4
    H = T // 2
    lanes = {
        "b_vol": [(0, 0.0), (H * 0.75, 0.85), (H, 1.0)],
        "b_low": [(0, -1.0), (H - 0.5, -1.0), (H, 0.0)],
        "b_high": [(0, -0.4), (H, 0.0)],
        "a_low": [(0, 0.0), (H - 0.5, 0.0), (H, -1.0)],
        "a_high": [(H, 0.0), (T, -0.5)],
        "a_vol": [(0, 1.0), (H, 1.0), (T, 0.0)],
    }
    steps = [
        Step(-8, "Get B ready", "Cue B at its phrase start, kill B's bass (low EQ all the way down) and keep its fader at zero.", ["b_low", "b_vol"]),
        Step(0, "Drop B in on the 1", "Start B exactly on the first beat of A's phrase so the kicks line up.", ["b_play"]),
        Step(0, "Fade B up", f"Over {H} beats, raise B's fader. You'll hear B's hats and melody without its bass.", ["b_vol"]),
        Step(H, "Swap the bass", "On the downbeat, turn A's bass down and B's bass up at the same time. Only one bassline at a time.", ["a_low", "b_low"]),
        Step(H, "Fade A out", f"Over the last {T - H} beats, bring A's fader down while trimming its highs.", ["a_vol", "a_high"]),
        Step(T, "B is playing", "A is out. Reset A's EQ so it's ready for the next track.", []),
    ]
    return Technique("bass_swap", "EQ bass swap", "Blend the tops, swap the basslines on the downbeat", T, lanes, steps)


def filter_sweep(n_bars: int) -> Technique:
    T = n_bars * 4
    H = T // 2
    lanes = {
        "b_vol": [(0, 0.0), (T * 0.25, 1.0)],
        "b_filter": [(0, -0.8), (T * 0.75, 0.0)],
        "a_filter": [(0, 0.0), (T * 0.75, 0.7), (T, 0.85)],
        "a_low": [(0, 0.0), (H - 0.5, 0.0), (H, -1.0)],
        "a_vol": [(0, 1.0), (T * 0.75, 1.0), (T, 0.0)],
    }
    steps = [
        Step(-8, "Get B ready", "Cue B at its phrase start and turn B's filter left (low-pass) so it sounds muffled.", ["b_filter", "b_vol"]),
        Step(0, "Drop B in on the 1", "Start B on A's phrase start and bring its fader up quickly. It sits underneath A.", ["b_play", "b_vol"]),
        Step(0, "Cross the filters", f"Over {int(T * 0.75)} beats, open B's filter back to the middle while turning A's filter right (high-pass), so A gets thinner as B gets fuller.", ["a_filter", "b_filter"]),
        Step(H, "Take A's bass out", "At the halfway downbeat, kill A's low EQ.", ["a_low"]),
        Step(T * 0.75, "Fade A away", "In the last bar, pull A's fader down. The filter hides the exit.", ["a_vol"]),
    ]
    return Technique("filter_sweep", "Filter sweep", "A thins out through a high-pass while B opens up", T, lanes, steps)


def echo_out(n_bars: int = 2) -> Technique:
    T = n_bars * 4
    lanes = {
        "a_echo": [(-1, 0.0), (-1, 1.0), (0, 1.0), (0.05, 0.0)],
        "a_vol": [(0, 1.0), (0.05, 0.0)],
        "b_vol": [(0, 1.0)],
    }
    steps = [
        Step(-8, "Get B ready", "Cue B at a strong phrase start with its fader all the way up (it's not playing yet).", ["b_vol"]),
        Step(-1, "Hit echo on A", "On the last beat of A's phrase, turn on A's echo.", ["a_echo"]),
        Step(0, "Cut A, drop B", "On the 1, cut A's fader and start B. A's echo trails off on its own.", ["a_vol", "b_play"]),
    ]
    return Technique("echo_out", "Echo out", "A echoes away on the last beat while B drops in", T, lanes, steps)


def drop_cut(n_bars: int = 1) -> Technique:
    T = n_bars * 4
    lanes = {"a_vol": [(0, 1.0), (0.1, 0.0)], "b_vol": [(0, 1.0)]}
    steps = [
        Step(-8, "Get B ready", "Cue B right on its drop with the fader up.", ["b_vol"]),
        Step(0, "Swap on the 1", "On A's phrase start, cut A and start B in the same instant. Works when both tracks are at full energy.", ["a_vol", "b_play"]),
    ]
    return Technique("drop_cut", "Drop cut", "Hard switch from drop to drop on the phrase", T, lanes, steps)


BUILDERS = {"bass_swap": bass_swap, "filter_sweep": filter_sweep, "echo_out": echo_out, "drop_cut": drop_cut}
TECHNIQUE_INFO = {k: {"id": k, "name": v(4).name, "tagline": v(4).tagline} for k, v in BUILDERS.items()}


def choose(cand: dict) -> Technique:
    """Pick the technique a DJ would reach for at this moment, and say why."""
    f = cand["features"]
    stretch = abs(cand["tempo_ratio"] - 1) * 100
    n_bars = cand["n_bars"]
    lift = cand["energy_b"] - cand["energy_a"]

    if stretch > 8:
        t = echo_out()
        t.reason = (f"The tempos are {stretch:.0f}% apart, too far to blend cleanly, so a quick echo out "
                    "hides the gap.")
    elif f["key"] < 0.45:
        if cand["energy_a"] > 0.8 and cand["energy_b"] > 0.8:
            t = drop_cut()
            t.reason = "The keys clash, so overlapping them would sound sour. Both sides are at full energy, so a clean cut on the phrase keeps the momentum."
        else:
            t = echo_out()
            t.reason = "The keys clash, so a long overlap would sound sour. An echo out lets A disappear without the melodies colliding."
    elif lift > 0.25 or cand["a_section"] in ("breakdown", "outro") and f["bass_room"] > 0.5:
        t = filter_sweep(n_bars)
        t.reason = "B brings much more energy than A's exit, so a filter sweep builds tension and lets B arrive as a release."
    else:
        t = bass_swap(n_bars)
        t.reason = (f"Keys and tempos line up ({cand['key_move'].lower()}), so you can blend for {n_bars} bars "
                    "and swap the basslines halfway through. This is the classic club transition.")
    return t


def build(technique_id: str, n_bars: int) -> Technique:
    fn = BUILDERS[technique_id]
    if technique_id in ("bass_swap", "filter_sweep"):
        return fn(n_bars)
    return fn()
