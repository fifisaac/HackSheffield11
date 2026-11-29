"""/lectures, including events, slides, audio, transcript, facts, build, games, dashboard (B1, B2). See contracts/CONTRACTS.md."""

import asyncio
from collections.abc import AsyncIterator

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse

import models as m
from app import db, pipeline
from app.deps import lecturer_user
from app.games import marking

router = APIRouter(dependencies=[Depends(lecturer_user)])

FINISHED: set[m.Stage] = {"ready", "failed"}


def _lecture_or_404(lecture_id: str, user: m.User) -> m.Lecture:
    """The lecture if it exists and belongs to this lecturer. Someone else's lecture is a 404,
    so its existence is not given away."""
    lecture = db.get_lecture(lecture_id)
    if lecture is None or db.lecture_owner(lecture_id) != user.id:
        raise HTTPException(404, "Lecture not found")
    return lecture


@router.post("/lectures", response_model=m.Lecture)
async def upload_lecture(
    background: BackgroundTasks, file: UploadFile = File(...), title: str = Form(...),
    user: m.User = Depends(lecturer_user),
) -> m.Lecture:
    """Returns straight away; the pipeline runs in the background and reports through /events."""
    pdf = await file.read()
    if not pdf.startswith(b"%PDF"):
        raise HTTPException(400, "Upload a PDF file")
    title = title.strip()
    if not title:
        raise HTTPException(400, "Give the lecture a title")
    lecture = db.create_lecture(title, pdf, user.id)
    pipeline.log(lecture.id, "uploaded", "system", "Slides uploaded")
    background.add_task(pipeline.run, lecture.id)
    return lecture


@router.get("/lectures", response_model=list[m.Lecture])
def list_lectures(user: m.User = Depends(lecturer_user)) -> list[m.Lecture]:
    """This lecturer's lectures, newest first, at any stage."""
    return db.list_lectures(newest_first=True, lecturer_id=user.id)


@router.get("/lectures/{lecture_id}", response_model=m.Lecture)
def get_lecture(lecture_id: str, user: m.User = Depends(lecturer_user)) -> m.Lecture:
    return _lecture_or_404(lecture_id, user)


MAX_TITLE = 200


class LecturePatch(m.Model):
    title: str


@router.patch("/lectures/{lecture_id}", response_model=m.Lecture)
def rename_lecture(lecture_id: str, patch: LecturePatch, user: m.User = Depends(lecturer_user)) -> m.Lecture:
    """Renames the lecture. Students see the new title too."""
    _lecture_or_404(lecture_id, user)
    title = " ".join(patch.title.split())
    if not title:
        raise HTTPException(422, "Give the lecture a title")
    if len(title) > MAX_TITLE:
        raise HTTPException(422, f"The title can be at most {MAX_TITLE} characters")
    return db.set_title(lecture_id, title)


@router.get("/lectures/{lecture_id}/events")
async def lecture_events(lecture_id: str, request: Request, user: m.User = Depends(lecturer_user)) -> StreamingResponse:
    """Server-sent events. Sends the log so far, then new events as they are added.
    Closes once the lecture is ready or failed and everything has been sent."""
    _lecture_or_404(lecture_id, user)

    async def stream() -> AsyncIterator[str]:
        seq = 0
        while not await request.is_disconnected():
            for seq, event in db.get_events(lecture_id, after=seq):
                yield f"data: {event.model_dump_json()}\n\n"
            lecture = db.get_lecture(lecture_id)
            if lecture is None or lecture.stage in FINISHED:
                return
            await asyncio.sleep(1)

    return StreamingResponse(
        stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"}
    )


@router.get("/lectures/{lecture_id}/slides", response_model=list[m.Slide])
def get_slides(lecture_id: str, user: m.User = Depends(lecturer_user)) -> list[m.Slide]:
    _lecture_or_404(lecture_id, user)
    return db.get_slides(lecture_id)


