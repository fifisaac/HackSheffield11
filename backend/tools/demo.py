r"""Demo helpers. Run from the repo root:

    .venv\Scripts\python backend/tools/demo.py check            is everything ready?
    .venv\Scripts\python backend/tools/demo.py backup           copy the database
    .venv\Scripts\python backend/tools/demo.py restore [file]   put a copy back (newest if no file)
    .venv\Scripts\python backend/tools/demo.py reset            fresh database (stop the backend first)
    .venv\Scripts\python backend/tools/demo.py answers LECTURE  made-up class answers, marked "(demo data)"

restore and reset take a backup first, so nothing is lost. Keys are never printed.
"""

import os
import random
import socket
import sqlite3
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(ROOT / ".env")

import models as m  # noqa: E402
from app import db  # noqa: E402

# The server has already set the database up. Doing it again from here would mark a lecture
# that is still processing as failed.
db._ready = True
from app.games import marking  # noqa: E402

BACKUPS = ROOT / "backend" / "data" / "backups"
MARK = " (demo data)"


def listening(port: int) -> bool:
    for host in ("127.0.0.1", "localhost"):  # Vite may listen on IPv6 only
        try:
            with socket.create_connection((host, port), timeout=0.5):
                return True
        except OSError:
            pass
    return False


def copy(source: Path, target: Path) -> None:
    """SQLite's own backup, safe while the server is running."""
    target.parent.mkdir(parents=True, exist_ok=True)
    a, b = sqlite3.connect(source), sqlite3.connect(target)
    try:
        a.backup(b)
    finally:
        a.close()
        b.close()


def backup(label: str = "app") -> Path | None:
    if not db.db_path().exists():
        print("No database yet, nothing to back up.")
        return None
    target = BACKUPS / f"{label}-{datetime.now():%m%d-%H%M%S}.db"
    copy(db.db_path(), target)
    print(f"Backed up to {target.relative_to(ROOT)}")
    return target


def restore(file: str | None) -> None:
    found = Path(file) if file else max(BACKUPS.glob("*.db"), key=lambda p: p.stat().st_mtime, default=None)
    if found is None or not found.exists():
        sys.exit("No backup found.")
    backup("before-restore")
    copy(found, db.db_path())
    print(f"Restored {found.name}. Restart the backend.")


def reset() -> None:
    if listening(8000):
        sys.exit("Stop the backend first (Ctrl+C in its terminal), then run this again.")
    backup("before-reset")
    db.db_path().unlink(missing_ok=True)
    print("Database cleared. The sample lecture is loaded when the backend next starts.")


def answers(lecture_id: str) -> None:
    """Gives the five demo students one finished try at most released items, so the results page
    has something to show. The lecture's title is marked so it cannot pass as a real class."""
    lecture = db.get_lecture(lecture_id)
    games = db.get_games(lecture_id, released_only=True)
    if lecture is None or not games:
        sys.exit("No such lecture, or none of its games are released.")
    pick = random.Random(lecture_id)  # the same lecture gets the same made-up class every time
    hard = {item.id for g in games for item in g.items if pick.random() < 0.25}
    added = 0
    for student in ("u_s1", "u_s2", "u_s3", "u_s4", "u_s5"):
        for game in games:
            db.record_open(student, game.game_id)
            for item in game.items:
                key = game.key.get(item.id)
                if key is None or pick.random() < 0.15:  # not everyone answers everything
                    continue
                right = pick.random() < (0.3 if item.id in hard else 0.8)
                wrong = next((o.id for o in item.options if o.id != key.response), "unsure")
                response = key.response if right else wrong

                def first_try(earlier, item=item, key=key, game=game, response=response):
                    if marking.is_finished(item, earlier) or earlier:
                        return None
                    return m.Attempt(user_id=student, game_id=game.game_id, item_id=item.id,
                                     fact_id=key.fact_id, response=response,
                                     correct=marking.is_correct(response, key), try_number=1, at=db.now())

                added += db.add_try(student, game.game_id, item.id, first_try) is not None
    if not lecture.title.endswith(MARK):
        db.set_title(lecture_id, lecture.title[: 200 - len(MARK)] + MARK)
    print(f"Added {added} made-up answers to {lecture.title!r}.")


def check() -> None:
    def line(ok: bool, text: str, fix: str = "") -> None:
        print(f"  {'ok  ' if ok else 'MISS'}  {text}" + ("" if ok or not fix else f"  ->  {fix}"))

    line((ROOT / ".env").exists(), ".env file", "copy .env.example to .env")
    line(bool(os.environ.get("GEMINI_API_KEY") or os.environ.get("OPENROUTER_API_KEY")),
         "a model key (Gemini or OpenRouter)", "add one to .env")
    line(bool(os.environ.get("ELEVENLABS_API_KEY")), "ElevenLabs key (live speech)", "add it to .env")
    line(os.environ.get("SAMPLE_AGENTS", "").lower() != "true", "real agents", "SAMPLE_AGENTS is true")
    line((ROOT / "frontend" / "node_modules" / "qrcode").exists(), "frontend packages",
         "npm.cmd --prefix frontend install")
    line(db.db_path().exists(), "database", "start the backend once")
    line(listening(8000), "backend on port 8000", "run start.ps1")
    line(listening(5173), "frontend on port 5173", "run start.ps1")
    print("Keys are only checked for being present. To test them: backend/tests/check_keys.py")


if __name__ == "__main__":
    command, rest = (sys.argv[1] if len(sys.argv) > 1 else ""), sys.argv[2:]
    if command == "check":
        check()
    elif command == "backup":
        backup()
    elif command == "restore":
        restore(rest[0] if rest else None)
    elif command == "reset":
        reset()
    elif command == "answers" and rest:
        answers(rest[0])
    else:
        sys.exit(__doc__)
