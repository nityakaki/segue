"""Key detection profiles and Camelot wheel logic."""

from __future__ import annotations

import numpy as np

NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]

# Krumhansl-Kessler probe-tone profiles, plus Temperley's corpus-derived
# profiles. Averaging the two correlations is more robust on pop/dance mixes
# than either alone.
KK_MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
KK_MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
TEMPERLEY_MAJOR = np.array([5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0])
TEMPERLEY_MINOR = np.array([5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0])

CAMELOT_MAJOR = {"C": "8B", "G": "9B", "D": "10B", "A": "11B", "E": "12B", "B": "1B",
                 "F#": "2B", "C#": "3B", "G#": "4B", "D#": "5B", "A#": "6B", "F": "7B"}
CAMELOT_MINOR = {"A": "8A", "E": "9A", "B": "10A", "F#": "11A", "C#": "12A", "G#": "1A",
                 "D#": "2A", "A#": "3A", "F": "4A", "C": "5A", "G": "6A", "D": "7A"}
DISPLAY_NAME = {"C#": "D♭", "D#": "E♭", "F#": "F♯", "G#": "A♭", "A#": "B♭"}


def detect_key(chroma_mean: np.ndarray) -> dict:
    """Correlate an averaged chromagram with all 24 key profiles.

    Returns the best key, its Camelot code, and a confidence in [0, 1] built
    from how far the winner is ahead of the runner-up.
    """
    scores = []
    for i, note in enumerate(NOTES):
        for mode, profiles in (("major", (KK_MAJOR, TEMPERLEY_MAJOR)),
                               ("minor", (KK_MINOR, TEMPERLEY_MINOR))):
            r = np.mean([np.corrcoef(chroma_mean, np.roll(p, i))[0, 1] for p in profiles])
            scores.append((float(r), note, mode))
    scores.sort(reverse=True)
    (best, note, mode), (second, *_) = scores[0], scores[1]
    confidence = float(np.clip((best - second) * 6 + max(best, 0) * 0.5, 0, 1))
    camelot = (CAMELOT_MAJOR if mode == "major" else CAMELOT_MINOR)[note]
    pretty = DISPLAY_NAME.get(note, note) + (" major" if mode == "major" else " minor")
    return {"key": pretty, "camelot": camelot, "key_confidence": round(confidence, 2)}


def parse(code: str) -> tuple[int, str]:
    return int(code[:-1]), code[-1].upper()


def compatibility(code_a: str, code_b: str) -> tuple[float, str]:
    """Harmonic compatibility on the Camelot wheel, with the DJ name for the move."""
    na, la = parse(code_a)
    nb, lb = parse(code_b)
    step = (nb - na) % 12
    dist = min(step, 12 - step)
    if dist == 0 and la == lb:
        return 1.0, "Same key"
    if dist == 1 and la == lb:
        return 0.9, "Adjacent key (+1)" if step == 1 else "Adjacent key (−1)"
    if dist == 0:
        return 0.85, "Relative major/minor"
    if (la, lb, step) in (("B", "A", 9), ("A", "B", 3)):
        return 0.6, "Parallel major/minor"
    if step == 7 and la == lb:
        return 0.7, "Energy boost (+7)"
    if dist == 2 and la == lb:
        return 0.55, "Two steps away"
    if dist == 1:
        return 0.5, "Diagonal move"
    if dist == 3 and la != lb:
        return 0.4, "Mood shift"
    return 0.15, "Key clash"
