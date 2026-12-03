"""Local accounts: sign up, log in, and the profile built from the onboarding quiz.

Passwords are stored as salted PBKDF2-SHA256 hashes (200k iterations); sessions
are random bearer tokens. Segue runs on your own machine, so this keeps
profiles and progress separate for everyone who uses the same laptop.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets

from . import db

ITERATIONS = 200_000

with db.tx() as _c:
    _c.executescript("""
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        pw_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        profile TEXT,
        created_at REAL NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        created_at REAL NOT NULL
    );
    """)
    for table in ("performances", "ratings", "blind_trials"):
        cols = [r[1] for r in _c.execute(f"PRAGMA table_info({table})").fetchall()]
        if "user_id" not in cols:
            _c.execute(f"ALTER TABLE {table} ADD COLUMN user_id INTEGER")


class AuthError(Exception):
    pass


def _hash(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), ITERATIONS).hex()


def _public(u: dict) -> dict:
    return {"id": u["id"], "name": u["name"], "email": u["email"],
            "profile": json.loads(u["profile"]) if u.get("profile") else None}


def _session(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    with db.tx() as c:
        c.execute("INSERT INTO sessions (token, user_id, created_at) VALUES (?,?,?)", (token, user_id, db.now()))
    return token


def signup(name: str, email: str, password: str) -> dict:
    email = email.strip().lower()
    if not name.strip():
        raise AuthError("Tell us your name (or DJ name).")
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise AuthError("That email doesn't look right.")
    if len(password) < 6:
        raise AuthError("Use at least 6 characters for your password.")
    if db.one("SELECT id FROM users WHERE email=?", (email,)):
        raise AuthError("There's already an account with that email. Log in instead.")
    salt = secrets.token_hex(16)
    with db.tx() as c:
        cur = c.execute("INSERT INTO users (name, email, pw_hash, salt, created_at) VALUES (?,?,?,?,?)",
                        (name.strip(), email, _hash(password, salt), salt, db.now()))
        uid = cur.lastrowid
    return {"token": _session(uid), "user": _public(db.one("SELECT * FROM users WHERE id=?", (uid,)))}


GUEST_PROFILE = {"level": 0, "goals": ["learn", "party"], "genres": ["house", "pop"], "style": "smooth",
                 "assist": "guided", "completed_at": 0, "guest": True}


def guest() -> dict:
    """A throwaway account so anyone can try Segue without signing up."""
    salt = secrets.token_hex(16)
    tag = secrets.token_hex(4)
    with db.tx() as c:
        cur = c.execute("INSERT INTO users (name, email, pw_hash, salt, profile, created_at) VALUES (?,?,?,?,?,?)",
                        ("Guest", f"guest-{tag}@guest.segue", _hash(secrets.token_hex(16), salt), salt,
                         json.dumps(GUEST_PROFILE), db.now()))
        uid = cur.lastrowid
    return {"token": _session(uid), "user": _public(db.one("SELECT * FROM users WHERE id=?", (uid,)))}


def login(email: str, password: str) -> dict:
    u = db.one("SELECT * FROM users WHERE email=?", (email.strip().lower(),))
    if not u or not hmac.compare_digest(u["pw_hash"], _hash(password, u["salt"])):
        raise AuthError("Email or password is wrong.")
    return {"token": _session(u["id"]), "user": _public(u)}


def logout(token: str) -> None:
    with db.tx() as c:
        c.execute("DELETE FROM sessions WHERE token=?", (token,))


def user_for(token: str | None) -> dict | None:
    if not token:
        return None
    s = db.one("SELECT user_id FROM sessions WHERE token=?", (token,))
    if not s:
        return None
    u = db.one("SELECT * FROM users WHERE id=?", (s["user_id"],))
    return _public(u) if u else None


def save_profile(user_id: int, profile: dict) -> dict:
    with db.tx() as c:
        c.execute("UPDATE users SET profile=? WHERE id=?", (json.dumps(profile), user_id))
    return _public(db.one("SELECT * FROM users WHERE id=?", (user_id,)))


SKILLS = {
    "Timing": ["drop-on-the-one", "drill:beat-tap", "game:drop", "practice-drop_cut"],
    "Phrasing": ["drill:phrase", "echo-out", "practice-echo_out"],
    "Beatmatching": ["drill:beatmatch"],
    "Fader control": ["first-blend"],
    "EQ": ["bass-swap", "practice-bass_swap"],
    "Effects": ["filter-sweep", "practice-filter_sweep"],
    "Harmonic mixing": ["drill:keys"],
}

LEVELS = [(0, "Bedroom DJ"), (200, "Warm-up DJ"), (500, "Opener"), (900, "Selector"), (1400, "Resident"),
          (2100, "Headliner"), (3000, "Festival Act"), (4200, "Legend")]
START_XP = {0: 0, 1: 0, 2: 0, 3: 0}   # everyone starts at level 1: levels are earned by practicing


def _xp_for(score: float | None) -> int:
    """Every run earns XP: 10 for showing up, up to 40 more for how well it went."""
    return int(10 + max(0.0, min(100.0, score or 0)) * 0.4)


def level_for(xp: int) -> dict:
    idx = max(i for i, (need, _) in enumerate(LEVELS) if xp >= need)
    nxt = LEVELS[idx + 1][0] if idx + 1 < len(LEVELS) else None
    return {"xp": xp, "level": idx + 1, "level_name": LEVELS[idx][1], "level_at": LEVELS[idx][0], "next_at": nxt,
            "next_name": LEVELS[idx + 1][1] if nxt is not None else None}


def progress(user_id: int) -> dict:
    perfs = db.query("SELECT score, grade, technique, created_at FROM performances WHERE user_id=? ORDER BY created_at",
                     (user_id,))
    best: dict[str, float] = {}
    for p in perfs:
        best[p["technique"]] = max(best.get(p["technique"], 0), p["score"] or 0)
    u = db.one("SELECT profile FROM users WHERE id=?", (user_id,)) or {}
    quiz_level = (json.loads(u["profile"]) if u.get("profile") else {}).get("level", 0)
    xp = START_XP.get(quiz_level, 0) + sum(_xp_for(p["score"]) for p in perfs)
    games = [p for p in perfs if (p["technique"] or "").startswith("game:")]
    # Skill map: each activity trains one skill; mastery = average best score across that skill's activities.
    skills = {}
    for skill, acts in SKILLS.items():
        scores = [best.get(a, 0) for a in acts]
        tried = [s for s in scores if s > 0]
        skills[skill] = {"mastery": round(sum(scores) / len(scores), 1), "tried": len(tried), "of": len(acts)}
    # Streak: consecutive days (ending today or yesterday) with at least one session.
    import datetime as _dt
    days = sorted({_dt.date.fromtimestamp(p["created_at"]) for p in perfs}, reverse=True)
    streak, today = 0, _dt.date.today()
    if days and (today - days[0]).days <= 1:
        cur = days[0]
        for d in days:
            if (cur - d).days == 0:
                streak += 1
                cur = d - _dt.timedelta(days=1)
            else:
                break
    weakest = min(skills, key=lambda k: skills[k]["mastery"]) if skills else None
    return {"sessions": len(perfs), "best_by_technique": best, "recent": perfs[-10:],
            "skills": skills, "streak": streak, "weakest": weakest,
            "practiced_today": bool(days and days[0] == today),
            "ratings": (db.one("SELECT COUNT(*) n FROM ratings WHERE user_id=?", (user_id,)) or {}).get("n", 0),
            **level_for(xp), "games_played": len(games)}


def leaderboard(game: str, limit: int = 10) -> list[dict]:
    return db.query("SELECT u.name AS name, MAX(CAST(json_extract(p.metrics, '$.points') AS INTEGER)) AS points,"
                    " MAX(p.score) AS accuracy FROM performances p JOIN users u ON u.id = p.user_id"
                    " WHERE p.technique=? GROUP BY p.user_id ORDER BY points DESC LIMIT ?", (f"game:{game}", limit))
