"""The track library: importing audio, background analysis, cached results."""

from __future__ import annotations

import hashlib
import json
import logging
import re
import shutil
import threading
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

from .. import config
from ..engine.analysis import TrackAnalysis, analyze_file
from . import db

log = logging.getLogger("segue.library")
NATIVE_EXT = {".mp3", ".wav", ".flac", ".ogg", ".aif", ".aiff"}
CONVERT_EXT = {".m4a", ".aac", ".mp4", ".alac", ".wma", ".opus", ".webm", ".caf", ".m4b", ".3gp", ".amr"}
AUDIO_EXT = NATIVE_EXT | CONVERT_EXT


def convert_to_flac(src: Path) -> Path:
    """Decode any format ffmpeg understands into FLAC (lossless) for analysis and mixing."""
    import subprocess

    import imageio_ffmpeg
    dest = src.with_suffix(".flac")
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-i", str(src),
                    "-vn", "-ac", "2", "-ar", "44100", str(dest)], check=True, timeout=300)
    return dest

_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="analysis")
_inflight: set[str] = set()
_inflight_lock = threading.Lock()


def _hash_file(path: Path) -> str:
    h = hashlib.sha1()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()[:16]


def _title_from_name(name: str) -> tuple[str, str | None]:
    stem = Path(name).stem
    stem = re.sub(r"[_]+", " ", stem).strip()
    if " - " in stem:
        artist, title = stem.split(" - ", 1)
        return title.strip(), artist.strip()
    return stem.title() if stem.islower() else stem, None


def cache_path(track_id: str) -> Path:
    return config.CACHE_DIR / f"{track_id}.json"


# ------------------------------------------------------------------ queries

def list_tracks() -> list[dict]:
    return db.query("SELECT * FROM tracks ORDER BY created_at DESC")


def get_track(track_id: str) -> dict | None:
    return db.one("SELECT * FROM tracks WHERE id = ?", (track_id,))


@lru_cache(maxsize=64)
def _load_analysis(track_id: str, mtime: float) -> TrackAnalysis:
    return TrackAnalysis.from_dict(json.loads(cache_path(track_id).read_text()))


def get_analysis(track_id: str) -> TrackAnalysis | None:
    p = cache_path(track_id)
    if not p.exists():
        return None
    return _load_analysis(track_id, p.stat().st_mtime)


# ------------------------------------------------------------------ import

def add_file(src: Path, *, source: str, title: str | None = None, artist: str | None = None,
             album: str | None = None, artwork: str | None = None, source_id: str | None = None,
             move: bool = False) -> dict:
    if src.suffix.lower() not in NATIVE_EXT:
        converted = convert_to_flac(src)
        if move:
            src.unlink(missing_ok=True)
        src, move = converted, True
    track_id = _hash_file(src)
    existing = get_track(track_id)
    if existing:
        if move:
            src.unlink(missing_ok=True)
        return existing
    dest = config.LIBRARY_DIR / f"{track_id}{src.suffix.lower()}"
    if src.resolve() != dest.resolve():
        (shutil.move if move else shutil.copyfile)(str(src), str(dest))
    guess_title, guess_artist = _title_from_name(src.name)
    with db.tx() as c:
        c.execute(
            "INSERT INTO tracks (id, title, artist, album, artwork, source, source_id, path, status, created_at)"
            " VALUES (?,?,?,?,?,?,?,?,?,?)",
            (track_id, title or guess_title, artist or guess_artist, album, artwork, source, source_id,
             str(dest), "queued", db.now()))
    schedule(track_id)
    return get_track(track_id)


def schedule(track_id: str) -> None:
    with _inflight_lock:
        if track_id in _inflight:
            return
        _inflight.add(track_id)
    _pool.submit(_analyze_job, track_id)


def _analyze_job(track_id: str) -> None:
    try:
        t = get_track(track_id)
        if not t:
            return
        with db.tx() as c:
            c.execute("UPDATE tracks SET status='analyzing', error=NULL WHERE id=?", (track_id,))
        an = analyze_file(t["path"])
        cache_path(track_id).write_text(json.dumps(an.to_dict()))
        _write_descriptor(track_id, t["path"], an.duration)
        mean_energy = sum(an.bar_energy) / max(1, len(an.bar_energy))
        with db.tx() as c:
            c.execute("UPDATE tracks SET status='ready', duration=?, bpm=?, key=?, camelot=?, energy=?,"
                      " is_preview=? WHERE id=?",
                      (an.duration, an.bpm, an.key, an.camelot, round(mean_energy, 3),
                       int(an.is_preview), track_id))
        log.info("analysed %s: %.1f BPM %s", track_id, an.bpm, an.camelot)
    except Exception as e:  # noqa: BLE001 - surface any decode/analysis failure to the UI
        log.exception("analysis failed for %s", track_id)
        with db.tx() as c:
            c.execute("UPDATE tracks SET status='error', error=? WHERE id=?", (str(e)[:300], track_id))
    finally:
        with _inflight_lock:
            _inflight.discard(track_id)


def descriptor_path(track_id: str) -> Path:
    return config.CACHE_DIR / f"{track_id}.desc.json"


def _write_descriptor(track_id: str, path: str, duration: float) -> None:
    """30-second audio descriptor (same as the pair model's training previews)."""
    from ..ml.datasets import track_features
    offset = duration * 0.35 if duration > 50 else 0.0
    desc = track_features(path, offset=offset, duration=30.0)
    if desc:
        descriptor_path(track_id).write_text(json.dumps(desc))


def get_descriptor(track_id: str) -> dict | None:
    p = descriptor_path(track_id)
    return json.loads(p.read_text()) if p.exists() else None


def delete_track(track_id: str) -> bool:
    t = get_track(track_id)
    if not t:
        return False
    with db.tx() as c:
        c.execute("DELETE FROM tracks WHERE id=?", (track_id,))
    Path(t["path"]).unlink(missing_ok=True)
    cache_path(track_id).unlink(missing_ok=True)
    return True


def bootstrap() -> None:
    """Import the seed songs and finish any analysis interrupted by a restart."""
    if config.SEED_DIR.exists():
        for p in sorted(config.SEED_DIR.iterdir()):
            if p.suffix.lower() in AUDIO_EXT:
                try:
                    add_file(p, source="local")
                except Exception:  # noqa: BLE001
                    log.exception("could not import %s", p)
    for t in db.query("SELECT id FROM tracks WHERE status != 'ready'"):
        schedule(t["id"])
    for t in db.query("SELECT id FROM tracks WHERE status = 'ready'"):
        if not cache_path(t["id"]).exists() or not descriptor_path(t["id"]).exists():
            schedule(t["id"])
