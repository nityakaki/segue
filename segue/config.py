"""Paths and settings, overridable with environment variables or a .env file."""

from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _load_dotenv() -> None:
    env = ROOT / ".env"
    if not env.exists():
        return
    for line in env.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv()

DATA_DIR = Path(os.environ.get("SEGUE_DATA", ROOT / "data"))
LIBRARY_DIR = DATA_DIR / "library"
CACHE_DIR = DATA_DIR / "cache"
RENDER_DIR = DATA_DIR / "renders"
SEED_DIR = DATA_DIR / "songs"
DB_PATH = DATA_DIR / "segue.db"
MODEL_PATH = DATA_DIR / "ranker.json"
WEB_DIST = ROOT / "web" / "dist"

ANALYSIS_SR = 22050       # analysis sample rate (mono)
RENDER_SR = 44100         # render sample rate (stereo)
WAVEFORM_FPS = 100        # waveform frames per second sent to the UI

COACH_MODEL = os.environ.get("SEGUE_COACH_MODEL", "claude-opus-5-5")

for d in (LIBRARY_DIR, CACHE_DIR, RENDER_DIR):
    d.mkdir(parents=True, exist_ok=True)
