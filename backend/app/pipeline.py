"""Pipeline stages (B2).

    uploaded -> extracting -> reviewing -> building -> ready    (runs in the background after upload)
    awaiting_approval or ready -> building -> ready             (a rebuild, or a lecture uploaded
                                                                 before facts were approved automatically)

Every step is written to the lecture's event log, which is also the live progress stream.
Agent output is untrusted: it is checked against models.py, every fact is forced to pending
(then approved only if the reviewer and the grounding check both pass it; the lecturer can
change any decision), and every fact and transcript segment gets a fresh unique id.
"""

import asyncio
import inspect
import os
import time
from types import ModuleType
from typing import Any

from pydantic import TypeAdapter

import models as m
from app import db
from app import games as builders
from app.agents.slide_notes import check_by_eye

AGENT_TIMEOUT = 180.0  # seconds; a hung model call fails the step instead of waiting forever

SlidesAdapter = TypeAdapter(list[m.Slide])
FactsAdapter = TypeAdapter(list[m.Fact])
SegmentsAdapter = TypeAdapter(list[m.TranscriptSegment])
GamesAdapter = TypeAdapter(list[m.Game])


class AgentFailed(Exception):
    def __init__(self, agent: str, reason: str):
        super().__init__(reason)
        self.agent = agent


class GateClosed(Exception):
    """The lecture is not in a state where this can happen. Sent to the browser as 409."""


def using_sample_agents() -> bool:
    return os.environ.get("SAMPLE_AGENTS", "").strip().lower() == "true"


def get_agents() -> ModuleType:
    """Person A's agents, or the sample stand-ins when SAMPLE_AGENTS=true."""
    if using_sample_agents():
        from app import sample_agents
        return sample_agents
    from app import agents
    return agents


def log(lecture_id: str, stage: m.Stage, agent: str, message: str) -> None:
    db.add_event(m.Event(lecture_id=lecture_id, stage=stage, agent=agent, message=message, at=db.now()))


def advance(lecture_id: str, stage: m.Stage) -> None:
    db.set_stage(lecture_id, stage)


async def call(agent: str, fn: Any, *args: Any) -> tuple[Any, float]:
    """Runs one agent with a time limit. Plain functions run in a thread so they do not block the server.
    Returns the result and the seconds it took."""
    start = time.monotonic()
    try:
        work = fn(*args) if inspect.iscoroutinefunction(fn) else asyncio.to_thread(fn, *args)
        result = await asyncio.wait_for(work, timeout=AGENT_TIMEOUT)
    except asyncio.TimeoutError:
        raise AgentFailed(agent, f"timed out after {AGENT_TIMEOUT:g} s") from None
    except NotImplementedError as e:
        raise AgentFailed(agent, f"not built yet ({e})") from None
    except Exception as e:  # the message only; never a stack trace
        raise AgentFailed(agent, f"{type(e).__name__}: {e}") from None
    return result, time.monotonic() - start


def checked(agent: str, adapter: TypeAdapter, value: Any) -> Any:
    try:
        return adapter.validate_python(value)
    except Exception as e:
        raise AgentFailed(agent, f"returned data in the wrong shape ({e.__class__.__name__})") from None


def clean_facts(lecture_id: str, facts: list[m.Fact], keep: set[str] = frozenset()) -> list[m.Fact]:
    """Pending, not edited, this lecture, and a unique id (ids in `keep` were given out by us already)."""
    out, seen = [], set()
    for f in facts:
        fid = f.id if f.id in keep and f.id not in seen else db.new_id("f")
        seen.add(fid)
        out.append(f.model_copy(update={"id": fid, "lecture_id": lecture_id, "approval": "pending", "edited": False}))
    return out


def _squash(text: str) -> str:
    return " ".join(text.split())


def check_grounding(lecture_id: str, stage: m.Stage, facts: list[m.Fact], slides: list[m.Slide],
                    transcript: list[m.TranscriptSegment]) -> list[m.Fact]:
    """Safety net after the reviewer: a quote that is not in its source, ignoring whitespace, is rejected by code."""
    texts = {("slide", str(s.number)): s.text for s in slides}
    texts |= {("speech", t.id): t.text for t in transcript}
    out, missing = [], 0
    for f in facts:
        source = texts.get((f.source.kind, f.source.ref))
        if source is None or _squash(f.source.quote) not in _squash(source):
            missing += 1
            f = f.model_copy(update={"review": m.Review(
                verdict="reject", reason="The quote was not found in its source (checked by code).")})
        out.append(f)
    log(lecture_id, stage, "grounding",
        f"All {len(facts)} quotes found in their sources" if not missing
        else f"{missing} of {len(facts)} quotes not found in their sources; marked reject")
    return out


