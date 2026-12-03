"""Track analysis: everything a DJ listens for before mixing a song.

Pipeline for one track
  1. Tempo + beat grid    onset envelope -> beat tracker -> fitted constant grid
  2. Downbeats            low-frequency onset strength at each beat position (mod 4)
  3. Bar features         chroma, timbre (MFCC), loudness, low/mid/high band energy
  4. Phrase grid          structural novelty (self-similarity) picks the 8-bar alignment
  5. Sections             each phrase labelled intro / build / drop / breakdown / groove / outro
  6. Key                  harmonic chroma vs 24 key profiles -> Camelot code + confidence
  7. Waveform             3-band colour waveform for the UI
"""

from __future__ import annotations

import base64
import math
from dataclasses import asdict, dataclass, field

import librosa
import numpy as np
from scipy.ndimage import uniform_filter1d

from .. import config
from . import harmony

BARS_PER_PHRASE = 8
LOW_HZ, HIGH_HZ = 250.0, 4000.0


@dataclass
class Section:
    label: str
    start: float
    end: float
    energy: float
    bar_index: int


@dataclass
class TrackAnalysis:
    duration: float
    bpm: float
    bpm_confidence: float
    beat_period: float
    grid_offset: float          # time of the first beat in the grid
    downbeat_phase: int         # which beat (0-3) of the grid is beat 1 of a bar
    beats: list[float]
    bars: list[float]
    phrases: list[float]
    phrase_bar_offset: int
    key: str
    camelot: str
    key_confidence: float
    loudness_db: float
    bar_energy: list[float]
    bar_low: list[float]
    bar_mid: list[float]
    bar_high: list[float]
    bar_novelty: list[float]
    sections: list[Section] = field(default_factory=list)
    is_preview: bool = False
    waveform: dict = field(default_factory=dict)

    def to_dict(self, include_waveform: bool = True) -> dict:
        d = asdict(self)
        if not include_waveform:
            d.pop("waveform", None)
        return d

    @classmethod
    def from_dict(cls, d: dict) -> "TrackAnalysis":
        d = dict(d)
        d["sections"] = [Section(**s) for s in d.get("sections", [])]
        return cls(**d)

    # --- helpers used by the scorer and renderer ---
    def bar_index_at(self, t: float) -> int:
        return int(np.clip(np.searchsorted(self.bars, t + 1e-3) - 1, 0, len(self.bars) - 1))

    def window_mean(self, values: list[float], t: float, n_bars: int) -> float:
        i = self.bar_index_at(t)
        seg = np.asarray(values[i:i + max(1, n_bars)], dtype=float)
        return float(seg.mean()) if seg.size else 0.0

    def section_at(self, t: float) -> Section | None:
        for s in self.sections:
            if s.start - 1e-3 <= t < s.end:
                return s
        return self.sections[-1] if self.sections else None


# ---------------------------------------------------------------- tempo / grid

def _fold_bpm(bpm: float) -> float:
    while bpm < 78:
        bpm *= 2
    while bpm > 175:
        bpm /= 2
    return bpm


def _beat_grid(y: np.ndarray, sr: int, onset_env: np.ndarray, hop: int):
    """Track beats, then fit a constant-tempo grid to them (what DJ software shows)."""
    tempo, beat_frames = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr, hop_length=hop)
    beat_times = librosa.frames_to_time(beat_frames, sr=sr, hop_length=hop)
    duration = len(y) / sr
    if len(beat_times) < 8:
        bpm = _fold_bpm(float(np.atleast_1d(tempo)[0]) or 120.0)
        period = 60.0 / bpm
        return bpm, 0.3, period, 0.0, np.arange(0, duration, period)

    ibi = np.diff(beat_times)
    period = float(np.median(ibi))
    bpm_raw = 60.0 / period
    bpm = _fold_bpm(bpm_raw)
    period = 60.0 / bpm
    # Confidence: how steady the tracked beats are
    jitter = float(np.std(ibi / np.median(ibi)))
    confidence = float(np.clip(1.0 - jitter * 4, 0.05, 1.0))

    # Least-squares phase fit of the constant grid to the tracked beats
    k = np.round((beat_times - beat_times[0]) / period)
    A = np.vstack([np.ones_like(k), k]).T
    (offset, fitted_period), *_ = np.linalg.lstsq(A, beat_times, rcond=None)
    if abs(fitted_period - period) / period < 0.02:
        period = float(fitted_period)
        bpm = 60.0 / period
    offset = float(offset) % period
    grid = np.arange(offset, duration - 1e-3, period)
    return round(bpm, 2), round(confidence, 2), period, offset, grid


