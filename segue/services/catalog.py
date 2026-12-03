"""Music sources beyond your own files.

  audius   full-length tracks, free to stream (Audius open API, no key)
  deezer   official 30-second previews of almost any commercial song
  itunes   official 30-second previews from Apple's catalog (AAC, converted on import)

Spotify and Apple Music don't give third-party apps raw audio to mix, which
is why the main path for full songs is importing your own files or Audius.
"""

from __future__ import annotations

import tempfile
import time
from pathlib import Path

import httpx

from . import library

_client = httpx.Client(timeout=30, follow_redirects=True, headers={"User-Agent": "Segue/1.0"})
APP = "segue"
MAX_AUDIUS_SECONDS = 12 * 60     # skip hour-long DJ sets
_audius_host: tuple[str, float] | None = None


def _audius() -> str:
    global _audius_host
    if _audius_host and time.time() - _audius_host[1] < 3600:
        return _audius_host[0]
    try:
        host = _client.get("https://api.audius.co").json()["data"][0]
    except Exception:  # noqa: BLE001
        host = "https://api.audius.co"
    _audius_host = (host, time.time())
    return host


# ------------------------------------------------------------------ search

def _deezer_search(q: str) -> list[dict]:
    r = _client.get("https://api.deezer.com/search", params={"q": q, "limit": 25})
    r.raise_for_status()
    return [{"source": "deezer", "id": str(t["id"]), "title": t.get("title_short") or t["title"],
             "artist": t["artist"]["name"], "album": t["album"]["title"],
             "artwork": t["album"].get("cover_medium"), "duration": t.get("duration"),
             "full_length": False, "preview": t.get("preview")}
            for t in r.json().get("data", []) if t.get("preview")]


def _audius_search(q: str) -> list[dict]:
    r = _client.get(f"{_audius()}/v1/tracks/search", params={"query": q, "app_name": APP})
    r.raise_for_status()
    out = []
    for t in r.json().get("data", []):
        if not t.get("is_streamable", True) or (t.get("duration") or 0) > MAX_AUDIUS_SECONDS:
            continue
        art = t.get("artwork") or {}
        out.append({"source": "audius", "id": t["id"], "title": t["title"], "artist": t["user"]["name"],
                    "album": t.get("genre"), "artwork": art.get("480x480") or art.get("150x150"),
                    "duration": t.get("duration"), "full_length": True,
                    "preview": f"{_audius()}/v1/tracks/{t['id']}/stream?app_name={APP}"})
    return out


def _itunes_search(q: str) -> list[dict]:
    r = _client.get("https://itunes.apple.com/search",
                    params={"term": q, "media": "music", "entity": "song", "limit": 25})
    r.raise_for_status()
    return [{"source": "itunes", "id": str(t["trackId"]), "title": t["trackName"], "artist": t["artistName"],
             "album": t.get("collectionName"), "artwork": (t.get("artworkUrl100") or "").replace("100x100", "300x300"),
             "duration": round((t.get("trackTimeMillis") or 0) / 1000), "full_length": False,
             "preview": t.get("previewUrl")}
            for t in r.json().get("results", []) if t.get("previewUrl")]


SEARCH = {"audius": _audius_search, "deezer": _deezer_search, "itunes": _itunes_search}


def search(q: str, source: str = "audius") -> list[dict]:
    return SEARCH[source](q)


# ------------------------------------------------------------------ import

def _download(url: str, suffix: str) -> Path:
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as f:
        with _client.stream("GET", url) as r:
            r.raise_for_status()
            for chunk in r.iter_bytes(1 << 16):
                f.write(chunk)
        return Path(f.name)


def import_track(source: str, track_id: str) -> dict:
    if source == "deezer":
        t = _client.get(f"https://api.deezer.com/track/{track_id}").json()
        if "error" in t or not t.get("preview"):
            raise ValueError("This track has no preview available.")
        tmp = _download(t["preview"], ".mp3")
        meta = dict(title=t.get("title_short") or t["title"], artist=t["artist"]["name"],
                    album=t["album"]["title"], artwork=t["album"].get("cover_medium"))
    elif source == "audius":
        t = _client.get(f"{_audius()}/v1/tracks/{track_id}", params={"app_name": APP}).json()["data"]
        if (t.get("duration") or 0) > MAX_AUDIUS_SECONDS:
            raise ValueError("That upload is longer than 12 minutes (probably a full DJ set).")
        tmp = _download(f"{_audius()}/v1/tracks/{track_id}/stream?app_name={APP}", ".mp3")
        art = t.get("artwork") or {}
        meta = dict(title=t["title"], artist=t["user"]["name"], album=t.get("genre"),
                    artwork=art.get("480x480") or art.get("150x150"))
    elif source == "itunes":
        res = _client.get("https://itunes.apple.com/lookup", params={"id": track_id}).json().get("results", [])
        if not res or not res[0].get("previewUrl"):
            raise ValueError("This track has no preview available.")
        t = res[0]
        tmp = _download(t["previewUrl"], ".m4a")
        meta = dict(title=t["trackName"], artist=t["artistName"], album=t.get("collectionName"),
                    artwork=(t.get("artworkUrl100") or "").replace("100x100", "300x300"))
    else:
        raise ValueError(f"Unknown source {source}")
    return library.add_file(tmp, source=source, source_id=str(track_id), move=True, **meta)


def trending(genre: str, limit: int = 12) -> list[dict]:
    """This week's trending full-length tracks on Audius for one genre."""
    r = _client.get(f"{_audius()}/v1/tracks/trending", params={"genre": genre, "time": "week", "app_name": APP})
    r.raise_for_status()
    out = []
    for t in r.json().get("data", []):
        if not t.get("is_streamable", True) or not (60 < (t.get("duration") or 0) <= MAX_AUDIUS_SECONDS):
            continue
        art = t.get("artwork") or {}
        out.append({"source": "audius", "id": t["id"], "title": t["title"], "artist": t["user"]["name"],
                    "album": t.get("genre"), "artwork": art.get("480x480") or art.get("150x150"),
                    "duration": t.get("duration"), "full_length": True,
                    "preview": f"{_audius()}/v1/tracks/{t['id']}/stream?app_name={APP}"})
        if len(out) >= limit:
            break
    return out
