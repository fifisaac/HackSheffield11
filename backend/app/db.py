"""SQLite access (B1).

Each table keeps the columns we look things up by, plus the full record as JSON in `doc`.
Records are checked against models.py on the way in and on the way out.
The database is created and filled from contracts/samples/ the first time it is used.
Set DB_PATH to use another file (tests do this).
"""

import json
import os
import sqlite3
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

from pydantic import TypeAdapter

import models as m
from app import security

ROOT = Path(__file__).resolve().parents[2]
SAMPLES = ROOT / "contracts" / "samples"
DEMO_LECTURE = "lec_demo"
DEMO_LECTURER = "u_lec"  # owns the demo lecture, and any lecture made before owners were recorded

FactAdapter: TypeAdapter[m.Fact] = TypeAdapter(m.Fact)

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, role TEXT NOT NULL, doc TEXT NOT NULL,
    username TEXT, password_hash TEXT);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lectures (
    id TEXT PRIMARY KEY, created_at TEXT NOT NULL, doc TEXT NOT NULL, pdf BLOB, lecturer_id TEXT);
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
            _migrate(conn)
            if conn.execute("SELECT COUNT(*) FROM lectures").fetchone()[0] == 0:
                _seed(conn)
            _sync_accounts(conn)
            _fail_interrupted(conn)
            _ready = True
        yield conn
        conn.commit()
    finally:
        conn.close()


def _dump(model: m.Model) -> str:
    return model.model_dump_json()


def _sample(name: str):
    return json.loads((SAMPLES / f"{name}.json").read_text(encoding="utf-8"))


def _migrate(conn: sqlite3.Connection) -> None:
    """Brings databases made before logins (B6) up to date."""
    columns = {r["name"] for r in conn.execute("PRAGMA table_info(users)")}
    for column in ("username", "password_hash"):
        if column not in columns:
            conn.execute(f"ALTER TABLE users ADD COLUMN {column} TEXT")
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS users_username ON users (username)")
    # Lecture owners: lectures uploaded before owners were recorded go to the demo lecturer.
    if "lecturer_id" not in {r["name"] for r in conn.execute("PRAGMA table_info(lectures)")}:
        conn.execute("ALTER TABLE lectures ADD COLUMN lecturer_id TEXT")
    conn.execute("UPDATE lectures SET lecturer_id = ? WHERE lecturer_id IS NULL", (DEMO_LECTURER,))


def _seed(conn: sqlite3.Connection) -> None:
    """Loads contracts/samples/ into an empty database. Users come from demo_accounts.json."""
    lecture = m.Lecture.model_validate(_sample("lecture"))
    conn.execute(
        "INSERT INTO lectures (id, created_at, doc, lecturer_id) VALUES (?, ?, ?, ?)",
        (lecture.id, now(), _dump(lecture), DEMO_LECTURER),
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


# ---------- Users and sessions ----------

ACCOUNTS_FILE = Path(__file__).resolve().parent / "demo_accounts.json"
SESSION_HOURS = 12


def _sync_accounts(conn: sqlite3.Connection) -> None:
    """Makes the users table match demo_accounts.json. Runs at every start, so editing that
    file and restarting is all it takes to change the demo accounts."""
    accounts = json.loads(ACCOUNTS_FILE.read_text(encoding="utf-8"))["accounts"]
    override = os.environ.get("DEMO_PASSWORD") or None
    keep = [a["id"] for a in accounts]
    marks = ",".join("?" * len(keep))
    conn.execute(f"DELETE FROM sessions WHERE user_id NOT IN ({marks})", keep)
    conn.execute(f"DELETE FROM users WHERE id NOT IN ({marks})", keep)
    conn.execute("UPDATE users SET username = NULL")  # so usernames can move between accounts
    for a in accounts:
        user = m.User(id=a["id"], role=a["role"], display_name=a["display_name"])
        conn.execute(
            "INSERT INTO users (id, role, doc, username, password_hash) VALUES (?, ?, ?, ?, ?) "
            "ON CONFLICT (id) DO UPDATE SET role = excluded.role, doc = excluded.doc, "
            "username = excluded.username, password_hash = excluded.password_hash",
            (user.id, user.role, _dump(user), a["username"].strip().lower(),
             security.hash_password(override or a["password"])),
        )


def get_user(user_id: str) -> m.User | None:
    with connect() as conn:
        row = conn.execute("SELECT doc FROM users WHERE id = ?", (user_id,)).fetchone()
    return m.User.model_validate_json(row["doc"]) if row else None


def check_login(username: str, password: str) -> m.User | None:
    """The user if the username and password match, otherwise None."""
    with connect() as conn:
        row = conn.execute(
            "SELECT doc, password_hash FROM users WHERE username = ?", (username.strip().lower(),)
        ).fetchone()
    ok = security.verify_password(password, row["password_hash"] if row else None)
    return m.User.model_validate_json(row["doc"]) if row and ok else None


def create_session(user_id: str) -> str:
    """Returns the token for the cookie. Only its hash is stored."""
    token = security.new_token()
    expires = datetime.now(timezone.utc) + timedelta(hours=SESSION_HOURS)
    with connect() as conn:
        conn.execute("DELETE FROM sessions WHERE expires_at < ?", (now(),))
        conn.execute(
            "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
            (security.hash_token(token), user_id, expires.strftime("%Y-%m-%dT%H:%M:%SZ")),
        )
    return token


def session_user(token: str) -> m.User | None:
    """The logged-in user for a cookie token, or None if it is unknown or expired."""
    with connect() as conn:
        row = conn.execute(
            "SELECT u.doc FROM sessions s JOIN users u ON u.id = s.user_id "
            "WHERE s.token_hash = ? AND s.expires_at > ?",
            (security.hash_token(token), now()),
        ).fetchone()
    return m.User.model_validate_json(row["doc"]) if row else None


def delete_session(token: str) -> None:
    with connect() as conn:
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (security.hash_token(token),))


