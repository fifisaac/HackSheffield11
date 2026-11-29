"""Live check-ins, lecturer side (B8). See contracts/CONTRACTS.md, "Live check-ins".

Every route checks the lecture is the caller's own (404 otherwise, as for every lecture route).
The live socket (routes/live_socket.py) is told when a poll opens or stops here.
"""

import ipaddress
import os
import secrets
import socket
from urllib.parse import urlparse

from fastapi import APIRouter, Body, Depends, HTTPException

import models as m
from app import db, live
from app.deps import lecturer_user
from app.routes.lectures import _lecture_or_404

router = APIRouter(dependencies=[Depends(lecturer_user)])

MAX_PROMPT = 300  # an edited question, in characters


class AskIn(m.Model):
    edited_text: str | None = None


class LivePolls(m.Model):
    """GET /lectures/{id}/polls. The contract lists the four parts; this is how they are sent."""

    polls: list[m.Poll]
    results: list[m.PollResult]
    alerts: list[m.PollAlert]
    summaries: list[m.TopicSummary]


def _no_open_poll(lecture_id: str) -> None:
    if db.lecture_ended(lecture_id):
        raise HTTPException(409, "This lecture has ended. Start a new session to ask again.")
    if live.open_now(lecture_id) is not None:
        raise HTTPException(409, "A poll is already open")


# ---------- Joining by QR code ----------

CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # no 0/O, 1/I/L look-alikes


DEV_PORT = 5173  # the frontend's port, for a link worked out from this machine's address


def lan_address() -> str | None:
    """This machine's address on the local network (the one its default route uses), or None.
    Nothing is sent: connecting a UDP socket only picks the outgoing interface."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.0.2.1", 9))  # a documentation-only address; no packet leaves
            return s.getsockname()[0]
    except OSError:
        return None


def public_base() -> str | None:
    """Where phones reach the app, for the QR code. PUBLIC_URL if it is a real name or this
    machine's address. When it is a local network address this machine no longer has (the
    laptop moved to another Wi-Fi), or is not set, this machine's current address is used, so
    the QR code keeps working without editing .env."""
    configured = os.environ.get("PUBLIC_URL", "").strip().rstrip("/")
    here = lan_address()
    if not configured:
        return f"http://{here}:{DEV_PORT}" if here else None
    url = urlparse(configured)
    try:
        stale = here is not None and ipaddress.ip_address(url.hostname or "").is_private and url.hostname != here
    except ValueError:
        stale = False  # a name such as lecture.example.com: kept as it is
    if stale:
        return f"{url.scheme or 'http'}://{here}:{url.port or DEV_PORT}"
    return configured


def _session_out(row: dict) -> m.JoinSession:
    public = public_base()
    return m.JoinSession(
        lecture_id=row["lecture_id"], code=row["code"], join_url=f"{public}/join/{row['code']}" if public else None,
        joins_open=bool(row["joins_open"]), ended=row["ended_at"] is not None, joined=db.count_guests(row["code"]),
        started_at=row["started_at"], ended_at=row["ended_at"],
    )


@router.get("/lectures/{lecture_id}/session", response_model=m.JoinSession | None)
def join_session(lecture_id: str, user: m.User = Depends(lecturer_user)) -> m.JoinSession | None:
    """The lecture's latest join session (with how many joined), or null if none was started."""
    _lecture_or_404(lecture_id, user)
    row = db.latest_join_session(lecture_id)
    return _session_out(row) if row else None


@router.post("/lectures/{lecture_id}/start_session", response_model=m.JoinSession)
def start_session(lecture_id: str, user: m.User = Depends(lecturer_user)) -> m.JoinSession:
    """Lets students join. Reopens joins on the running session, or starts a new one (a new code)
    if there is none or the lecture was ended."""
    _lecture_or_404(lecture_id, user)
    row = db.latest_join_session(lecture_id)
    if row is not None and row["ended_at"] is None:
        db.set_joins_open(row["code"], True)
        return _session_out(db.join_session(row["code"]))
    code = "".join(secrets.choice(CODE_LETTERS) for _ in range(8))
    created = db.create_join_session(lecture_id, code)
    live.new_session(lecture_id)  # a new session: every question may be asked again
    return _session_out(created)


@router.post("/lectures/{lecture_id}/stop_joins", response_model=m.JoinSession)
def stop_joins(lecture_id: str, user: m.User = Depends(lecturer_user)) -> m.JoinSession:
    """No new guests; those already in stay."""
    _lecture_or_404(lecture_id, user)
    row = db.latest_join_session(lecture_id)
    if row is None or row["ended_at"] is not None:
        raise HTTPException(409, "No session is running")
    db.set_joins_open(row["code"], False)
    return _session_out(db.join_session(row["code"]))