def verdicts(facts: list[m.Fact]) -> str:
    counts = {v: sum(1 for f in facts if f.review and f.review.verdict == v) for v in ("pass", "flag", "reject")}
    return ", ".join(f"{n} {v}" for v, n in counts.items())


def auto_approve(facts: list[m.Fact]) -> list[m.Fact]:
    """Facts that passed both the reviewer and the grounding check are approved automatically.
    Flagged and rejected facts stay pending and are never used unless the lecturer approves one.
    A decision the lecturer already made is never changed."""
    return [f.model_copy(update={"approval": "approved"})
            if f.approval == "pending" and f.review is not None and f.review.verdict == "pass" else f
            for f in facts]


async def run(lecture_id: str) -> None:
    """From an uploaded PDF to a ready lecture: facts checked and approved automatically, check-in
    questions written and games built (not released). Started in the background by the upload route."""
    agents = get_agents()
    stage: m.Stage = "uploaded"
    try:
        if using_sample_agents():
            log(lecture_id, stage, "system", "Using sample agents (SAMPLE_AGENTS=true): the file is not read")
        pdf = db.get_pdf(lecture_id) or b""

        out, secs = await call("parser", agents.parse_slides, pdf)
        slides = checked("parser", SlidesAdapter, out)
        if not slides:
            raise AgentFailed("parser", "found no slides in the file")
        db.save_slides(lecture_id, slides)
        log(lecture_id, stage, "parser", f"Read {len(slides)} slides ({secs:.1f} s)")
        if note := check_by_eye(slides):
            log(lecture_id, stage, "parser", note)

        stage = "extracting"
        advance(lecture_id, stage)
        out, secs = await call("extractor", agents.extract_facts, lecture_id, slides)
        facts = clean_facts(lecture_id, checked("extractor", FactsAdapter, out))
        log(lecture_id, stage, "extractor", f"Found {len(facts)} candidate facts ({secs:.1f} s)")

        stage = "reviewing"
        advance(lecture_id, stage)
        transcript = db.get_transcript(lecture_id)
        out, secs = await call("reviewer", agents.review_facts, facts, slides, transcript)
        reviewed = clean_facts(lecture_id, checked("reviewer", FactsAdapter, out), keep={f.id for f in facts})
        log(lecture_id, stage, "reviewer", f"Reviewed {len(reviewed)} facts: {verdicts(reviewed)} ({secs:.1f} s)")
        reviewed = auto_approve(check_grounding(lecture_id, stage, reviewed, slides, transcript))
        db.save_facts(reviewed)
        approved = sum(f.approval == "approved" for f in reviewed)
        log(lecture_id, stage, "system",
            f"Approved {approved} facts that passed both checks; left out {len(reviewed) - approved}")

        log(lecture_id, stage, "question_prep", "Writing check-in questions")
        await prepare_bank(lecture_id)  # before the games, so the lecture is complete when it reads "ready"
        await auto_build(lecture_id)
    except AgentFailed as e:
        advance(lecture_id, "failed")
        log(lecture_id, "failed", e.agent, f"Failed: {e}")
    except Exception as e:
        advance(lecture_id, "failed")
        log(lecture_id, "failed", "system", f"Failed: unexpected {type(e).__name__}")


async def prepare_bank(lecture_id: str) -> None:
    """The live check-in question bank, from the facts the reviewer passed (no lecturer step: the
    contract's exception to rule 3). Never fails the lecture: a failure is only logged."""
    stage = db.get_lecture(lecture_id).stage
    try:
        facts = db.get_facts(lecture_id)
        out, secs = await call("question_prep", get_agents().prepare_questions, lecture_id, facts)
        questions = checked("question_prep", TypeAdapter(list[m.CheckInQuestion]), out)
        db.save_questions(lecture_id, questions)
        passed = sum(q.check.verdict == "pass" for q in questions)
        log(lecture_id, stage, "question_prep",
            f"Prepared {len(questions)} check-in questions: {passed} pass, {len(questions) - passed} borderline ({secs:.1f} s)")
    except AgentFailed as e:
        log(lecture_id, stage, "question_prep", f"Check-in questions not prepared: {e}")
    except Exception as e:  # anything else: still only logged, the lecture is unaffected
        log(lecture_id, stage, "question_prep", f"Check-in questions not prepared: unexpected {type(e).__name__}")
    finally:
        from app import live
        live.reset(lecture_id)  # the next live call builds timing from the new bank


