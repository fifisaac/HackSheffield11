"""SQLite access (B1).

Each table keeps the columns we look things up by, plus the full record as JSON in `doc`.
Records are checked against models.py on the way in and on the way out.
The database is created and filled from contracts/samples/ the first time it is used.
Set DB_PATH to use another file (tests do this).
"""

import json
import os
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from pydantic import TypeAdapter

import models as m

ROOT = Path(__file__).resolve().parents[2]
SAMPLES = ROOT / "contracts" / "samples"
DEMO_LECTURE = "lec_demo"

FactAdapter: TypeAdapter[m.Fact] = TypeAdapter(m.Fact)

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, role TEXT NOT NULL, doc TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lectures (
    id TEXT PRIMARY KEY, created_at TEXT NOT NULL, doc TEXT NOT NULL, pdf BLOB);
CREATE TABLE IF NOT EXISTS slides (
    lecture_id TEXT NOT NULL, number INTEGER NOT NULL, doc TEXT NOT NULL,
    PRIMARY KEY (lecture_id, number));
CREATE TABLE IF NOT EXISTS transcript (
    lecture_id TEXT NOT NULL, id TEXT NOT NULL, start REAL NOT NULL, doc TEXT NOT NULL,
    PRIMARY KEY (lecture_id, id));
CREATE TABLE IF NOT EXISTS facts (
    id TEXT PRIMARY KEY, lecture_id TEXT NOT NULL, doc TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS games (
    id TEXT PRIMARY KEY, lecture_id TEXT NOT NULL, released INTEGER NOT NULL, doc TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attempts (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, game_id TEXT NOT NULL,
    item_id TEXT NOT NULL, doc TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS opens (
    user_id TEXT NOT NULL, game_id TEXT NOT NULL, at TEXT NOT NULL,
    PRIMARY KEY (user_id, game_id));
CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, lecture_id TEXT NOT NULL, doc TEXT NOT NULL);
"""

_ready = False


def db_path() -> Path:
    return Path(os.environ.get("DB_PATH", ROOT / "backend" / "data" / "app.db"))


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid4().hex[:10]}"


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    """One connection per call; commits on success."""
    global _ready
    path = db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    try:
        if not _ready:
            conn.executescript(SCHEMA)
            if conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0:
                _seed(conn)
            _ready = True
        yield conn
        conn.commit()
    finally:
        conn.close()


def _dump(model: m.Model) -> str:
    return model.model_dump_json()


def _sample(name: str):
    return json.loads((SAMPLES / f"{name}.json").read_text(encoding="utf-8"))


def _seed(conn: sqlite3.Connection) -> None:
    """Loads contracts/samples/ into an empty database."""
    for u in _sample("users"):
        _put_user(conn, m.User.model_validate(u))
    lecture = m.Lecture.model_validate(_sample("lecture"))
    conn.execute(
        "INSERT INTO lectures (id, created_at, doc) VALUES (?, ?, ?)",
        (lecture.id, now(), _dump(lecture)),
    )
    _put_slides(conn, lecture.id, [m.Slide.model_validate(s) for s in _sample("slides")])
    _put_transcript(
        conn, lecture.id, [m.TranscriptSegment.model_validate(t) for t in _sample("transcript")]
    )
    for f in _sample("facts"):
        _put_fact(conn, FactAdapter.validate_python(f))
    for g in _sample("games"):
        _put_game(conn, m.Game.model_validate(g))
    for a in _sample("attempts"):
        _put_attempt(conn, m.Attempt.model_validate(a))
    for e in _sample("events"):
        _put_event(conn, m.Event.model_validate(e))


# ---------- Users ----------

def _put_user(conn: sqlite3.Connection, user: m.User) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO users (id, role, doc) VALUES (?, ?, ?)",
        (user.id, user.role, _dump(user)),
    )


def get_user(user_id: str) -> m.User | None:
    with connect() as conn:
        row = conn.execute("SELECT doc FROM users WHERE id = ?", (user_id,)).fetchone()
    return m.User.model_validate_json(row["doc"]) if row else None


def count_students() -> int:
    with connect() as conn:
        return conn.execute("SELECT COUNT(*) FROM users WHERE role = 'student'").fetchone()[0]


# ---------- Lectures ----------

def create_lecture(title: str, pdf: bytes) -> m.Lecture:
    lecture = m.Lecture(id=new_id("lec"), title=title, stage="uploaded")
    with connect() as conn:
        conn.execute(
            "INSERT INTO lectures (id, created_at, doc, pdf) VALUES (?, ?, ?, ?)",
            (lecture.id, now(), _dump(lecture), pdf),
        )
    return lecture


def get_lecture(lecture_id: str) -> m.Lecture | None:
    with connect() as conn:
        row = conn.execute("SELECT doc FROM lectures WHERE id = ?", (lecture_id,)).fetchone()
    return m.Lecture.model_validate_json(row["doc"]) if row else None


def list_lectures() -> list[m.Lecture]:
    with connect() as conn:
        rows = conn.execute("SELECT doc FROM lectures ORDER BY created_at, id").fetchall()
    return [m.Lecture.model_validate_json(r["doc"]) for r in rows]


def get_pdf(lecture_id: str) -> bytes | None:
    with connect() as conn:
        row = conn.execute("SELECT pdf FROM lectures WHERE id = ?", (lecture_id,)).fetchone()
    return row["pdf"] if row else None


def set_stage(lecture_id: str, stage: m.Stage) -> m.Lecture:
    lecture = get_lecture(lecture_id)
    if lecture is None:
        raise KeyError(lecture_id)
    lecture.stage = stage
    with connect() as conn:
        conn.execute("UPDATE lectures SET doc = ? WHERE id = ?", (_dump(lecture), lecture_id))
    return lecture


# ---------- Slides and transcript ----------

def _put_slides(conn: sqlite3.Connection, lecture_id: str, slides: list[m.Slide]) -> None:
    conn.execute("DELETE FROM slides WHERE lecture_id = ?", (lecture_id,))
    conn.executemany(
        "INSERT INTO slides (lecture_id, number, doc) VALUES (?, ?, ?)",
        [(lecture_id, s.number, _dump(s)) for s in slides],
    )


def save_slides(lecture_id: str, slides: list[m.Slide]) -> None:
    with connect() as conn:
        _put_slides(conn, lecture_id, slides)


def get_slides(lecture_id: str) -> list[m.Slide]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT doc FROM slides WHERE lecture_id = ? ORDER BY number", (lecture_id,)
        ).fetchall()
    return [m.Slide.model_validate_json(r["doc"]) for r in rows]


def _put_transcript(
    conn: sqlite3.Connection, lecture_id: str, segments: list[m.TranscriptSegment]
) -> None:
    conn.executemany(
        "INSERT OR REPLACE INTO transcript (lecture_id, id, start, doc) VALUES (?, ?, ?, ?)",
        [(lecture_id, t.id, t.start, _dump(t)) for t in segments],
    )


def add_transcript(lecture_id: str, segments: list[m.TranscriptSegment]) -> None:
    with connect() as conn:
        _put_transcript(conn, lecture_id, segments)


def get_transcript(lecture_id: str) -> list[m.TranscriptSegment]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT doc FROM transcript WHERE lecture_id = ? ORDER BY start, id", (lecture_id,)
        ).fetchall()
    return [m.TranscriptSegment.model_validate_json(r["doc"]) for r in rows]


# ---------- Facts ----------

def _put_fact(conn: sqlite3.Connection, fact: m.Fact) -> None:
    conn.execute(
        "INSERT INTO facts (id, lecture_id, doc) VALUES (?, ?, ?) "
        "ON CONFLICT (id) DO UPDATE SET lecture_id = excluded.lecture_id, doc = excluded.doc",
        (fact.id, fact.lecture_id, _dump(fact)),
    )


def save_facts(facts: list[m.Fact]) -> None:
    with connect() as conn:
        for f in facts:
            _put_fact(conn, f)


def get_fact(fact_id: str) -> m.Fact | None:
    with connect() as conn:
        row = conn.execute("SELECT doc FROM facts WHERE id = ?", (fact_id,)).fetchone()
    return FactAdapter.validate_json(row["doc"]) if row else None


def get_facts(lecture_id: str, approved_only: bool = False) -> list[m.Fact]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT doc FROM facts WHERE lecture_id = ? ORDER BY rowid", (lecture_id,)
        ).fetchall()
    facts = [FactAdapter.validate_json(r["doc"]) for r in rows]
    return [f for f in facts if f.approval == "approved"] if approved_only else facts


# ---------- Games ----------

def _put_game(conn: sqlite3.Connection, game: m.Game) -> None:
    conn.execute(
        "INSERT INTO games (id, lecture_id, released, doc) VALUES (?, ?, ?, ?) "
        "ON CONFLICT (id) DO UPDATE SET lecture_id = excluded.lecture_id, "
        "released = excluded.released, doc = excluded.doc",
        (game.game_id, game.lecture_id, int(game.released), _dump(game)),
    )


def save_games(games: list[m.Game]) -> None:
    with connect() as conn:
        for g in games:
            _put_game(conn, g)


def get_game(game_id: str) -> m.Game | None:
    with connect() as conn:
        row = conn.execute("SELECT doc FROM games WHERE id = ?", (game_id,)).fetchone()
    return m.Game.model_validate_json(row["doc"]) if row else None


def get_games(lecture_id: str, released_only: bool = False) -> list[m.Game]:
    sql = "SELECT doc FROM games WHERE lecture_id = ?" + (" AND released = 1" if released_only else "")
    with connect() as conn:
        rows = conn.execute(sql + " ORDER BY rowid", (lecture_id,)).fetchall()
    return [m.Game.model_validate_json(r["doc"]) for r in rows]


def lecture_ids_with_released_games() -> set[str]:
    with connect() as conn:
        rows = conn.execute("SELECT DISTINCT lecture_id FROM games WHERE released = 1").fetchall()
    return {r["lecture_id"] for r in rows}


# ---------- Attempts and opens ----------

def _put_attempt(conn: sqlite3.Connection, attempt: m.Attempt) -> None:
    conn.execute(
        "INSERT INTO attempts (user_id, game_id, item_id, doc) VALUES (?, ?, ?, ?)",
        (attempt.user_id, attempt.game_id, attempt.item_id, _dump(attempt)),
    )


def add_attempt(attempt: m.Attempt) -> None:
    with connect() as conn:
        _put_attempt(conn, attempt)


def get_attempts(game_id: str, user_id: str | None = None) -> list[m.Attempt]:
    sql, args = "SELECT doc FROM attempts WHERE game_id = ?", [game_id]
    if user_id is not None:
        sql, args = sql + " AND user_id = ?", args + [user_id]
    with connect() as conn:
        rows = conn.execute(sql + " ORDER BY seq", args).fetchall()
    return [m.Attempt.model_validate_json(r["doc"]) for r in rows]


def record_open(user_id: str, game_id: str) -> None:
    """Keeps the first time each student opened each game."""
    with connect() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO opens (user_id, game_id, at) VALUES (?, ?, ?)",
            (user_id, game_id, now()),
        )


def openers(game_id: str) -> set[str]:
    with connect() as conn:
        rows = conn.execute("SELECT user_id FROM opens WHERE game_id = ?", (game_id,)).fetchall()
    return {r["user_id"] for r in rows}


# ---------- Events ----------

def _put_event(conn: sqlite3.Connection, event: m.Event) -> None:
    conn.execute(
        "INSERT INTO events (lecture_id, doc) VALUES (?, ?)", (event.lecture_id, _dump(event))
    )


def add_event(event: m.Event) -> None:
    with connect() as conn:
        _put_event(conn, event)


def get_events(lecture_id: str, after: int = 0) -> list[tuple[int, m.Event]]:
    """Events with their sequence number, so a stream can ask only for newer ones."""
    with connect() as conn:
        rows = conn.execute(
            "SELECT seq, doc FROM events WHERE lecture_id = ? AND seq > ? ORDER BY seq",
            (lecture_id, after),
        ).fetchall()
    return [(r["seq"], m.Event.model_validate_json(r["doc"])) for r in rows]