def _downbeat_phase(y: np.ndarray, sr: int, grid: np.ndarray) -> int:
    """Beat 1 of the bar is usually where the kick and bass land hardest."""
    y_low = librosa.effects.preemphasis(y, coef=-0.97)  # de-emphasis keeps the low end
    env = librosa.onset.onset_strength(y=y_low, sr=sr, fmax=300, n_mels=32)
    frames = np.clip(librosa.time_to_frames(grid, sr=sr), 0, len(env) - 1)
    strength = env[frames]
    scores = [strength[p::4].mean() - 0.5 * strength[(p + 2) % 4::4].mean()
              if len(strength[p::4]) else 0 for p in range(4)]
    return int(np.argmax(scores))


# ---------------------------------------------------------------- bar features

def _band_energies(S: np.ndarray, freqs: np.ndarray):
    low = S[freqs < LOW_HZ].sum(axis=0)
    mid = S[(freqs >= LOW_HZ) & (freqs < HIGH_HZ)].sum(axis=0)
    high = S[freqs >= HIGH_HZ].sum(axis=0)
    return low, mid, high


def _per_bar(values: np.ndarray, frame_times: np.ndarray, bars: np.ndarray, end: float):
    out = []
    edges = list(bars) + [end]
    for i in range(len(bars)):
        m = (frame_times >= edges[i]) & (frame_times < edges[i + 1])
        out.append(values[..., m].mean(axis=-1) if m.any() else np.zeros(values.shape[:-1]))
    return np.array(out)


def _norm(x: np.ndarray) -> np.ndarray:
    x = np.asarray(x, dtype=float)
    hi = np.percentile(x, 98) if x.size else 1.0
    return np.clip(x / (hi + 1e-9), 0, 1)


def _novelty(features: np.ndarray, half: int = 4) -> np.ndarray:
    """Foote novelty: slide a checkerboard kernel along the bar self-similarity matrix.

    Peaks mark bars where the music changes character (a new section starts).
    """
    f = features - features.mean(axis=0)
    f = f / (np.linalg.norm(f, axis=1, keepdims=True) + 1e-9)
    ssm = f @ f.T
    n = len(ssm)
    sign = np.ones((2 * half, 2 * half))
    sign[:half, half:] = -1
    sign[half:, :half] = -1
    g = np.outer(np.hanning(2 * half + 2)[1:-1], np.hanning(2 * half + 2)[1:-1])
    kernel = sign * g
    padded = np.pad(ssm, half, mode="edge")
    nov = np.array([(padded[i:i + 2 * half, i:i + 2 * half] * kernel).sum() for i in range(n)])
    nov = np.maximum(nov, 0)
    return nov / (nov.max() + 1e-9)


def _phrase_offset(novelty: np.ndarray, n_bars: int) -> int:
    """Pick the 8-bar alignment whose phrase starts coincide with the biggest changes."""
    if n_bars < BARS_PER_PHRASE * 2:
        return 0
    scores = []
    for k in range(BARS_PER_PHRASE):
        idx = np.arange(k, n_bars, BARS_PER_PHRASE)
        bonus = 0.04 if k == 0 else 0.0   # songs usually start on a phrase
        scores.append(novelty[idx].mean() + bonus)
    return int(np.argmax(scores))


def _label_sections(phrase_starts_idx, bars, duration, energy, low) -> list[Section]:
    sections = []
    n = len(phrase_starts_idx)
    mean_e = [float(energy[i:j].mean()) for i, j in
              zip(phrase_starts_idx, list(phrase_starts_idx[1:]) + [len(bars)])]
    mean_low = [float(low[i:j].mean()) for i, j in
                zip(phrase_starts_idx, list(phrase_starts_idx[1:]) + [len(bars)])]
    peak = max(mean_e) if mean_e else 1.0
    for k, i in enumerate(phrase_starts_idx):
        start = float(bars[i])
        end = float(bars[phrase_starts_idx[k + 1]]) if k + 1 < n else duration
        e = mean_e[k] / (peak + 1e-9)
        nxt = mean_e[k + 1] / (peak + 1e-9) if k + 1 < n else e
        if k == 0 and e < 0.75:
            label = "intro"
        elif k == n - 1 and e < 0.8:
            label = "outro"
        elif e >= 0.86 and mean_low[k] > 0.45:
            label = "drop"
        elif e < 0.55:
            label = "breakdown"
        elif nxt - e > 0.12:
            label = "build"
        else:
            label = "groove"
        sections.append(Section(label, round(start, 3), round(end, 3), round(e, 3), int(i)))
    return sections


# ---------------------------------------------------------------- waveform

