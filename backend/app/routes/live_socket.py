"""WS /api/lectures/{id}/live (B8): the live lecture, for its own lecturer only.

Browser -> server: binary frames of 16 kHz mono 16-bit PCM, {"type":"slide","number":N} and
{"type":"mode","mode":...} (LiveIn). Server -> browser: LiveOut messages (contracts/types.ts).

Audio goes to live_transcribe (A6) and is never stored. Each finished sentence gets a fresh id,
is saved to the transcript, matched to the slide facts (LiveCoverage, A5) and given to the timing
agent (A9), which may answer with an auto poll or a suggestion card. The slide follows the talk
(A10, SlideFollower): when the sentences move on to another slide, the lecture moves with them and
the screens are told; the lecturer's own Prev / Next wins for 30 s. A sentence that is on topic
but covers no known fact may become a spoken-point question in the background (A8), which can
only ever be suggested. A tick once a second closes polls whose time is up, expires cards, spots
pauses and pushes poll totals, alerts and summaries to the lecturer's screen.
"""

import asyncio
import json
import time
from urllib.parse import urlparse

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import TypeAdapter, ValidationError

import models as m
from app import db, live, pipeline
from app.agents.slide_follow import SlideFollower
from app.agents.timing import AutoPoll

router = APIRouter()

TICK_SECONDS = 1.0
RESULTS_EVERY = 3.0  # seconds between poll totals while a poll is open
PAUSE = 3.0  # seconds of quiet after a sentence before the coverage buffer is sent to the AI
USE_LLM = True  # the AI coverage matcher; tests turn it off
TRANSCRIBE = None  # tests put a fake live_transcribe here
MODE = TypeAdapter(m.PollMode)


def _transcriber():
    if TRANSCRIBE is not None:
        return TRANSCRIBE
    from app.agents.speech import live_transcribe
    return live_transcribe


def _same_site(ws: WebSocket) -> bool:
    """A browser always sends Origin; it must be this site (through the dev proxy, the proxy's).
    Without Origin it is not a browser, so it cannot be riding a student's or lecturer's cookie."""
    origin = ws.headers.get("origin")
    return origin is None or urlparse(origin).netloc == ws.headers.get("host")


@router.websocket("/lectures/{lecture_id}/live")
async def live_socket(ws: WebSocket, lecture_id: str) -> None:
    user = db.session_user(ws.cookies.get("session") or "")
    if (user is None or user.role != "lecturer" or db.lecture_owner(lecture_id) != user.id
            or not _same_site(ws)):
        await ws.close(code=1008)  # policy violation: not this lecture's lecturer
        return
    await ws.accept()
    await Live(ws, lecture_id).run()