def student_ids() -> set[str]:
    with connect() as conn:
        rows = conn.execute("SELECT id FROM users WHERE role = 'student'").fetchall()
    return {r["id"] for r in rows}


# ---------- Lectures ----------

def create_lecture(title: str, pdf: bytes, lecturer_id: str) -> m.Lecture:
    """A new lecture owned by `lecturer_id`, the lecturer who uploaded it (from the session)."""
    lecture = m.Lecture(id=new_id("lec"), title=title, stage="uploaded")
    with connect() as conn:
        conn.execute(
            "INSERT INTO lectures (id, created_at, doc, pdf, lecturer_id) VALUES (?, ?, ?, ?, ?)",
            (lecture.id, now(), _dump(lecture), pdf, lecturer_id),
        )
    return lecture


def lecture_owner(lecture_id: str) -> str | None:
    """The id of the lecturer who owns the lecture, or None if there is no such lecture."""
    with connect() as conn:
        row = conn.execute("SELECT lecturer_id FROM lectures WHERE id = ?", (lecture_id,)).fetchone()
    return row["lecturer_id"] if row else None


def get_lecture(lecture_id: str) -> m.Lecture | None:
    with connect() as conn:
        row = conn.execute("SELECT doc FROM lectures WHERE id = ?", (lecture_id,)).fetchone()
    return m.Lecture.model_validate_json(row["doc"]) if row else None


def list_lectures(newest_first: bool = False, lecturer_id: str | None = None) -> list[m.Lecture]:
    """All lectures, or only those owned by `lecturer_id`."""
    order = "DESC" if newest_first else "ASC"
    where, args = ("WHERE lecturer_id = ?", (lecturer_id,)) if lecturer_id else ("", ())
    with connect() as conn:
        rows = conn.execute(f"SELECT doc FROM lectures {where} ORDER BY created_at {order}, rowid {order}", args).fetchall()
    return [m.Lecture.model_validate_json(r["doc"]) for r in rows]


def get_pdf(lecture_id: str) -> bytes | None:
    with connect() as conn:
        row = conn.execute("SELECT pdf FROM lectures WHERE id = ?", (lecture_id,)).fetchone()
    return row["pdf"] if row else None


def set_stage_if(lecture_id: str, allowed: set[str], stage: m.Stage) -> bool:
    """Moves the lecture to `stage` only if it is at one of `allowed` now, in one statement,
    so two requests cannot both pass the check. True if it moved."""
    marks = ",".join("?" * len(allowed))
    with connect() as conn:
        cur = conn.execute(
            "UPDATE lectures SET doc = json_set(doc, '$.stage', ?) "
            f"WHERE id = ? AND json_extract(doc, '$.stage') IN ({marks})",
            (stage, lecture_id, *allowed),
        )
        return cur.rowcount == 1


# Stages in which an agent is working. Nothing is working when the server starts.
WORKING_STAGES = ("uploaded", "extracting", "reviewing", "building")


def _fail_interrupted(conn: sqlite3.Connection) -> None:
    """A lecture left in a working stage by a restart would wait forever, so it is marked failed."""
    marks = ",".join("?" * len(WORKING_STAGES))
    rows = conn.execute(
        f"SELECT id FROM lectures WHERE json_extract(doc, '$.stage') IN ({marks})", WORKING_STAGES
    ).fetchall()
    for r in rows:
        conn.execute("UPDATE lectures SET doc = json_set(doc, '$.stage', 'failed') WHERE id = ?", (r["id"],))
        _put_event(conn, m.Event(
            lecture_id=r["id"], stage="failed", agent="system",
            message="Interrupted by a server restart. Upload the slides again.", at=now(),
        ))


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


def replace_unreleased_games(lecture_id: str, games: list[m.Game]) -> None:
    """A rebuild: games never released are replaced by `games`. Released games stay,
    because students may already have progress in them."""
    with connect() as conn:
        conn.execute("DELETE FROM games WHERE lecture_id = ? AND released = 0", (lecture_id,))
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


def add_try(
    user_id: str, game_id: str, item_id: str,
    build: Callable[[list[m.Attempt]], m.Attempt | None],
) -> m.Attempt | None:
    """Reads this user's earlier tries at one item and stores the next one in a single locked
    transaction, so two quick submissions cannot both use the same try.
    `build` gets the earlier tries (oldest first) and returns the attempt to store, or None to store nothing."""
    with connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        rows = conn.execute(
            "SELECT doc FROM attempts WHERE user_id = ? AND game_id = ? AND item_id = ? ORDER BY seq",
            (user_id, game_id, item_id),
        ).fetchall()
        attempt = build([m.Attempt.model_validate_json(r["doc"]) for r in rows])
        if attempt is not None:
            _put_attempt(conn, attempt)
    return attempt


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