def _waveform(S: np.ndarray, freqs: np.ndarray, y: np.ndarray, hop: int, sr: int) -> dict:
    low, mid, high = _band_energies(S, freqs)
    peak = librosa.feature.rms(y=y, frame_length=hop * 2, hop_length=hop, center=True)[0]
    n = min(len(low), len(peak))

    def enc(x):
        x = np.sqrt(_norm(x[:n]))
        return base64.b64encode((x * 255).astype(np.uint8).tobytes()).decode()

    return {"fps": sr / hop, "length": int(n), "low": enc(low), "mid": enc(mid),
            "high": enc(high), "peak": enc(peak)}


# ---------------------------------------------------------------- main entry

def analyze_audio(y: np.ndarray, sr: int = config.ANALYSIS_SR) -> TrackAnalysis:
    duration = len(y) / sr
    hop = 512
    onset_env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop, aggregate=np.median)
    bpm, bpm_conf, period, offset, grid = _beat_grid(y, sr, onset_env, hop)

    phase = _downbeat_phase(y, sr, grid)
    bars = grid[phase::4]
    if len(bars) == 0:
        bars = np.array([0.0])

    # Spectral features
    wf_hop = int(round(sr / config.WAVEFORM_FPS))
    S = np.abs(librosa.stft(y, n_fft=2048, hop_length=wf_hop))
    freqs = librosa.fft_frequencies(sr=sr, n_fft=2048)
    frame_times = librosa.frames_to_time(np.arange(S.shape[1]), sr=sr, hop_length=wf_hop)
    low, mid, high = _band_energies(S, freqs)
    rms = np.sqrt((S ** 2).mean(axis=0))

    y_harm = librosa.effects.harmonic(y, margin=3)
    chroma = librosa.feature.chroma_cqt(y=y_harm, sr=sr, hop_length=hop)
    mfcc = librosa.feature.mfcc(y=y, sr=sr, n_mfcc=13, hop_length=hop)
    feat_times = librosa.frames_to_time(np.arange(chroma.shape[1]), sr=sr, hop_length=hop)

    bar_rms = _per_bar(rms, frame_times, bars, duration)
    bar_low = _per_bar(low, frame_times, bars, duration)
    bar_mid = _per_bar(mid, frame_times, bars, duration)
    bar_high = _per_bar(high, frame_times, bars, duration)
    bar_chroma = _per_bar(chroma, feat_times, bars, duration)
    bar_mfcc = _per_bar(mfcc, feat_times, bars, duration)

    energy = _norm(uniform_filter1d(bar_rms, 1))
    lo_n, mid_n, hi_n = _norm(bar_low), _norm(bar_mid), _norm(bar_high)

    feats = np.hstack([bar_chroma, (bar_mfcc - bar_mfcc.mean(0)) / (bar_mfcc.std(0) + 1e-9) * 0.5,
                       np.c_[energy * 2, lo_n, hi_n]])
    novelty = _novelty(feats) if len(bars) > 8 else np.zeros(len(bars))
    p_off = _phrase_offset(novelty, len(bars))
    phrase_idx = list(range(p_off, len(bars), BARS_PER_PHRASE))
    if p_off > 0:
        phrase_idx = [0] + phrase_idx   # the song start is always a usable boundary
    phrases = [float(bars[i]) for i in phrase_idx]
    sections = _label_sections(phrase_idx, bars, duration, energy, lo_n)

    key = harmony.detect_key(chroma.mean(axis=1))
    loud = 20 * math.log10(float(np.sqrt(np.mean(y ** 2))) + 1e-9)

    return TrackAnalysis(
        duration=round(duration, 3), bpm=bpm, bpm_confidence=bpm_conf,
        beat_period=period, grid_offset=offset, downbeat_phase=phase,
        beats=[round(float(t), 4) for t in grid],
        bars=[round(float(t), 4) for t in bars],
        phrases=[round(t, 4) for t in phrases], phrase_bar_offset=p_off,
        key=key["key"], camelot=key["camelot"], key_confidence=key["key_confidence"],
        loudness_db=round(loud, 2),
        bar_energy=[round(float(v), 3) for v in energy],
        bar_low=[round(float(v), 3) for v in lo_n],
        bar_mid=[round(float(v), 3) for v in mid_n],
        bar_high=[round(float(v), 3) for v in hi_n],
        bar_novelty=[round(float(v), 3) for v in novelty],
        sections=sections, is_preview=duration < 45,
        waveform=_waveform(S, freqs, y, wf_hop, sr),
    )


def analyze_file(path: str) -> TrackAnalysis:
    y, sr = librosa.load(path, sr=config.ANALYSIS_SR, mono=True)
    return analyze_audio(y, sr)
