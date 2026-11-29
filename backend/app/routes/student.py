"""/student/... (B1, B4). See contracts/CONTRACTS.md.

Students only ever see released games, converted to StudentGame so the answer key never leaves the server.
"""

from fastapi import APIRouter, Depends, HTTPException, Response

import models as m
from app import db
from app.deps import lecture_access, student_user
from app.games import marking

router = APIRouter(dependencies=[Depends(student_user)])

STUDENT_FIELDS = set(m.StudentGame.model_fields)


def for_student(game: m.Game) -> m.StudentGame:
    """Drops the key and every other server-only field."""
    return m.StudentGame.model_validate(game.model_dump(include=STUDENT_FIELDS))


def released_game_or_404(game_id: str) -> m.Game:
    game = db.get_game(game_id)
    if game is None or not game.released:
        raise HTTPException(404, "Game not found")
    return game


@router.get("/student/lectures", response_model=list[m.Lecture])
def student_lectures(user: m.User = Depends(student_user)) -> list[m.Lecture]:
    if user.lecture_id is not None:  # a guest: only the lecture they joined, games or not
        lecture = db.get_lecture(user.lecture_id)
        return [lecture] if lecture else []
    with_games = db.lecture_ids_with_released_games()
    return [lec for lec in db.list_lectures() if lec.id in with_games]


@router.get("/student/lectures/{lecture_id}/games", response_model=list[m.StudentGame])
def student_games(lecture_id: str, user: m.User = Depends(student_user)) -> list[m.StudentGame]:
    lecture_access(user, lecture_id)
    if db.get_lecture(lecture_id) is None:
        raise HTTPException(404, "Lecture not found")
    return [for_student(g) for g in db.get_games(lecture_id, released_only=True)]


@router.post("/student/games/{game_id}/open", status_code=204)
def open_game(game_id: str, user: m.User = Depends(student_user)) -> Response:
    lecture_access(user, released_game_or_404(game_id).lecture_id)
    db.record_open(user.id, game_id)
    return Response(status_code=204)


@router.get("/student/games/{game_id}/progress", response_model=list[m.ItemProgress])
def progress(game_id: str, user: m.User = Depends(student_user)) -> list[m.ItemProgress]:
    """This student's latest result for each item they have tried, rebuilt from their stored
    attempts, so the page looks the same after a refresh (B4)."""
    game = released_game_or_404(game_id)
    lecture_access(user, game.lecture_id)
    latest = {a.item_id: a for a in db.get_attempts(game_id, user.id)}  # oldest first, so last wins
    out = []
    for item in game.items:
        attempt, key = latest.get(item.id), game.key.get(item.id)
        if attempt is None or key is None:
            continue
        result = marking.result(item, key, marking.source_of(key), attempt.try_number, attempt.correct)
        out.append(m.ItemProgress(item_id=item.id, last_response=attempt.response, result=result))
    return out


@router.get("/student/lectures/{lecture_id}/slips", response_model=list[m.Slip])
def slips(lecture_id: str, user: m.User = Depends(student_user)) -> list[m.Slip]:
    """This student's own missed items. Only finished ones, so no answer is given away early."""
    lecture_access(user, lecture_id)
    out = []
    for game in db.get_games(lecture_id, released_only=True):
        tries: dict[str, list[m.Attempt]] = {}
        for a in db.get_attempts(game.game_id, user.id):  # oldest first
            tries.setdefault(a.item_id, []).append(a)
        for item in game.items:
            mine, key = tries.get(item.id), game.key.get(item.id)
            if not mine or key is None or mine[0].correct or not marking.is_finished(item, mine):
                continue
            words = next((o.text for o in item.options if o.id == key.response), key.response)
            if game.type == "sequence":
                words = f"Step {words}" if words.isdigit() else words
            out.append(m.Slip(game_id=game.game_id, item_id=item.id, prompt=item.prompt, answer=words,
                              explanation=key.explanation, source=marking.source_of(key)))
    return out


# ---------- Live check-ins (B8) ----------
# A student answers once and only then sees the answer, the explanation and (Why?) the feedback.

def _poll_or_404(poll_id: str) -> m.Poll:
    poll = db.get_poll(poll_id)
    if poll is None:
        raise HTTPException(404, "Poll not found")
    return poll


def _answered(poll: m.Poll, user: m.User) -> bool:
    return bool(db.get_attempts(poll.id, user.id))


@router.get("/student/lectures/{lecture_id}/poll", response_model=m.StudentPoll | None)
async def current_poll(lecture_id: str, user: m.User = Depends(student_user)) -> m.StudentPoll | None:
    """The poll open now for this lecture, without its answer, or null."""
    from app import live

    lecture_access(user, lecture_id)
    if db.get_lecture(lecture_id) is None:
        raise HTTPException(404, "Lecture not found")
    await live.close_due(lecture_id)
    poll = live.open_now(lecture_id)
    question = db.get_question(poll.question_id) if poll else None
    if poll is None or question is None:
        return None
    item = question.item.model_copy(update={"prompt": poll.prompt})  # the lecturer may have edited it
    return m.StudentPoll(poll_id=poll.id, item=item, closes_at=poll.closes_at)


