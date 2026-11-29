"""Live check-ins (B8): the question bank in use, polls, totals, alerts and summaries.

One Timing agent per lecture lives in memory (rebuilt on demand, for example after a restart).
Everything that must survive a restart is in the database: questions, settings, polls with their
closing time, every lecturer decision, answers (Attempts with game_id = poll id) and presses.
The lecturer only ever sees totals (never who answered what). Counts are real from the first
answer unless MIN_GROUP_SIZE is set (then smaller counts are sent as null).
"""

import os
import time
from datetime import datetime, timedelta, timezone

import models as m
from app import db, pipeline
from app.agents.timing import Timing
from app.agents.topic_summary import make_alert

# How long a poll is live for the class. Long enough to read and think without rushing; set
# POLL_SECONDS in .env to change it. A question that asks for longer keeps its own time.
# A student who missed it can still answer it afterwards, until the lecture ends.
def _poll_seconds() -> int:
    """POLL_SECONDS from the environment; empty or not a number (as in .env.example) means 60."""
    raw = (os.environ.get("POLL_SECONDS") or "").strip()
    return max(10, int(raw)) if raw.isdigit() else 60


POLL_SECONDS = _poll_seconds()


class Session:
    """The live state of one lecture, and the lecturer screens connected to it."""

    def __init__(self, lecture_id: str, clock=time.monotonic):
        facts = db.get_facts(lecture_id)
        self.lecture_id = lecture_id
        self.timing = Timing(lecture_id, usable_questions(lecture_id, facts), facts, clock=clock,
                             mode=db.get_live_settings(lecture_id).mode, slides=db.get_slides(lecture_id))
        # Questions already polled in this session (for example before a server restart) are never
        # asked again in it. A new session (new join code, or after End lecture) starts afresh.
        row = db.latest_join_session(lecture_id)
        since = row["started_at"] if row is not None and row["ended_at"] is None else ""
        if row is not None and row["ended_at"] is not None:
            since = "9999"  # the lecture was ended: nothing from it counts as asked any more
        self.timing.restore([p.question_id for p in db.get_polls(lecture_id) if p.sent_at >= since])
        self.sockets: set = set()  # open live sockets (WebSocket) for this lecture
        self.sent_alerts: set[str] = set()  # poll ids whose alert, or summary, the screens have
        self.sent_summaries: set[str] = set()


async def push(lecture_id: str, message: dict) -> None:
    """Sends one LiveOut message to every live screen of the lecture; drops screens that have gone."""
    s = _sessions.get(lecture_id)
    if s is None:
        return
    for ws in list(s.sockets):
        try:
            await ws.send_json(message)
        except Exception:  # noqa: BLE001 - a closed or broken socket
            s.sockets.discard(ws)


_sessions: dict[str, Session] = {}


def session(lecture_id: str) -> Session:
    if lecture_id not in _sessions:
        _sessions[lecture_id] = Session(lecture_id)
    return _sessions[lecture_id]


def new_session(lecture_id: str) -> None:
    """A new lecture session or End lecture: every question of the lecture may be asked again
    (stopped ones too). The open live screens keep their connection."""
    for q in db.get_questions(lecture_id):
        if q.stopped:
            db.update_question(q.model_copy(update={"stopped": False}))
    session(lecture_id).timing.new_session()


def reset(lecture_id: str) -> None:
    """Forget the live state, for example when the question bank changes."""
    _sessions.pop(lecture_id, None)


def usable_questions(lecture_id: str, facts: list[m.Fact] | None = None) -> list[m.CheckInQuestion]:
    """Questions whose fact still exists and was not rejected by the lecturer."""
    facts = {f.id: f for f in (facts if facts is not None else db.get_facts(lecture_id))}
    return [q for q in db.get_questions(lecture_id)
            if q.key.fact_id in facts and facts[q.key.fact_id].approval != "rejected"]


def _iso(when: datetime) -> str:
    return when.strftime("%Y-%m-%dT%H:%M:%SZ")


# ---------- Opening and closing polls ----------

def open_poll(lecture_id: str, question: m.CheckInQuestion, kind: str, prompt: str | None = None) -> m.Poll | None:
    """Sends a question to the students now, or returns None if a poll is already open.
    A spoken-point question can only ever be sent from its own suggestion card."""
    if question.source == "speech" and kind != "suggested":
        raise ValueError("a question about a point only said aloud can only be suggested")
    if db.lecture_ended(lecture_id):
        return None  # the lecturer ended the lecture: no more polls until a new session
    start = datetime.now(timezone.utc)
    poll = m.Poll(id=db.new_id("poll"), lecture_id=lecture_id, question_id=question.id, kind=kind,
                  prompt=prompt or question.item.prompt, sent_at=_iso(start),
                  closes_at=_iso(start + timedelta(seconds=max(question.seconds, POLL_SECONDS))))
    if not db.open_poll_if_none(poll):
        return None
    session(lecture_id).timing.opened(question.id)
    return poll


