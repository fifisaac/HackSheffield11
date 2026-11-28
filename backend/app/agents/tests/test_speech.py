# Run from the repo root: .venv/bin/python backend/app/agents/tests/test_speech.py  (no key needed, ElevenLabs is faked)
import asyncio, json, os, sys
sys.path.insert(0, "backend")
import httpx
from pydantic import TypeAdapter
from models import TranscriptSegment
import app.agents.speech as sp


def words(*items):
    """items: (text, start, end) for words; a bare string for an audio event."""
    out = []
    for i, it in enumerate(items):
        if isinstance(it, str):
            out.append({"text": it, "start": 0, "end": 0, "type": "audio_event"})
            continue
        if out and out[-1]["type"] == "word":
            out.append({"text": " ", "start": out[-1]["end"], "end": it[1], "type": "spacing"})
        out.append({"text": it[0], "start": it[1], "end": it[2], "type": "word"})
    return out


# 1. Grouping: sentence ends, long pauses, very long runs, audio events skipped
segs = sp._segments(words(
    ("Hello", 0.0, 0.4), ("class.", 0.5, 0.9),             # sentence end
    ("TCP", 1.0, 1.3), ("is", 1.4, 1.5), ("reliable", 1.6, 2.0),
    "(laughter)",
    ("UDP", 4.0, 4.3), ("is", 4.4, 4.5), ("not?", 4.6, 4.9),  # 2 s pause before UDP
))
got = [(s.id, s.start, s.end, s.text) for s in segs]
assert got == [
    ("t1", 0.0, 0.9, "Hello class."),
    ("t2", 1.0, 2.0, "TCP is reliable"),
    ("t3", 4.0, 4.9, "UDP is not?"),
], got
TypeAdapter(list[TranscriptSegment]).validate_python([s.model_dump() for s in segs])
long = sp._segments(words(*[(f"w{i}", i * 1.0, i * 1.0 + 0.5) for i in range(70)]))
assert len(long) == 3 and all(s.end - s.start <= sp.MAX_SECONDS for s in long), [(s.start, s.end) for s in long]
assert sp._segments([]) == [] and sp._segments(words("(music)")) == []
print("OK  grouping: sentences, pauses, 30 s limit, audio events dropped")

# 2. Real HTTP code against a fake ElevenLabs
os.environ["ELEVENLABS_API_KEY"] = "test-key"
seen, replies = [], []
sp._transport = httpx.MockTransport(lambda req: (seen.append(req), replies.pop(0))[1])
ok = httpx.Response(200, json={"text": "Hi.", "words": words(("Hi.", 0.1, 0.4))})

replies[:] = [httpx.Response(500, text="boom"), ok]
segs = asyncio.run(sp.transcribe(b"RIFF....fake audio"))
assert [s.text for s in segs] == ["Hi."]
req = seen[-1]
body = req.content
assert str(req.url) == "https://api.elevenlabs.io/v1/speech-to-text"
assert req.headers["xi-api-key"] == "test-key"
assert b'name="model_id"\r\n\r\nscribe_v2' in body and b'name="timestamps_granularity"\r\n\r\nword' in body
assert b"RIFF....fake audio" in body
print("OK  request shape right; 500 retried")

for code in (401, 422):
    replies[:] = [httpx.Response(code, text="nope")]; n = len(seen)
    try: asyncio.run(sp.transcribe(b"x")); print("FAIL")
    except RuntimeError as e: assert len(seen) == n + 1; print(f"OK  {code} -> no retry:", str(e)[:50])

replies[:] = [httpx.Response(503, text="busy")] * 2
try: asyncio.run(sp.transcribe(b"x")); print("FAIL")
except RuntimeError as e: print("OK  server errors twice ->", str(e)[:45])

assert asyncio.run(sp.transcribe(b"")) == []
os.environ.pop("ELEVENLABS_API_KEY")
try: asyncio.run(sp.transcribe(b"x")); print("FAIL")
except RuntimeError as e: print("OK  no key ->", e)
print("ALL PASSED")
