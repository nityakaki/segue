"""Offline renderer: performs a transition on two full-quality stereo tracks.

The mix runs on A's tempo grid. B is time-stretched (pitch preserved) so its
beats land on A's, then both channels go through the same signal chain a DJ
mixer has: 3-band EQ -> one-knob filter -> echo send -> equal-power fader.
Every control follows the technique's automation lanes, sample-accurately.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

import librosa
import numpy as np
from scipy.signal import butter, sosfilt, sosfiltfilt

from .. import config
from .analysis import TrackAnalysis
from .techniques import CONTROLS, Technique, eq_gain_db, fader_gain, sample

SR = config.RENDER_SR
TARGET_DB = -15.0
AUTOMATION_FPS = 30


@lru_cache(maxsize=8)
def load_stereo(path: str) -> np.ndarray:
    y, _ = librosa.load(path, sr=SR, mono=False)
    if y.ndim == 1:
        y = np.vstack([y, y])
    return y.astype(np.float32)


def _slice(y: np.ndarray, start_s: float, length_n: int) -> np.ndarray:
    """Cut [start, start+length) out of y, zero-padding outside the track."""
    out = np.zeros((2, length_n), dtype=np.float32)
    s = int(round(start_s * SR))
    lo, hi = max(s, 0), min(s + length_n, y.shape[1])
    if hi > lo:
        out[:, lo - s:hi - s] = y[:, lo:hi]
    return out


def _gain_for(an: TrackAnalysis) -> float:
    return float(10 ** ((TARGET_DB - an.loudness_db) / 20))


# ---------------------------------------------------------------- DSP blocks

_LOW = butter(4, 250, btype="low", fs=SR, output="sos")
_HIGH = butter(4, 4000, btype="high", fs=SR, output="sos")
_ECHO_HP = butter(2, 350, btype="high", fs=SR, output="sos")


def _eq(x: np.ndarray, low_v, mid_v, high_v) -> np.ndarray:
    lo = sosfiltfilt(_LOW, x, axis=-1)
    hi = sosfiltfilt(_HIGH, x, axis=-1)
    mid = x - lo - hi
    g = lambda v: (10 ** (eq_gain_db(v) / 20)).astype(np.float32)
    return lo * g(low_v) + mid * g(mid_v) + hi * g(high_v)


def _filter(x: np.ndarray, f: np.ndarray, block: int = 512) -> np.ndarray:
    """Time-varying one-knob filter, processed in short blocks with carried state."""
    if np.all(np.abs(f) < 0.03):
        return x
    out = x.copy()
    zi = None
    kind = None
    for s in range(0, x.shape[1], block):
        e = min(s + block, x.shape[1])
        v = float(f[s:e].mean())
        if abs(v) < 0.03:
            zi, kind = None, None
            continue
        if v < 0:
            cutoff = 20000 * (180 / 20000) ** min(-v, 1)
            k = "low"
        else:
            cutoff = 25 * (7000 / 25) ** min(v, 1)
            k = "high"
        sos = butter(2, cutoff, btype=k, fs=SR, output="sos")
        if zi is None or k != kind:
            zi = np.zeros((sos.shape[0], x.shape[0], 2))
        kind = k
        seg, zi = sosfilt(sos, x[:, s:e], axis=-1, zi=zi)
        wet = min(1.0, abs(v) * 6)
        out[:, s:e] = (1 - wet) * x[:, s:e] + wet * seg
    return out


def _echo(send: np.ndarray, delay_s: float, feedback: float = 0.55, taps: int = 12) -> np.ndarray:
    d = int(delay_s * SR)
    src = sosfiltfilt(_ECHO_HP, send, axis=-1)
    out = np.zeros((2, send.shape[1] + d * taps), dtype=np.float32)
    g = 0.7
    for k in range(1, taps + 1):
        out[:, k * d:k * d + send.shape[1]] += src * g
        g *= feedback
    return out[:, :send.shape[1]]


# ---------------------------------------------------------------- render

@dataclass
class RenderResult:
    audio: np.ndarray
    meta: dict


def render_transition(path_a: str, path_b: str, a: TrackAnalysis, b: TrackAnalysis,
                      cand: dict, tech: Technique, lead_bars: int = 8,
                      tail_s: float = 20.0) -> RenderResult:
    period = a.beat_period
    ratio = cand["tempo_ratio"]
    a_out, b_in = cand["a_out"], cand["b_in"]
    trans_s = tech.beats * period
    lead_s = min(lead_bars * 4 * period, a_out)
    b_left = (b.duration - b_in) / ratio
    tail_s = max(2.0, min(tail_s, b_left - trans_s - 0.5))
    total_s = lead_s + trans_s + tail_s
    N = int(total_s * SR)
    lead_n = int(lead_s * SR)

    ya, yb = load_stereo(path_a), load_stereo(path_b)

    # A: from (a_out - lead) for the whole timeline (muted by automation later)
    A = _slice(ya, a_out - lead_s, N) * _gain_for(a)

    # B: stretched to A's tempo, starts at beat 0
    need_src = (trans_s + tail_s) * ratio + 0.5
    b_src = _slice(yb, b_in, int(need_src * SR))
    if abs(ratio - 1) > 0.002:
        b_src = np.vstack([_stretch(ch, ratio) for ch in b_src])
    B = np.zeros((2, N), dtype=np.float32)
    m = min(N - lead_n, b_src.shape[1])
    B[:, lead_n:lead_n + m] = b_src[:, :m] * _gain_for(b)

    # Gain trim, like a DJ's trim knob: B's body should sit just under A's lead-in
    bar_n = int(4 * period * SR)
    trans_n = int(trans_s * SR)
    rms = lambda x: float(np.sqrt(np.mean(x ** 2)) + 1e-9)
    a_ref = A[:, max(0, lead_n - 4 * bar_n):lead_n]
    b_ref = B[:, lead_n:lead_n + trans_n + int(8 * SR)]
    if a_ref.size and b_ref.size:
        B *= float(np.clip(0.92 * rms(a_ref) / rms(b_ref), 0.5, 2.0))

    # Automation at control rate, then per sample
    t_ctrl = np.arange(0, total_s, 1 / 200)
    beats_ctrl = (t_ctrl - lead_s) / period
    t_samp = np.arange(N) / SR
    lanes = {c: np.interp(t_samp, t_ctrl, sample(tech.lanes, c, beats_ctrl)).astype(np.float32)
             for c in CONTROLS}

    A = _eq(A, lanes["a_low"], lanes["a_mid"], lanes["a_high"])
    B = _eq(B, lanes["b_low"], lanes["b_mid"], lanes["b_high"])
    A = _filter(A, lanes["a_filter"])
    B = _filter(B, lanes["b_filter"])
    echo = _echo(A * lanes["a_echo"], delay_s=0.75 * period) if lanes["a_echo"].any() else 0.0

    mix = A * fader_gain(lanes["a_vol"]) + echo + B * fader_gain(lanes["b_vol"])
    mix = np.tanh(mix * 1.1) / np.tanh(1.1)
    mix = mix / (np.abs(mix).max() + 1e-9) * 0.95

    # Automation + deck positions for the UI, at 30 fps
    t_ui = np.arange(0, total_s, 1 / AUTOMATION_FPS)
    beats_ui = (t_ui - lead_s) / period
    automation = {c: np.round(sample(tech.lanes, c, beats_ui), 3).tolist() for c in CONTROLS}
    meta = {
        "duration": round(total_s, 3), "lead": round(lead_s, 3), "transition": round(trans_s, 3),
        "tail": round(tail_s, 3), "beat_period": period, "tempo_ratio": ratio,
        "a_start": round(a_out - lead_s, 3), "b_start": b_in, "a_out": a_out, "b_in": b_in,
        "fps": AUTOMATION_FPS, "automation": automation, "technique": tech.to_dict(),
    }
    return RenderResult(mix.astype(np.float32), meta)


def render_crossfade(path_a: str, path_b: str, a: TrackAnalysis, b: TrackAnalysis,
                     fade_s: float = 10.0, lead_s: float = 14.0, tail_s: float = 20.0) -> RenderResult:
    """Baseline: what a music app's crossfade does. A's last 10 s fade into B's first 10 s,
    no beat matching, no EQ."""
    ya, yb = load_stereo(path_a), load_stereo(path_b)
    fade_s = min(fade_s, a.duration * 0.3, b.duration * 0.3)
    lead_s = min(lead_s, a.duration - fade_s)
    tail_s = min(tail_s, b.duration - fade_s)
    A = _slice(ya, a.duration - fade_s - lead_s, int((lead_s + fade_s) * SR)) * _gain_for(a)
    B = _slice(yb, 0, int((fade_s + tail_s) * SR)) * _gain_for(b)
    fn, ln = int(fade_s * SR), int(lead_s * SR)
    N = ln + B.shape[1]
    mix = np.zeros((2, N), dtype=np.float32)
    ramp = np.linspace(0, 1, fn, dtype=np.float32)
    mix[:, :ln + fn] += A[:, :ln + fn] * np.concatenate([np.ones(ln, np.float32), 1 - ramp])
    mix[:, ln:] += B * np.concatenate([ramp, np.ones(B.shape[1] - fn, np.float32)])
    mix = mix / (np.abs(mix).max() + 1e-9) * 0.95
    return RenderResult(mix, {"duration": round(N / SR, 3), "lead": lead_s, "transition": fade_s,
                              "tail": tail_s, "technique": {"id": "crossfade", "name": "Plain crossfade"}})


def _stretch(y: np.ndarray, rate: float) -> np.ndarray:
    import warnings
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        return librosa.effects.time_stretch(y, rate=rate).astype(np.float32)
