"""Build training data for Segue's models.

    python -m segue.ml.datasets pairs --mixes 600     # real-DJ transition pairs
    python -m segue.ml.datasets cues                  # EDM-CUE cue-point table

Pair pipeline: DJ Mix Dataset tracklists -> look each track up on Deezer ->
download its 30 s preview -> extract audio features -> write a table of
(track A, track B) pairs that real DJs played back to back.
"""

from __future__ import annotations

import argparse
import json
import random
import re
import time
import warnings
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

import numpy as np
import pandas as pd

from .. import config

DS = config.DATA_DIR / "datasets"
PREVIEWS = DS / "previews"
LOOKUP_CACHE = DS / "deezer_lookup.json"
FEATURES_PATH = DS / "track_features.parquet"
PAIRS_PATH = DS / "pairs.parquet"
CUES_PATH = DS / "cue_bars.parquet"


# ------------------------------------------------------------------ tracklists

def _clean(title: str) -> tuple[str, str] | None:
    t = re.sub(r"^\[[^\]]*\]\s*", "", title).strip()
    t = t.lstrip("+ ").strip()
    t = re.sub(r"\s*\[[^\]]*\]\s*$", "", t)          # label / catalogue number
    if " - " not in t:
        return None
    artist, name = t.split(" - ", 1)
    name = re.sub(r"\s*\((original mix|original|extended mix|extended)\)", "", name, flags=re.I)
    return artist.strip(), name.strip()


def real_transitions(n_mixes: int, seed: int = 7) -> list[dict]:
    mixes = json.loads((DS / "djmix-dataset.json").read_text())
    mixes = [m for m in mixes if m["title"][:4].isdigit() and int(m["title"][:4]) >= 2012]
    random.Random(seed).shuffle(mixes)
    out = []
    for m in mixes[:n_mixes]:
        tl = [_clean(t["title"]) for t in m["tracklist"]]
        for i in range(len(tl) - 1):
            if tl[i] and tl[i + 1]:
                out.append({"mix": m["id"], "a": tl[i], "b": tl[i + 1]})
    return out


# ------------------------------------------------------------------ deezer

class Deezer:
    """Polite Deezer client: stays under the public 50 requests / 5 s limit."""

    def __init__(self):
        import httpx
        self.c = httpx.Client(timeout=15, headers={"User-Agent": "Segue-research/1.0"})
        self.last = 0.0
        self.cache = json.loads(LOOKUP_CACHE.read_text()) if LOOKUP_CACHE.exists() else {}

    def _get(self, url, **params):
        wait = 0.13 - (time.time() - self.last)
        if wait > 0:
            time.sleep(wait)
        self.last = time.time()
        r = self.c.get(url, params=params) if params else self.c.get(url)
        r.raise_for_status()
        return r

    def lookup(self, artist: str, title: str) -> dict | None:
        key = f"{artist.lower()}|{title.lower()}"
        if key in self.cache:
            return self.cache[key]
        hit = None
        try:
            for q in (f'artist:"{artist}" track:"{title}"', f"{artist} {title}"):
                data = self._get("https://api.deezer.com/search", q=q, limit=3).json().get("data", [])
                if data:
                    d = data[0]
                    hit = {"id": d["id"], "preview": d.get("preview"), "deezer_bpm": d.get("bpm")}
                    break
        except Exception:  # noqa: BLE001
            return None
        self.cache[key] = hit
        return hit

    def download(self, hit: dict) -> Path | None:
        p = PREVIEWS / f"{hit['id']}.mp3"
        if p.exists() and p.stat().st_size > 10_000:
            return p
        if not hit.get("preview"):
            return None
        try:
            p.write_bytes(self._get(hit["preview"]).content)
            return p
        except Exception:  # noqa: BLE001
            return None

    def save(self):
        LOOKUP_CACHE.write_text(json.dumps(self.cache))


# ------------------------------------------------------------------ audio features

