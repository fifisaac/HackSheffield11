"""Speech: a lecture recording becomes timestamped transcript segments (A4), and the
transcript gives facts that were only spoken (A5).

transcribe() sends the audio to ElevenLabs speech to text and never saves it anywhere.
The transcript is untrusted data, like slide text.
"""

import asyncio
import logging
import os
import re

import httpx

from models import Fact, TranscriptSegment

log = logging.getLogger(__name__)

STT_URL = "https://api.elevenlabs.io/v1/speech-to-text"
STT_MODEL = os.environ.get("ELEVENLABS_STT_MODEL", "scribe_v2")
TIMEOUT = 170  # seconds; the pipeline gives each agent 180
TRIES = 2

# How words are grouped into segments: a segment ends after a sentence, at a pause, or when long.
PAUSE = 1.2  # seconds of silence that end a segment
MAX_SECONDS = 30.0
_SENTENCE_END = re.compile(r"[.?!]['\")\]]*$")
_SPACES = re.compile(r"\s+")

_transport: httpx.AsyncBaseTransport | None = None  # tests replace this


async def _request(audio: bytes) -> dict:
    key = os.environ.get("ELEVENLABS_API_KEY")
    if not key:
        raise RuntimeError("ELEVENLABS_API_KEY is not set")
    async with httpx.AsyncClient(timeout=TIMEOUT, transport=_transport) as client:
        r = await client.post(
            STT_URL,
            headers={"xi-api-key": key},
            data={"model_id": STT_MODEL, "timestamps_granularity": "word", "tag_audio_events": "false"},
            files={"file": ("recording", audio, "application/octet-stream")},
        )
    if r.status_code in (401, 402, 403):  # bad key, no credit or missing permission
        raise RuntimeError(f"ElevenLabs refused the request ({r.status_code}): {r.text[:300]}")
    if 400 <= r.status_code < 500:  # e.g. not an audio file; retrying will not help
        raise RuntimeError(f"ElevenLabs could not transcribe this file ({r.status_code}): {r.text[:300]}")
    if r.status_code >= 500:
        raise ValueError(f"ElevenLabs error {r.status_code}: {r.text[:300]}")
    return r.json()


def _segments(words: list[dict]) -> list[TranscriptSegment]:
    """Group ElevenLabs words (with their spacing) into sentence-sized segments."""
    segments: list[TranscriptSegment] = []
    parts: list[str] = []
    start = end = None

    def close() -> None:
        nonlocal parts, start, end
        text = _SPACES.sub(" ", "".join(parts)).strip()
        if text and start is not None:
            segments.append(
                TranscriptSegment(id=f"t{len(segments) + 1}", start=round(start, 2), end=round(end, 2), text=text)
            )
        parts, start, end = [], None, None

    for w in words:
        kind = w.get("type", "word")
        if kind == "audio_event":
            continue
        if kind == "spacing":
            if parts:
                parts.append(w.get("text", " "))
            continue
        w_start, w_end = float(w.get("start", 0.0)), float(w.get("end", 0.0))
        if start is not None and (w_start - end > PAUSE or w_end - start > MAX_SECONDS):
            close()
        if start is None:
            start = w_start
        parts.append(w.get("text", ""))
        end = w_end
        if _SENTENCE_END.search(w.get("text", "")):
            close()
    close()
    return segments


async def transcribe(audio: bytes) -> list[TranscriptSegment]:
    """Return the recording as segments in time order, ids t1, t2, ... (the pipeline renumbers them).

    Raises RuntimeError if no key is set, ElevenLabs refuses the key or the file, or every try failed.
    """
    if not audio:
        return []
    last: Exception | None = None
    for attempt in range(1, TRIES + 1):
        try:
            result = await _request(audio)
            return _segments(result.get("words") or [])
        except RuntimeError:
            raise
        except Exception as exc:  # server error, timeout or broken reply
            last = exc
            log.warning("speech: transcription try %d failed: %s", attempt, exc)
            if attempt < TRIES:
                await asyncio.sleep(1)
    raise RuntimeError(f"Transcription failed: {last}")


async def spoken_facts(
    lecture_id: str, transcript: list[TranscriptSegment], known: list[Fact]
) -> list[Fact]:
    raise NotImplementedError("A5")
