"""Segue HTTP API (FastAPI). Run with:  python -m segue  (serves the web app too)."""

from __future__ import annotations

import logging
import tempfile
import warnings
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .. import __version__, config
from ..engine.candidates import FEATURES
from ..services import accounts, catalog, coach, library, mixing

warnings.filterwarnings("ignore")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")


@asynccontextmanager
async def lifespan(_: FastAPI):
    library.bootstrap()
    yield


app = FastAPI(title="Segue", version=__version__, lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
                   allow_methods=["*"], allow_headers=["*"])


# ------------------------------------------------------------------ models

class Pair(BaseModel):
    a: str
    b: str


class CandidateRef(Pair):
    cand_id: str
    technique: str | None = None


class ImportReq(BaseModel):
    id: str
    source: str = "audius"


class RatingReq(CandidateRef):
    stars: int = Field(ge=1, le=5)
    note: str | None = None


class GradeReq(CandidateRef):
    perf: dict


class PerfCoachReq(CandidateRef):
    result: dict


class BlindAnswer(BaseModel):
    choice: int = Field(ge=1, le=2)


class SetReq(BaseModel):
    tracks: list[str]


def current_user(authorization: str | None = Header(default=None)) -> dict | None:
    token = authorization.removeprefix("Bearer ").strip() if authorization else None
    return accounts.user_for(token)


def require_user(user: dict | None = Depends(current_user)) -> dict:
    if not user:
        raise HTTPException(401, "Please log in.")
    return user


class SignupReq(BaseModel):
    name: str
    email: str
    password: str


class LoginReq(BaseModel):
    email: str
    password: str


def _guard(fn, *args, **kw):
    try:
        return fn(*args, **kw)
    except mixing.NotReady as e:
        raise HTTPException(409, str(e)) from e
    except KeyError as e:
        raise HTTPException(404, str(e).strip("'")) from e


# ------------------------------------------------------------------ system

@app.get("/api/health")
def health():
    return {"ok": True, "version": __version__, "coach": coach.available(), "coach_model": config.COACH_MODEL}


# ------------------------------------------------------------------ accounts

@app.post("/api/auth/signup")
def signup(req: SignupReq):
    try:
        return accounts.signup(req.name, req.email, req.password)
    except accounts.AuthError as e:
        raise HTTPException(400, str(e)) from e


@app.post("/api/auth/guest")
def guest_login():
    return accounts.guest()


@app.post("/api/auth/login")
def login(req: LoginReq):
    try:
        return accounts.login(req.email, req.password)
    except accounts.AuthError as e:
        raise HTTPException(401, str(e)) from e


@app.post("/api/auth/logout")
def logout(authorization: str | None = Header(default=None)):
    if authorization:
        accounts.logout(authorization.removeprefix("Bearer ").strip())
    return {"ok": True}


@app.get("/api/me")
def me(user: dict = Depends(require_user)):
    return {**user, "progress": accounts.progress(user["id"])}


@app.put("/api/me/profile")
def save_profile(profile: dict, user: dict = Depends(require_user)):
    return accounts.save_profile(user["id"], profile)


class DrillReq(BaseModel):
    drill: str
    score: float = Field(ge=0, le=100)


class GameReq(BaseModel):
    game: str
    score: float = Field(ge=0, le=100)
    points: int = 0


@app.post("/api/me/game")
def save_game(req: GameReq, user: dict = Depends(require_user)):
    from ..services import db
    with db.tx() as c:
        c.execute("INSERT INTO performances (technique, score, grade, metrics, created_at, user_id) VALUES (?,?,?,?,?,?)",
                  (f"game:{req.game}", req.score, None, db.dumps({"points": req.points}), db.now(), user["id"]))
    return {**accounts.progress(user["id"]), "leaderboard": accounts.leaderboard(req.game)}


@app.get("/api/leaderboard/{game}")
def leaderboard(game: str):
    return accounts.leaderboard(game)


