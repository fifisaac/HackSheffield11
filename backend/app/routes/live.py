"""Live check-ins, lecturer side (B8). See contracts/CONTRACTS.md, "Live check-ins".

Every route checks the lecture is the caller's own (404 otherwise, as for every lecture route).
The live socket (routes/live_socket.py) is told when a poll opens or stops here.
"""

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
    if live.open_now(lecture_id) is not None:
        raise HTTPException(409, "A poll is already open")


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
    return stopped


@router.get("/lectures/{lecture_id}/polls", response_model=LivePolls)
async def polls(lecture_id: str, user: m.User = Depends(lecturer_user)) -> LivePolls:
    _lecture_or_404(lecture_id, user)
    await live.close_due(lecture_id)
    all_polls = db.get_polls(lecture_id)
    return LivePolls(polls=all_polls, results=[live.stats(p) for p in all_polls],
                     alerts=db.get_alerts(lecture_id), summaries=db.get_summaries(lecture_id))
