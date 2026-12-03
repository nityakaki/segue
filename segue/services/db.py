"""SQLite storage for the library, ratings, blind tests and Teacher sessions."""

from __future__ import annotations

import json
import sqlite3
import threading
import time
from contextlib import contextmanager

from .. import config

_lock = threading.RLock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS tracks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    artist TEXT,
    album TEXT,
    artwork TEXT,
    source TEXT NOT NULL,          -- local | upload | deezer
    source_id TEXT,
    path TEXT NOT NULL,
    duration REAL,
    bpm REAL,
    key TEXT,
    camelot TEXT,
    energy REAL,
    is_preview INTEGER DEFAULT 0,
    status TEXT NOT NULL,          -- queued | analyzing | ready | error
    error TEXT,
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS ratings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    a_id TEXT, b_id TEXT, cand_id TEXT, technique TEXT,
    stars INTEGER NOT NULL, features TEXT NOT NULL, note TEXT,
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS blind_trials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    a_id TEXT, b_id TEXT, cand_id TEXT, technique TEXT,
    segue_slot INTEGER NOT NULL,   -- 1 or 2: which clip was Segue
    choice INTEGER,                -- 1 or 2: which the listener preferred
    created_at REAL NOT NULL, answered_at REAL
);
CREATE TABLE IF NOT EXISTS performances (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    a_id TEXT, b_id TEXT, cand_id TEXT, technique TEXT,
    score REAL, grade TEXT, metrics TEXT,
    created_at REAL NOT NULL
);
"""


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(config.DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


_conn = _connect()
_conn.executescript(SCHEMA)
_conn.commit()


@contextmanager
def tx():
    with _lock:
        try:
            yield _conn
            _conn.commit()
        except Exception:
            _conn.rollback()
            raise


def query(sql: str, args: tuple = ()) -> list[dict]:
    with _lock:
        return [dict(r) for r in _conn.execute(sql, args).fetchall()]


def one(sql: str, args: tuple = ()) -> dict | None:
    rows = query(sql, args)
    return rows[0] if rows else None


def now() -> float:
    return time.time()


def dumps(x) -> str:
    return json.dumps(x, separators=(",", ":"))