@app.post("/api/me/drill")
def save_drill(req: DrillReq, user: dict = Depends(require_user)):
    from ..services import db
    with db.tx() as c:
        c.execute("INSERT INTO performances (technique, score, grade, metrics, created_at, user_id) VALUES (?,?,?,?,?,?)",
                  (f"drill:{req.drill}", req.score, None, "{}", db.now(), user["id"]))
    return accounts.progress(user["id"])


@app.get("/api/discover")
def discover(genre: str):
    try:
        return catalog.trending(genre)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Couldn't reach Audius: {e}") from e


# ------------------------------------------------------------------ library

@app.get("/api/tracks")
def tracks():
    return library.list_tracks()


@app.get("/api/tracks/{track_id}")
def track(track_id: str):
    t = library.get_track(track_id)
    if not t:
        raise HTTPException(404, "Track not found")
    return t


@app.get("/api/tracks/{track_id}/analysis")
def analysis(track_id: str):
    an = library.get_analysis(track_id)
    if not an:
        raise HTTPException(409, "Not analysed yet")
    return an.to_dict()


@app.get("/api/tracks/{track_id}/audio")
def audio(track_id: str):
    t = library.get_track(track_id)
    if not t or not Path(t["path"]).exists():
        raise HTTPException(404, "Track not found")
    return FileResponse(t["path"])


@app.delete("/api/tracks/{track_id}")
def delete(track_id: str):
    if not library.delete_track(track_id):
        raise HTTPException(404, "Track not found")
    return {"ok": True}


@app.post("/api/tracks/upload")
async def upload(file: UploadFile = File(...)):
    suffix = Path(file.filename or "upload.wav").suffix.lower()
    if suffix not in library.AUDIO_EXT:
        raise HTTPException(415, f"Unsupported format {suffix}.")
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False, prefix="upload-") as f:
        while chunk := await file.read(1 << 20):
            f.write(chunk)
        tmp = Path(f.name)
    named = tmp.with_name(Path(file.filename or tmp.name).name)
    tmp.rename(named)
    return library.add_file(named, source="upload", move=True)


@app.get("/api/catalog/search")
def catalog_search(q: str, source: str = "audius"):
    if not q.strip():
        return []
    if source not in catalog.SEARCH:
        raise HTTPException(400, "Unknown source")
    try:
        return catalog.search(q, source)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Catalog search failed: {e}") from e


@app.post("/api/catalog/import")
def catalog_import(req: ImportReq):
    try:
        return catalog.import_track(req.source, req.id)
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Import failed: {e}") from e


# ------------------------------------------------------------------ mixing

@app.post("/api/mix/plan")
def mix_plan(req: Pair):
    return _guard(mixing.plan, req.a, req.b)


@app.post("/api/mix/render")
def mix_render(req: CandidateRef):
    return _guard(mixing.render, req.a, req.b, req.cand_id, req.technique)


@app.post("/api/mix/baseline")
def mix_baseline(req: Pair):
    return _guard(mixing.render_baseline, req.a, req.b)


@app.post("/api/mix/set")
def mix_set(req: SetReq):
    return mixing.order_set(req.tracks)


class SuggestReq(BaseModel):
    a: str
    pool: list[str]


@app.post("/api/mix/best-pair")
def mix_best_pair(req: SetReq):
    return _guard(mixing.best_pair, req.tracks)


@app.post("/api/mix/suggest")
def mix_suggest(req: SuggestReq):
    return _guard(mixing.suggest, req.a, req.pool)


@app.get("/api/renders/{key}.wav")
def render_file(key: str):
    p = mixing.render_path(key)
    if not p:
        raise HTTPException(404, "Render not found")
    return FileResponse(p, media_type="audio/wav")


# ------------------------------------------------------------------ teacher

@app.get("/api/techniques/{technique_id}")
def technique(technique_id: str, n_bars: int = 8):
    from ..engine import techniques
    if technique_id not in techniques.BUILDERS:
        raise HTTPException(404, "Unknown technique")
    return techniques.build(technique_id, n_bars).to_dict()