def open_now(lecture_id: str) -> m.Poll | None:
    return next((p for p in db.get_polls(lecture_id) if p.status == "open"), None)


async def close_due(lecture_id: str | None = None) -> list[m.Poll]:
    """Closes every open poll whose time is up. Called before any live route reads or writes polls."""
    return [p for p in [await close(p.id) for p in db.due_polls(db.now(), lecture_id)] if p]


async def close(poll_id: str) -> m.Poll | None:
    """Closes an open poll (only one caller ever does), then tells timing and writes the summary."""
    poll = db.set_poll_status(poll_id, "closed")
    if poll is None:
        return None
    answered, correct, confused = raw_counts(poll)
    session(poll.lecture_id).timing.closed(poll.question_id, answered, correct, confused)
    await write_summary(poll)
    return poll


async def write_summary(poll: m.Poll) -> None:
    """The topic summary for a finished poll (closed by time or stopped), once at least
    MIN_ANSWERS answered. Never fails the caller."""
    question, fact = db.get_question(poll.question_id), None
    if question is not None:
        fact = db.get_fact(question.key.fact_id)
    if question is not None and fact is not None:
        try:
            summary = await pipeline.get_agents().summarise(poll.lecture_id, stats(poll), question, fact)
        except Exception as e:  # noqa: BLE001 - a summary is never worth failing a request for
            pipeline.log(poll.lecture_id, db.get_lecture(poll.lecture_id).stage, "topic_summary",
                         f"No summary for poll {poll.id}: {type(e).__name__}")
            summary = None
        if summary is not None:
            db.save_summary(summary)
            pipeline.log(poll.lecture_id, db.get_lecture(poll.lecture_id).stage, "topic_summary",
                         f"Summary for poll {poll.id} ({summary.source})")


def stop(poll: m.Poll) -> m.Poll | None:
    """The lecturer stopped a poll early: it closes and its question is never used again."""
    stopped = db.set_poll_status(poll.id, "stopped")
    if stopped is None:
        return None
    question = db.get_question(poll.question_id)
    if question is not None:
        db.update_question(question.model_copy(update={"stopped": True}))
    db.add_decision(session(poll.lecture_id).timing.stop(poll.question_id, poll.id))
    return stopped


# ---------- Totals (class only) ----------

def min_group_size() -> int:
    """MIN_GROUP_SIZE from the environment: hide counts smaller than this. Default 0: off."""
    raw = (os.environ.get("MIN_GROUP_SIZE") or "").strip()
    return int(raw) if raw.isdigit() else 0


def _hide(n: int) -> int | None:
    """A count, or None when MIN_GROUP_SIZE is set and the count is below it (0 is always shown)."""
    return None if 0 < n < min_group_size() else n


def raw_counts(poll: m.Poll) -> tuple[int, int, int]:
    """Answered, correct and Still confused, never sent to anyone as they are."""
    attempts = db.get_attempts(poll.id)
    return len(attempts), sum(a.correct for a in attempts), db.press_counts(poll.id).get("confused", 0)


def stats(poll: m.Poll) -> m.PollResult:
    attempts = db.get_attempts(poll.id)
    question = db.get_question(poll.question_id)
    options = {o.id: 0 for o in question.item.options} if question else {}
    for a in attempts:
        options[a.response] = options.get(a.response, 0) + 1
    presses = db.press_counts(poll.id)
    answered, correct = len(attempts), sum(a.correct for a in attempts)
    return m.PollResult(
        poll_id=poll.id, question_id=poll.question_id,
        answered=_hide(answered),
        percent_correct=round(100 * correct / answered, 1) if answered and answered >= min_group_size() else None,
        options={k: _hide(v) for k, v in options.items()},
        why=_hide(presses.get("why", 0)), confused=_hide(presses.get("confused", 0)),
        closed=poll.status != "open",
    )


def check_alert(poll: m.Poll) -> m.PollAlert | None:
    """The instant alert, the first moment it holds (at most one per poll)."""
    answered, correct, confused = raw_counts(poll)
    alert = make_alert(poll.lecture_id, poll.id, poll.question_id, answered, correct, confused)
    return alert if alert is not None and db.save_alert(alert) else None