@router.post("/student/polls/{poll_id}/answer", response_model=m.PollAnswerOut)
async def answer_poll(poll_id: str, body: m.PollAnswerIn, user: m.User = Depends(student_user)) -> m.PollAnswerOut:
    """One try. Stored as an Attempt (game_id = poll id, item_id = question id).
    A poll whose time ran out can still be answered later, until the lecturer ends the lecture
    (a student may have been busy listening). A stopped poll cannot: the lecturer withdrew it."""
    from app import live

    poll = _poll_or_404(poll_id)
    lecture_access(user, poll.lecture_id)
    await live.close_due(poll.lecture_id)
    poll = db.get_poll(poll_id)
    late = poll.status == "closed"
    if poll.status == "stopped" or (late and db.lecture_ended(poll.lecture_id)):
        raise HTTPException(409, "This poll has closed")
    question = db.get_question(poll.question_id)
    options = {o.id: o.text for o in question.item.options}
    if body.response not in options:
        raise HTTPException(422, "That is not one of the options")
    correct = body.response == question.key.response

    def first_try(earlier: list[m.Attempt]) -> m.Attempt | None:
        if earlier:
            return None
        return m.Attempt(user_id=user.id, game_id=poll.id, item_id=question.id, fact_id=question.key.fact_id,
                         response=body.response, correct=correct, try_number=1, at=db.now())

    if db.add_try(user.id, poll.id, question.id, first_try) is None:
        raise HTTPException(409, "You have already answered this poll")
    if not late:
        live.check_alert(poll)  # the instant alert is about the live poll only
    return m.PollAnswerOut(correct=correct, answer=question.key.response,
                           answer_text=options[question.key.response], explanation=question.feedback.explanation)


@router.get("/student/polls/{poll_id}/why", response_model=m.Feedback)
def why(poll_id: str, user: m.User = Depends(student_user)) -> m.Feedback:
    """The explanation and slide quote, only after answering. Recorded as a Why press (once)."""
    poll = _poll_or_404(poll_id)
    lecture_access(user, poll.lecture_id)
    if not _answered(poll, user):
        raise HTTPException(409, "Answer the poll first")
    db.add_press(m.PollPress(user_id=user.id, poll_id=poll.id, kind="why", at=db.now()))
    return db.get_question(poll.question_id).feedback


@router.post("/student/polls/{poll_id}/confused", status_code=204)
def confused(poll_id: str, user: m.User = Depends(student_user)) -> Response:
    """A Still confused press, after answering, at most once per student per poll."""
    from app import live

    poll = _poll_or_404(poll_id)
    lecture_access(user, poll.lecture_id)
    if not _answered(poll, user):
        raise HTTPException(409, "Answer the poll first")
    if db.add_press(m.PollPress(user_id=user.id, poll_id=poll.id, kind="confused", at=db.now())):
        live.check_alert(poll)
    return Response(status_code=204)


# ---------- The student's lecture page ----------

@router.get("/student/lectures/{lecture_id}/status", response_model=m.StudentLecture)
def lecture_status(lecture_id: str, user: m.User = Depends(student_user)) -> m.StudentLecture:
    """Title, whether a session is running, and whether the lecturer ended the lecture."""
    lecture_access(user, lecture_id, allow_ended=True)
    lecture = db.get_lecture(lecture_id)
    if lecture is None:
        raise HTTPException(404, "Lecture not found")
    latest = db.latest_join_session(lecture_id)
    ended = latest is not None and latest["ended_at"] is not None
    return m.StudentLecture(lecture_id=lecture_id, title=lecture.title, live=latest is not None and not ended, ended=ended)


@router.get("/student/lectures/{lecture_id}/recap", response_model=list[m.PollRecap])
def recap(lecture_id: str, user: m.User = Depends(student_user)) -> list[m.PollRecap]:
    """This student's own answered polls in this lecture, newest first. Only polls they answered,
    so a right answer is never shown for a poll they did not try."""
    lecture_access(user, lecture_id, allow_ended=True)
    out = []
    for poll in db.get_polls(lecture_id):
        mine = db.get_attempts(poll.id, user.id)
        question = db.get_question(poll.question_id)
        if not mine or question is None:
            continue
        a = mine[0]
        words = {o.id: o.text for o in question.item.options}
        out.append(m.PollRecap(poll_id=poll.id, prompt=poll.prompt, your_answer=words.get(a.response, a.response),
                               right_answer=words.get(question.key.response, question.key.response), correct=a.correct,
                               explanation=question.feedback.explanation, at=a.at))
    return sorted(out, key=lambda r: r.at, reverse=True)


@router.get("/student/lectures/{lecture_id}/missed", response_model=list[m.StudentPoll])
async def missed_polls(lecture_id: str, user: m.User = Depends(student_user)) -> list[m.StudentPoll]:
    """Polls whose time ran out before this student answered, oldest first, to answer later.
    Only while the lecture is running: once the lecturer ends it, the list is empty and the
    student sees their recap instead. Stopped polls are never offered. Only polls from the
    current session, sent after the student joined: a phone joining today never sees last
    night's rehearsal polls."""
    from app import live

    lecture_access(user, lecture_id)
    if db.get_lecture(lecture_id) is None:
        raise HTTPException(404, "Lecture not found")
    await live.close_due(lecture_id)
    if db.lecture_ended(lecture_id):
        return []
    since = ""  # ISO times compare as text
    latest = db.latest_join_session(lecture_id)
    if latest is not None:
        since = latest["started_at"]
    if user.lecture_id is not None:  # a guest: also not before they joined
        with db.connect() as conn:
            row = conn.execute("SELECT joined_at FROM guests WHERE user_id = ?", (user.id,)).fetchone()
        if row is not None:
            since = max(since, row["joined_at"])
    out = []
    for poll in db.get_polls(lecture_id):
        if poll.status != "closed" or poll.sent_at < since or db.get_attempts(poll.id, user.id):
            continue
        question = db.get_question(poll.question_id)
        if question is None:
            continue
        item = question.item.model_copy(update={"prompt": poll.prompt})
        out.append(m.StudentPoll(poll_id=poll.id, item=item, closes_at=poll.closes_at))
    return out