@router.post("/lectures/{lecture_id}/end", response_model=m.JoinSession)
async def end_lecture(lecture_id: str, user: m.User = Depends(lecturer_user)) -> m.JoinSession:
    """Ends the lecture for everyone: closes any open poll, stops joins, and from now on guests
    can no longer use polls or games (their recap stays). A new session starts afresh."""
    _lecture_or_404(lecture_id, user)
    await live.close_due(lecture_id)
    open_poll = live.open_now(lecture_id)
    if open_poll is not None:
        closed = await live.close(open_poll.id)
        if closed is not None:
            await live.push(lecture_id, {"type": "poll_results", "result": live.stats(closed).model_dump()})
    row = db.latest_join_session(lecture_id)
    if row is None or row["ended_at"] is not None:  # never started: record the end all the same
        row = db.create_join_session(lecture_id, "".join(secrets.choice(CODE_LETTERS) for _ in range(8)))
    db.end_join_session(row["code"])
    live.new_session(lecture_id)  # the next session starts afresh: every question may be asked again
    return _session_out(db.join_session(row["code"]))


@router.get("/lectures/{lecture_id}/questions", response_model=list[m.CheckInQuestion])
def questions(lecture_id: str, user: m.User = Depends(lecturer_user)) -> list[m.CheckInQuestion]:
    _lecture_or_404(lecture_id, user)
    return db.get_questions(lecture_id)


@router.put("/lectures/{lecture_id}/live-settings", response_model=m.LiveSettings)
def live_settings(lecture_id: str, body: m.LiveSettings, user: m.User = Depends(lecturer_user)) -> m.LiveSettings:
    _lecture_or_404(lecture_id, user)
    if body.lecture_id != lecture_id:
        raise HTTPException(422, "lecture_id does not match the lecture in the address")
    db.save_live_settings(body)
    live.session(lecture_id).timing.set_mode(body.mode)
    return body


@router.post("/lectures/{lecture_id}/suggestions/{suggestion_id}/ask", response_model=m.Poll)
async def ask(lecture_id: str, suggestion_id: str, body: AskIn | None = Body(default=None),
              user: m.User = Depends(lecturer_user)) -> m.Poll:
    _lecture_or_404(lecture_id, user)
    await live.close_due(lecture_id)
    _no_open_poll(lecture_id)
    edited = " ".join((body.edited_text or "").split()) if body else ""
    if len(edited) > MAX_PROMPT:
        raise HTTPException(422, f"The question can be at most {MAX_PROMPT} characters")
    question, decision = live.session(lecture_id).timing.ask(suggestion_id, edited or None)
    if question is None:
        raise HTTPException(409, "That suggestion is no longer waiting")
    poll = live.open_poll(lecture_id, question, "suggested", prompt=edited or None)
    if poll is None:
        raise HTTPException(409, "A poll is already open")
    db.add_decision(decision)
    await live.push(lecture_id, {"type": "poll_opened", "poll": poll.model_dump()})
    return poll


@router.post("/lectures/{lecture_id}/suggestions/{suggestion_id}/reject", response_model=m.PollDecision)
def reject(lecture_id: str, suggestion_id: str, user: m.User = Depends(lecturer_user)) -> m.PollDecision:
    _lecture_or_404(lecture_id, user)
    decision = live.session(lecture_id).timing.reject(suggestion_id)
    if decision is None:
        raise HTTPException(409, "That suggestion is no longer waiting")
    db.add_decision(decision)
    return decision


@router.post("/lectures/{lecture_id}/ask-now", response_model=m.Poll)
async def ask_now(lecture_id: str, user: m.User = Depends(lecturer_user)) -> m.Poll:
    """Skips the 5-minute limit, never sends a spoken-point question, 409 while a poll is open."""
    _lecture_or_404(lecture_id, user)
    await live.close_due(lecture_id)
    _no_open_poll(lecture_id)
    question, decision = live.session(lecture_id).timing.ask_now()
    if question is None:
        raise HTTPException(409, "No check-in question is ready for this lecture")
    if question.source != "slide":  # timing never picks one; checked again because the rule must hold
        raise HTTPException(409, "Ask now never sends a question about a point only said aloud")
    poll = live.open_poll(lecture_id, question, "ask_now")
    if poll is None:
        raise HTTPException(409, "A poll is already open")
    db.add_decision(decision)
    await live.push(lecture_id, {"type": "poll_opened", "poll": poll.model_dump()})
    return poll


@router.post("/polls/{poll_id}/stop", response_model=m.Poll)
async def stop(poll_id: str, user: m.User = Depends(lecturer_user)) -> m.Poll:
    poll = db.get_poll(poll_id)
    if poll is None or db.lecture_owner(poll.lecture_id) != user.id:
        raise HTTPException(404, "Poll not found")
    await live.close_due(poll.lecture_id)
    stopped = live.stop(poll)
    if stopped is None:
        raise HTTPException(409, "That poll is already closed")
    await live.push(poll.lecture_id, {"type": "poll_results", "result": live.stats(stopped).model_dump()})
    await live.write_summary(stopped)  # a stopped poll with answers gets its summary too
    return stopped


@router.get("/lectures/{lecture_id}/polls", response_model=LivePolls)
async def polls(lecture_id: str, user: m.User = Depends(lecturer_user)) -> LivePolls:
    _lecture_or_404(lecture_id, user)
    await live.close_due(lecture_id)
    all_polls = db.get_polls(lecture_id)
    return LivePolls(polls=all_polls, results=[live.stats(p) for p in all_polls],
                     alerts=db.get_alerts(lecture_id), summaries=db.get_summaries(lecture_id))