@app.post("/api/teacher/plan")
def teacher_plan(req: CandidateRef):
    return _guard(mixing.teacher_plan, req.a, req.b, req.cand_id, req.technique)


@app.post("/api/teacher/grade")
def teacher_grade(req: GradeReq, user: dict | None = Depends(current_user)):
    return _guard(mixing.grade, req.a, req.b, req.cand_id, req.technique, req.perf, user["id"] if user else None)


# ------------------------------------------------------------------ coach

def _text_stream(gen):
    return StreamingResponse(gen, media_type="text/plain; charset=utf-8",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.post("/api/coach/transition")
def coach_transition(req: CandidateRef):
    p = _guard(mixing.teacher_plan, req.a, req.b, req.cand_id, req.technique)
    d = p["candidate"]
    context = {
        "track_a": {k: p["a"][k] for k in ("title", "artist", "bpm", "camelot")},
        "track_b": {k: p["b"][k] for k in ("title", "artist", "bpm", "camelot")},
        "moment": {"a_out_seconds": d["a_out"], "b_in_seconds": d["b_in"], "a_section": d["a_section"],
                   "b_section": d["b_section"], "blend_bars": d["n_bars"], "score_out_of_100": d["score"],
                   "key_move": d["key_move"], "tempo_change_pct": round((d["tempo_ratio"] - 1) * 100, 1)},
        "feature_contributions": {FEATURES[k][0]: v for k, v in d["contributions"].items()},
        "technique": {"name": p["technique"]["name"], "why": p["technique"]["reason"]},
    }
    listen = {
        "bass_swap": "Listen for the kick: there should only ever be one, even in the middle of the blend.",
        "filter_sweep": "Listen to A get thinner and B get fuller at the same rate, like one song turning into the other.",
        "echo_out": "Listen for A's last beat repeating as B lands on the one.",
        "drop_cut": "Listen for the drop: B should hit at the exact moment A would have.",
    }.get(p["technique"]["id"], "")
    fallback = f"{mixing.ranker.explain(d)} {listen}"
    return _text_stream(coach.transition(context, fallback))


@app.post("/api/coach/performance")
def coach_performance(req: PerfCoachReq):
    r = req.result
    context = {"grade": r.get("grade"), "score": r.get("score"),
               "metrics": {v["label"]: v["score"] for v in r.get("metrics", {}).values()},
               "details": r.get("details"), "technique": req.technique}
    tips = r.get("tips") or []
    fallback = (f"Nice work on {r.get('strongest', 'the mix').lower()}. "
                + (tips[0] if tips else "That was a clean transition. Try a longer blend next."))
    return _text_stream(coach.performance(context, fallback))


# ------------------------------------------------------------------ learning + evaluation

@app.post("/api/ratings")
def rate(req: RatingReq, user: dict | None = Depends(current_user)):
    return _guard(mixing.rate, req.a, req.b, req.cand_id, req.technique, req.stars, req.note,
                  user["id"] if user else None)


@app.get("/api/model")
def model():
    return mixing.model_info()


@app.post("/api/blind")
def blind_new(req: CandidateRef):
    return _guard(mixing.blind_new, req.a, req.b, req.cand_id, req.technique)


@app.post("/api/blind/{trial_id}/answer")
def blind_answer(trial_id: int, req: BlindAnswer):
    return _guard(mixing.blind_answer, trial_id, req.choice)


@app.get("/api/ml")
def ml_cards():
    from ..ml import models
    return {"cue_model": models.card("cue_model"), "pair_model": models.card("pair_model"),
            "ranker": mixing.model_info()}


@app.get("/api/stats")
def stats():
    return mixing.stats()


# ------------------------------------------------------------------ web app

if config.WEB_DIST.exists():
    app.mount("/assets", StaticFiles(directory=config.WEB_DIST / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = config.WEB_DIST / path
        if path and f.is_file():
            return FileResponse(f)
        # Never cache the app shell, so a new build shows up on a normal refresh.
        return FileResponse(config.WEB_DIST / "index.html", headers={"Cache-Control": "no-store"})