class Live:
    """One lecturer screen's live connection."""

    def __init__(self, ws: WebSocket, lecture_id: str):
        from app.agents.coverage import LiveCoverage

        self.ws, self.lecture_id = ws, lecture_id
        self.session = live.session(lecture_id)
        self.timing = self.session.timing
        facts = [f for f in db.get_facts(lecture_id) if f.approval != "rejected"]
        self.facts = facts
        self.coverage = LiveCoverage(lecture_id, facts, db.get_slides(lecture_id), use_llm=USE_LLM)
        self.audio: asyncio.Queue[bytes | None] = asyncio.Queue()
        self.slide: int | None = None
        self.last_sentence: float | None = None  # monotonic time of the last finished sentence
        self.flushed_after: float | None = None
        self.last_results = 0.0
        self.spoken_busy = False
        self.follow = SlideFollower()
        self.background: set[asyncio.Task] = set()

    # ---------- Running ----------

    async def run(self) -> None:
        self.session.sockets.add(self.ws)
        tasks = [asyncio.create_task(self.receive()), asyncio.create_task(self.transcribe()),
                 asyncio.create_task(self.tick_forever())]
        try:
            await tasks[0]  # the lecturer's screen decides when it ends
        finally:
            self.session.sockets.discard(self.ws)
            for t in tasks[1:] + list(self.background):
                t.cancel()
            await asyncio.gather(*tasks[1:], *self.background, return_exceptions=True)

    async def receive(self) -> None:
        try:
            while True:
                message = await self.ws.receive()
                if message["type"] == "websocket.disconnect":
                    return
                if message.get("bytes") is not None:
                    await self.audio.put(message["bytes"])
                elif message.get("text") is not None:
                    await self.on_text(message["text"])
        except WebSocketDisconnect:
            return
        finally:
            await self.audio.put(None)  # ends live_transcribe

    async def on_text(self, text: str) -> None:
        try:
            data = json.loads(text)
            kind = data["type"]
        except (ValueError, KeyError, TypeError):
            return  # not a LiveIn message: ignored
        if kind == "slide" and isinstance(data.get("number"), int) and data["number"] >= 1:
            self.follow.manual(data["number"], time.monotonic())
            self.slide = data["number"]
            await self.handle(self.timing.on_slide(self.slide))
            await self.flush()  # a slide change sends the buffer to the AI at once
        elif kind == "mode":
            try:
                mode = MODE.validate_python(data.get("mode"))
            except ValidationError:
                return
            db.save_live_settings(m.LiveSettings(lecture_id=self.lecture_id, mode=mode))
            self.timing.set_mode(mode)
        elif kind == "pace" and isinstance(data.get("pace"), str):
            self.timing.set_pace(data["pace"])  # "normal" or "demo"; anything else is ignored

    async def audio_chunks(self):
        while (chunk := await self.audio.get()) is not None:
            yield chunk

    async def transcribe(self) -> None:
        try:
            async for update in _transcriber()(self.audio_chunks()):
                if isinstance(update, m.TranscriptSegment):
                    await self.on_sentence(update)
                else:  # Partial: words so far, never stored
                    self.timing.on_partial(update.text)
                    await live.push(self.lecture_id, {"type": "partial", "text": update.text})
        except RuntimeError as e:  # no key, ElevenLabs refused or failed: say so and end the session
            self.log("system", f"Live transcription stopped: {e}")
            await self.ws.close(code=1011, reason="Live transcription is not available")

    async def on_sentence(self, raw: m.TranscriptSegment) -> None:
        segment = raw.model_copy(update={"id": db.new_id("t")})  # ids restart at t1 in every session
        db.add_transcript(self.lecture_id, [segment])
        self.last_sentence = time.monotonic()
        await live.push(self.lecture_id, {"type": "segment", "segment": segment.model_dump()})
        coverage = self.coverage.add(segment, self.slide)
        await live.push(self.lecture_id, {"type": "coverage", "coverage": coverage.model_dump()})
        await self.handle(self.timing.on_segment(segment, coverage))
        # Which slide the sentence is about, judged without leaning to the slide on screen.
        guess = self.coverage.words.slide_guess(self.lecture_id, segment, near=self.slide)
        moved = self.follow.on_coverage(guess, time.monotonic())
        if moved is not None and moved != self.slide:  # the talk moved on: follow it
            self.slide = moved
            await live.push(self.lecture_id, {"type": "slide", "number": moved, "auto": True})
            await self.handle(self.timing.on_slide(moved))
            await self.flush()
        if coverage.on_topic and not coverage.fact_ids and self.slide is not None and not self.spoken_busy:
            self.spoken_busy = True
            self.spawn(self.spoken_question(segment, self.slide))
        if self.coverage.due():
            await self.flush()

    async def flush(self) -> None:
        """The AI's better verdict on the buffered sentences (LiveCoverage); none if it failed."""
        for coverage in await self.coverage.flush():
            await live.push(self.lecture_id, {"type": "coverage", "coverage": coverage.model_dump()})
            await self.handle(self.timing.on_coverage(coverage))

    async def spoken_question(self, segment: m.TranscriptSegment, slide: int) -> None:
        """A8 in the background: a point only said aloud may become a question, only ever suggested."""
        from app.agents.question_prep import prepare_spoken_question

        try:
            made = await prepare_spoken_question(self.lecture_id, segment, slide, self.facts)
            if made is not None:
                fact, question = made
                db.save_facts([fact])  # pending: only the lecturer's ask sends it
                db.update_question(question)
                self.log("question_prep", f"Spoken point on slide {slide} became a question to suggest")
                await self.handle(self.timing.add_question(question))
        except Exception as e:  # noqa: BLE001 - optional; never ends the live session
            self.log("question_prep", f"No question from a spoken point: {type(e).__name__}")
        finally:
            self.spoken_busy = False

    # ---------- Timing's answers ----------

    async def handle(self, outputs: list) -> None:
        for out in outputs:
            if isinstance(out, AutoPoll):
                try:
                    poll = live.open_poll(self.lecture_id, out.question, "auto")
                except ValueError:  # never a spoken-point question
                    poll = None
                if poll is not None:
                    await live.push(self.lecture_id, {"type": "poll_opened", "poll": poll.model_dump()})
            elif isinstance(out, m.PollSuggestion):
                question = db.get_question(out.question_id)
                await live.push(self.lecture_id, {"type": "suggestion", "suggestion": out.model_dump(),
                                                   "question": question.model_dump() if question else None})
            elif isinstance(out, m.PollDecision):  # a card nobody answered
                db.add_decision(out)
                if out.action == "expired":
                    await live.push(self.lecture_id, {"type": "suggestion_expired", "suggestion_id": out.suggestion_id})

    # ---------- Once a second ----------

    async def tick_forever(self) -> None:
        while True:
            await asyncio.sleep(TICK_SECONDS)
            try:
                await self.tick()
            except Exception as e:  # noqa: BLE001 - one bad tick must not end the session
                self.log("system", f"Live tick failed: {type(e).__name__}")

    async def tick(self) -> None:
        for poll in await live.close_due(self.lecture_id):  # time up: final totals
            await live.push(self.lecture_id, {"type": "poll_results", "result": live.stats(poll).model_dump()})
        now = time.monotonic()
        if (self.last_sentence is not None and now - self.last_sentence >= PAUSE
                and self.flushed_after != self.last_sentence):
            self.flushed_after = self.last_sentence  # a pause: the AI verdict before timing decides
            await self.flush()
        await self.handle(self.timing.tick())
        open_poll = live.open_now(self.lecture_id)
        if open_poll is not None and now - self.last_results >= RESULTS_EVERY:
            self.last_results = now
            await live.push(self.lecture_id, {"type": "poll_results", "result": live.stats(open_poll).model_dump()})
        for alert in db.get_alerts(self.lecture_id):
            if alert.poll_id not in self.session.sent_alerts:
                self.session.sent_alerts.add(alert.poll_id)
                await live.push(self.lecture_id, {"type": "alert", "alert": alert.model_dump()})
        for summary in db.get_summaries(self.lecture_id):
            if summary.poll_id not in self.session.sent_summaries:
                self.session.sent_summaries.add(summary.poll_id)
                await live.push(self.lecture_id, {"type": "summary", "summary": summary.model_dump()})

    # ---------- Helpers ----------

    def spawn(self, coro) -> None:
        task = asyncio.create_task(coro)
        self.background.add(task)
        task.add_done_callback(self.background.discard)

    def log(self, agent: str, message: str) -> None:
        pipeline.log(self.lecture_id, db.get_lecture(self.lecture_id).stage, agent, message)
