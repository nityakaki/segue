"""Turn two analysed tracks into every plausible transition moment.

A candidate is (exit point in A, entry point in B), both on a phrase boundary.
Each candidate is described by ten features in [0, 1] (higher = better for
mixing), which the ranker turns into a score and a plain-English reason.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np

from . import harmony
from .analysis import TrackAnalysis

# name -> (label shown in the UI, what it means for a learner)
FEATURES: dict[str, tuple[str, str]] = {
    "energy_match": ("Energy match", "The part you leave in A feels as intense as the part you enter in B."),
    "energy_flow": ("Energy flow", "B lifts the room slightly instead of letting it drop."),
    "key": ("Harmonic fit", "The two keys sit next to each other on the Camelot wheel, so melodies don't clash."),
    "tempo": ("Tempo fit", "B only needs a small speed change to lock to A's tempo."),
    "exit_position": ("Exit timing", "You leave A late, in its outro, instead of cutting it off mid-song."),
    "entry_position": ("Entry timing", "You enter B early, so the crowd hears most of it."),
    "exit_section": ("Exit section", "A is in a section built for mixing out (outro or breakdown)."),
    "entry_section": ("Entry section", "B starts from a section built for mixing in (intro or build)."),
    "bass_room": ("Bass room", "The two basslines won't fight each other during the blend."),
    "vocal_room": ("Vocal room", "Leads and vocals won't pile on top of each other."),
    "dj_exit": ("Pro exit point", "Professional DJs put cue points on bars like this one (learned from 21k real cues)."),
    "dj_entry": ("Pro entry point", "Professional DJs start tracks from bars like this one (learned from 21k real cues)."),
    "dj_pair": ("Crowd-tested pair", "Tracks that sound like these two get played back to back in real DJ sets (learned from real mixes)."),
}
FEATURE_NAMES = list(FEATURES)

EXIT_SECTION_SCORE = {"outro": 1.0, "breakdown": 0.85, "groove": 0.7, "drop": 0.5, "build": 0.3, "intro": 0.15}
ENTRY_SECTION_SCORE = {"intro": 1.0, "build": 0.85, "breakdown": 0.7, "groove": 0.6, "drop": 0.45, "outro": 0.0}


@dataclass
class Candidate:
    id: str
    a_out: float              # seconds into A where B comes in
    b_in: float               # seconds into B that lines up with a_out
    n_bars: int               # length of the blend in bars
    a_section: str
    b_section: str
    energy_a: float
    energy_b: float
    tempo_ratio: float        # playback rate applied to B to match A
    key_move: str
    features: dict

    def vector(self) -> np.ndarray:
        return np.array([self.features[n] for n in FEATURE_NAMES], dtype=float)

    def to_dict(self) -> dict:
        return asdict(self)


def tempo_ratio(bpm_a: float, bpm_b: float) -> float:
    """Playback rate for B so its beats land on A's, folded for half/double-time."""
    r = bpm_a / bpm_b
    while r > 1.42:
        r /= 2
    while r < 0.7:
        r *= 2
    return r


def _boundaries(t: TrackAnalysis) -> list[float]:
    """Phrase starts; on short previews also the 4-bar points between them."""
    if not t.is_preview:
        return list(t.phrases)
    return [b for i, b in enumerate(t.bars) if (i - t.phrase_bar_offset) % 4 == 0]


def generate(a: TrackAnalysis, b: TrackAnalysis, cue_a=None, cue_b=None,
             pair_p: float | None = None) -> list[Candidate]:
    """cue_a / cue_b: per-bar cue probabilities from the cue model (optional).
    pair_p: pair-model probability that a DJ would play B after A (optional)."""
    ratio = tempo_ratio(a.bpm, b.bpm)
    stretch = abs(ratio - 1) * 100
    key_score, key_move = harmony.compatibility(a.camelot, b.camelot)
    bar_a = 4 * a.beat_period
    bar_b = 4 * b.beat_period

    preview = a.is_preview or b.is_preview
    bar_options = (8, 4) if preview else (16, 8)

    out: list[Candidate] = []
    for t_out in _boundaries(a):
        if t_out < a.duration * (0.3 if preview else 0.4):
            continue
        for t_in in _boundaries(b):
            if t_in > b.duration * (0.6 if preview else 0.45):
                continue
            n_bars = next((n for n in bar_options
                           if t_out + n * bar_a <= a.duration - 0.25
                           and t_in + n * bar_b + (6 if preview else 20) <= b.duration), None)
            if n_bars is None:
                continue
            e_a = a.window_mean(a.bar_energy, t_out, n_bars)
            e_b = b.window_mean(b.bar_energy, t_in, n_bars)
            e_b_after = b.window_mean(b.bar_energy, t_in + n_bars * bar_b, 8)
            lift = e_b_after - e_a
            sec_a = a.section_at(t_out)
            sec_b = b.section_at(t_in)
            low_a = a.window_mean(a.bar_low, t_out, n_bars)
            low_b = b.window_mean(b.bar_low, t_in, n_bars)
            mid_a = a.window_mean(a.bar_mid, t_out, n_bars)
            mid_b = b.window_mean(b.bar_mid, t_in, n_bars)

            f = {
                "energy_match": 1 - abs(e_a - e_b),
                "energy_flow": 1 - min(abs(lift - 0.08) / 0.6, 1),
                "key": key_score,
                "tempo": float(np.clip(1 - stretch / 10, 0, 1)),
                "exit_position": float(np.clip((t_out / a.duration - 0.35) / 0.55, 0, 1)),
                "entry_position": float(np.clip(1 - t_in / (b.duration * 0.5), 0, 1)),
                "exit_section": EXIT_SECTION_SCORE.get(sec_a.label if sec_a else "", 0.5),
                "entry_section": ENTRY_SECTION_SCORE.get(sec_b.label if sec_b else "", 0.5),
                "bass_room": 1 - min(low_a, low_b),
                "vocal_room": 1 - min(mid_a, mid_b),
                "dj_exit": float(cue_a[a.bar_index_at(t_out)]) if cue_a is not None else 0.5,
                "dj_entry": float(cue_b[b.bar_index_at(t_in)]) if cue_b is not None else 0.5,
                "dj_pair": pair_p if pair_p is not None else 0.5,
            }
            out.append(Candidate(
                id=f"{t_out:.2f}-{t_in:.2f}", a_out=round(t_out, 3), b_in=round(t_in, 3),
                n_bars=n_bars, a_section=sec_a.label if sec_a else "?",
                b_section=sec_b.label if sec_b else "?",
                energy_a=round(e_a, 3), energy_b=round(e_b, 3),
                tempo_ratio=round(ratio, 5), key_move=key_move,
                features={k: round(float(v), 3) for k, v in f.items()},
            ))
    return out
