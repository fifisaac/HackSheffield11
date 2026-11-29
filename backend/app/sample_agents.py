"""Stand-in agents for demos and frontend work before Person A's agents exist.

Used only when SAMPLE_AGENTS=true is set in .env. They ignore the uploaded file and return the
samples from contracts/samples/, with short delays so the live progress can be seen.
Same signatures as app/agents (see CLAUDE.md).
"""

import asyncio
import json
import time

import models as m
from app import db

DELAY = 1.5  # seconds per step


def _sample(name: str):
    return json.loads((db.SAMPLES / f"{name}.json").read_text(encoding="utf-8"))


def _facts(lecture_id: str, kind: str) -> list[m.Fact]:
    return [
        db.FactAdapter.validate_python({**f, "lecture_id": lecture_id, "review": None})
        for f in _sample("facts") if f["source"]["kind"] == kind
    ]


def parse_slides(pdf: bytes) -> list[m.Slide]:
    time.sleep(DELAY)
    return [m.Slide.model_validate(s) for s in _sample("slides")]


async def extract_facts(lecture_id: str, slides: list[m.Slide]) -> list[m.Fact]:
    await asyncio.sleep(DELAY)
    return _facts(lecture_id, "slide")


async def review_facts(
    facts: list[m.Fact], slides: list[m.Slide], transcript: list[m.TranscriptSegment]
) -> list[m.Fact]:
    await asyncio.sleep(DELAY)
    review = m.Review(verdict="pass", reason="Sample review: supported by the quoted source.")
    return [f.model_copy(update={"review": review}) for f in facts]


async def transcribe(audio: bytes) -> list[m.TranscriptSegment]:
    await asyncio.sleep(DELAY)
    return [m.TranscriptSegment.model_validate(t) for t in _sample("transcript")]


async def spoken_facts(
    lecture_id: str, transcript: list[m.TranscriptSegment], known: list[m.Fact]
) -> list[m.Fact]:
    """The sample spoken facts, pointed at the matching segment of `transcript` by its text."""
    await asyncio.sleep(DELAY)
    out = []
    for f in _facts(lecture_id, "speech"):
        segment = next((t for t in transcript if f.source.quote in t.text), None)
        if segment is not None:
            out.append(f.model_copy(update={"source": f.source.model_copy(update={"ref": segment.id})}))
    return out


async def prepare_questions(lecture_id: str, facts: list[m.Fact]) -> list[m.CheckInQuestion]:
    """Person A's question builder (plain code) without the AI clarity review. So, as the contract
    says when that review cannot run, every question is "borderline": suggested or Ask now, never auto."""
    from app.agents.question_prep import build_questions

    return build_questions(lecture_id, facts)


async def summarise(lecture_id: str, stats: m.PollResult, question: m.CheckInQuestion, fact: m.Fact,
                    timeout: float = 0) -> m.TopicSummary | None:
    """Person A's summary template only, with no AI call."""
    from app.agents.topic_summary import template

    if stats.answered is None or stats.answered < m.MIN_ANSWERS or stats.percent_correct is None:
        return None
    return m.TopicSummary(lecture_id=lecture_id, poll_id=stats.poll_id, fact_id=fact.id,
                          text=template(stats, question, fact), source="template", at=db.now())