@router.post("/lectures/{lecture_id}/audio", response_model=list[m.TranscriptSegment])
async def upload_audio(lecture_id: str, user: m.User = Depends(lecturer_user), file: UploadFile = File(...)) -> list[m.TranscriptSegment]:
    """Transcribes the recording, adds facts that were only spoken (pending), and returns the whole
    transcript. The recording itself is not stored."""
    lecture = _lecture_or_404(lecture_id, user)
    audio = await file.read()
    if not audio:
        raise HTTPException(400, "The audio file is empty")
    try:
        return await pipeline.add_audio(lecture_id, audio)
    except pipeline.AgentFailed as e:
        pipeline.log(lecture_id, lecture.stage, e.agent, f"Audio failed: {e}")
        raise HTTPException(502, f"Audio failed: {e}") from None


@router.get("/lectures/{lecture_id}/transcript", response_model=list[m.TranscriptSegment])
def get_transcript(lecture_id: str, user: m.User = Depends(lecturer_user)) -> list[m.TranscriptSegment]:
    _lecture_or_404(lecture_id, user)
    return db.get_transcript(lecture_id)


@router.get("/lectures/{lecture_id}/facts", response_model=list[m.Fact])
def get_facts(lecture_id: str, user: m.User = Depends(lecturer_user)) -> list[m.Fact]:
    _lecture_or_404(lecture_id, user)
    return db.get_facts(lecture_id)


@router.post("/lectures/{lecture_id}/build", response_model=list[m.Game])
async def build_games(lecture_id: str, user: m.User = Depends(lecturer_user)) -> list[m.Game]:
    """The approval gate: 409 unless the lecture is awaiting approval (or ready, to rebuild)
    and has at least one approved fact. Only approved facts reach the games."""
    _lecture_or_404(lecture_id, user)
    try:
        return await pipeline.build(lecture_id)
    except pipeline.GateClosed as e:
        raise HTTPException(409, str(e)) from None
    except pipeline.AgentFailed as e:
        raise HTTPException(502, f"Building failed: {e}") from None


@router.get("/lectures/{lecture_id}/games", response_model=list[m.Game])
def get_games(lecture_id: str, user: m.User = Depends(lecturer_user)) -> list[m.Game]:
    _lecture_or_404(lecture_id, user)
    return db.get_games(lecture_id)


@router.get("/lectures/{lecture_id}/dashboard", response_model=m.Dashboard)
def dashboard(lecture_id: str, user: m.User = Depends(lecturer_user)) -> m.Dashboard:
    """Class totals only. Fact results count first tries only, in games and in live polls.
    students_total is the people in this lecture: guests who joined it by QR code, plus anyone who
    took part (opened a game, answered a game or a poll). Demo accounts that never took part do
    not count."""
    _lecture_or_404(lecture_id, user)
    active: set[str] = set()
    games: list[m.GameEngagement] = []
    results: dict[str, m.FactResult] = {}
    for game in db.get_games(lecture_id):
        attempts = db.get_attempts(game.game_id)
        opened = db.openers(game.game_id) | {a.user_id for a in attempts}
        active |= opened
        tries: dict[tuple[str, str], list[m.Attempt]] = {}  # (user, item) -> attempts, oldest first
        for a in attempts:
            tries.setdefault((a.user_id, a.item_id), []).append(a)
            if a.try_number == 1:
                r = results.setdefault(a.fact_id, m.FactResult(fact_id=a.fact_id, attempts=0, correct=0))
                r.attempts += 1
                r.correct += a.correct
        # Completed: every item finished, whether solved or revealed.
        completed = sum(
            1 for user in {a.user_id for a in attempts}
            if all(marking.is_finished(item, tries.get((user, item.id), [])) for item in game.items)
        )
        games.append(m.GameEngagement(game_id=game.game_id, opened=len(opened), completed=completed))
    for poll in db.get_polls(lecture_id):  # answering a live poll counts as taking part
        for a in db.get_attempts(poll.id):
            active.add(a.user_id)
            if a.try_number == 1:  # a poll answer is a first try at its fact, like a game's
                r = results.setdefault(a.fact_id, m.FactResult(fact_id=a.fact_id, attempts=0, correct=0))
                r.attempts += 1
                r.correct += a.correct
    known = db.student_ids(lecture_id)  # accounts still in the file, plus this lecture's guests
    people = (db.guest_ids(lecture_id) | active) & known
    return m.Dashboard(
        students_total=len(people),
        students_active=len(active & known),
        games=games,
        facts=list(results.values()),
    )