def track_features(path: str, offset: float = 0.0, duration: float | None = None) -> dict | None:
    """Compact descriptor of one preview: tempo, key, loudness, timbre, rhythm, harmony."""
    warnings.filterwarnings("ignore")
    import librosa

    from ..engine import harmony
    try:
        y, sr = librosa.load(path, sr=22050, mono=True, offset=offset, duration=duration)
        if len(y) < sr * 10:
            return None
        onset = librosa.onset.onset_strength(y=y, sr=sr)
        tempo, beats = librosa.beat.beat_track(onset_envelope=onset, sr=sr)
        bpm = float(np.atleast_1d(tempo)[0])
        while bpm < 78:
            bpm *= 2
        while bpm > 175:
            bpm /= 2
        chroma = librosa.feature.chroma_cqt(y=librosa.effects.harmonic(y, margin=3), sr=sr).mean(axis=1)
        key = harmony.detect_key(chroma)
        S = np.abs(librosa.stft(y, n_fft=2048, hop_length=512))
        freqs = librosa.fft_frequencies(sr=sr, n_fft=2048)
        total = S.sum() + 1e-9
        mfcc = librosa.feature.mfcc(y=y, sr=sr, n_mfcc=13).mean(axis=1)
        rms = librosa.feature.rms(y=y)[0]
        return {
            "bpm": bpm, "camelot": key["camelot"], "key_conf": key["key_confidence"],
            "loudness": float(20 * np.log10(np.sqrt(np.mean(y ** 2)) + 1e-9)),
            "dynamics": float(np.std(20 * np.log10(rms + 1e-6))),
            "low_ratio": float(S[freqs < 250].sum() / total),
            "high_ratio": float(S[freqs > 4000].sum() / total),
            "centroid": float(librosa.feature.spectral_centroid(S=S, sr=sr).mean()),
            "onset_rate": float(len(librosa.onset.onset_detect(onset_envelope=onset, sr=sr)) / (len(y) / sr)),
            "pulse_clarity": float(onset.std() / (onset.mean() + 1e-9)),
            **{f"mfcc{i}": float(v) for i, v in enumerate(mfcc)},
            **{f"chroma{i}": float(v) for i, v in enumerate(chroma / (chroma.sum() + 1e-9))},
        }
    except Exception:  # noqa: BLE001
        return None


def build_pairs(n_mixes: int, workers: int = 6) -> None:
    PREVIEWS.mkdir(parents=True, exist_ok=True)
    trans = real_transitions(n_mixes)
    tracks = sorted({t for tr in trans for t in (tr["a"], tr["b"])})
    print(f"{len(trans)} real transitions from {n_mixes} mixes, {len(tracks)} unique tracks")

    dz = Deezer()
    ids: dict[tuple, int] = {}
    for i, (artist, title) in enumerate(tracks):
        hit = dz.lookup(artist, title)
        if hit and dz.download(hit):
            ids[(artist, title)] = hit["id"]
        if i % 100 == 0:
            dz.save()
            print(f"  lookup {i}/{len(tracks)}  found {len(ids)}", flush=True)
    dz.save()

    feats = pd.read_parquet(FEATURES_PATH) if FEATURES_PATH.exists() else pd.DataFrame()
    done = set(feats["deezer_id"]) if len(feats) else set()
    todo = sorted({v for v in ids.values() if v not in done})
    print(f"extracting features for {len(todo)} previews", flush=True)
    rows = []
    with ProcessPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(track_features, str(PREVIEWS / f"{d}.mp3")): d for d in todo}
        for k, f in enumerate(as_completed(futs)):
            r = f.result()
            if r:
                rows.append({"deezer_id": futs[f], **r})
            if k % 100 == 0:
                print(f"  features {k}/{len(todo)}", flush=True)
    if rows:
        feats = pd.concat([feats, pd.DataFrame(rows)], ignore_index=True)
    feats.to_parquet(FEATURES_PATH)

    have = set(feats["deezer_id"])
    pairs = [{"mix": t["mix"], "a": ids[t["a"]], "b": ids[t["b"]]} for t in trans
             if t["a"] in ids and t["b"] in ids and ids[t["a"]] in have and ids[t["b"]] in have
             and ids[t["a"]] != ids[t["b"]]]
    pd.DataFrame(pairs).to_parquet(PAIRS_PATH)
    print(f"done: {len(pairs)} usable real transitions, {len(feats)} tracks with features")


# ------------------------------------------------------------------ EDM-CUE

def build_cues() -> None:
    """One row per bar of every EDM-CUE track; label = a DJ put a cue on that bar."""
    rows = []
    for split in ("train", "valid", "test"):
        df = pd.read_parquet(DS / f"edm-cue-{split}.parquet")
        for _, t in df.iterrows():
            g = t["beat_grid"]
            if g["time_sig"] != "4/4" or not g["bpm"]:
                continue
            beat = 60.0 / g["bpm"]
            # first downbeat: init_beat says which beat of the bar start_pos is
            first_db = g["start_pos"] + ((5 - int(g["init_beat"])) % 4) * beat
            bar_len = 4 * beat
            n_bars = int((t["duration"] - first_db) / bar_len)
            if n_bars < 16:
                continue
            cues = np.asarray(t["cue_pts"], dtype=float)
            bars = first_db + np.arange(n_bars) * bar_len
            label = np.array([np.any(np.abs(cues - b) < beat * 0.6) for b in bars])
            for i in range(n_bars):
                rows.append({"split": split, "track": int(t["id"]), "bar": i, "n_bars": n_bars,
                             "bpm": float(g["bpm"]), "cue": bool(label[i])})
    df = pd.DataFrame(rows)
    df.to_parquet(CUES_PATH)
    print(f"{len(df)} bars from {df['track'].nunique()} tracks, {df['cue'].sum()} cue bars")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["pairs", "cues"])
    ap.add_argument("--mixes", type=int, default=600)
    ap.add_argument("--workers", type=int, default=6)
    args = ap.parse_args()
    build_pairs(args.mixes, args.workers) if args.what == "pairs" else build_cues()