async def auto_build(lecture_id: str) -> None:
    """The end of an upload: games from the approved facts, then "ready" with a one-line summary.
    The lecture is ready even with no games, so its questions can still be used live."""
    try:
        if db.get_facts(lecture_id, approved_only=True):
            await build(lecture_id, allowed={"reviewing"}, on_fail="ready")
        else:
            advance(lecture_id, "ready")
            log(lecture_id, "ready", "system", "No games: no facts passed the checks")
    except GateClosed as e:  # only if something else changed the stage meanwhile
        advance(lecture_id, "ready")
        log(lecture_id, "ready", "system", f"No games: {e}")
    except AgentFailed:
        pass  # build() moved the lecture to "ready" and logged why
    # No await between the last stage change and this line, so the progress stream (which stops
    # at "ready") still sends it.
    questions, games = len(db.get_questions(lecture_id)), len(db.get_games(lecture_id))
    log(lecture_id, "ready", "system",
        f"{questions} question{'s' if questions != 1 else ''} and {games} game{'s' if games != 1 else ''} ready")


async def build(lecture_id: str, allowed: set[str] | None = None, on_fail: m.Stage | None = None) -> list[m.Game]:
    """Games from the approved facts only. Started by the upload (auto_build) or by the lecturer
    (a rebuild, or a lecture uploaded before facts were approved automatically). If building
    fails, the lecture goes back to `on_fail`, by default the stage it was in."""
    lecture = db.get_lecture(lecture_id)
    on_fail = on_fail or (lecture.stage if lecture and lecture.stage in ("awaiting_approval", "ready") else "awaiting_approval")
    approved = db.get_facts(lecture_id, approved_only=True)
    if not approved:
        raise GateClosed("Approve at least one fact before building games")
    if not db.set_stage_if(lecture_id, allowed or {"awaiting_approval", "ready"}, "building"):
        raise GateClosed("This lecture is not waiting for approval, or is already building")
    log(lecture_id, "building", "system", f"Building games from {len(approved)} approved facts")
    try:
        out, secs = await call("builder", builders.build_games, lecture_id, approved)
        games = checked("builder", GamesAdapter, out)
        allowed = {f.id for f in approved}
        for g in games:
            if g.lecture_id != lecture_id or any(a.fact_id not in allowed for a in g.key.values()):
                raise AgentFailed("builder", f"game {g.game_id} uses a fact that is not approved")
        db.replace_unreleased_games(lecture_id, games)
    except AgentFailed as e:
        advance(lecture_id, on_fail)  # nothing was saved; the lecturer can try again
        log(lecture_id, on_fail, e.agent, f"Building failed: {e}")
        raise
    advance(lecture_id, "ready")
    log(lecture_id, "ready", "builder", f"{len(games)} new games ready to preview ({secs:.1f} s)")
    return db.get_games(lecture_id)


async def add_audio(lecture_id: str, audio: bytes) -> list[m.TranscriptSegment]:
    """Transcribes a recording and adds the points only spoken as pending facts. The audio is not kept.
    A failure here does not fail the lecture; the slides' facts are unaffected."""
    agents = get_agents()
    stage = db.get_lecture(lecture_id).stage
    out, secs = await call("parser", agents.transcribe, audio)
    segments = [s.model_copy(update={"id": db.new_id("t")}) for s in checked("parser", SegmentsAdapter, out)]
    db.add_transcript(lecture_id, segments)
    log(lecture_id, stage, "parser", f"Transcribed the recording into {len(segments)} segments ({secs:.1f} s)")

    transcript = db.get_transcript(lecture_id)
    known = db.get_facts(lecture_id)
    out, secs = await call("extractor", agents.spoken_facts, lecture_id, segments, known)
    spoken = clean_facts(lecture_id, checked("extractor", FactsAdapter, out))
    log(lecture_id, stage, "extractor", f"Found {len(spoken)} points only spoken ({secs:.1f} s)")
    if spoken:
        slides = db.get_slides(lecture_id)
        out, secs = await call("reviewer", agents.review_facts, spoken, slides, transcript)
        reviewed = clean_facts(lecture_id, checked("reviewer", FactsAdapter, out), keep={f.id for f in spoken})
        log(lecture_id, stage, "reviewer", f"Reviewed {len(reviewed)} spoken facts: {verdicts(reviewed)} ({secs:.1f} s)")
        db.save_facts(check_grounding(lecture_id, stage, reviewed, slides, transcript))
    return transcript
