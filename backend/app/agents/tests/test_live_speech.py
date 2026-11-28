# Run from the repo root: .venv/bin/python backend/app/agents/tests/test_live_speech.py  (no key needed, ElevenLabs is faked)
import asyncio, base64, json, os, sys
sys.path.insert(0, "backend")
import app.agents.speech as sp

sp.FINAL_WAIT, sp.QUIET = 1.5, 0.3  # keep the test quick


def word_list(*items):
    out = []
    for text, start, end in items:
        if out:
            out.append({"text": " ", "start": out[-1]["end"], "end": start, "type": "spacing"})
        out.append({"text": text, "start": start, "end": end, "type": "word"})
    return out


class FakeWS:
    """Plays a script: after the Nth audio message is received, send these messages back."""

    def __init__(self, script, hello=None):
        self.script, self.sent, self.inbox = script, [], asyncio.Queue()
        self.inbox.put_nowait(json.dumps(hello or {"message_type": "session_started", "session_id": "s"}))

    async def __aenter__(self): return self
    async def __aexit__(self, *a): self.closed = True

    async def send(self, raw):
        msg = json.loads(raw)
        self.sent.append(msg)
        for m in self.script.get(len(self.sent), []):
            self.inbox.put_nowait(json.dumps(m))

    async def recv(self):
        return await self.inbox.get()


async def mic(n_bytes, piece=3000):
    """Fake microphone: n_bytes of PCM in odd-sized pieces."""
    for i in range(0, n_bytes, piece):
        yield bytes(min(piece, n_bytes - i))
        await asyncio.sleep(0)


async def collect(ws, audio):
    sp._connect = lambda url, key: (setattr(ws, "url", url), ws)[1]
    return [u async for u in sp.live_transcribe(audio)]


os.environ["ELEVENLABS_API_KEY"] = "test-key"

# 1. Partials pass through, commits become numbered segments, the end is committed
commit1 = {"message_type": "committed_transcript_with_timestamps", "text": "Hello class. TCP is reliable.",
           "words": word_list(("Hello", 0.1, 0.4), ("class.", 0.5, 0.9), ("TCP", 1.0, 1.2), ("is", 1.3, 1.4), ("reliable.", 1.5, 2.0))}
commit2 = {"message_type": "committed_transcript_with_timestamps", "text": "UDP is not",
           "words": word_list(("UDP", 3.0, 3.2), ("is", 3.3, 3.4), ("not", 3.5, 3.8))}
ws = FakeWS({
    2: [{"message_type": "partial_transcript", "text": "Hello"}],
    3: [{"message_type": "partial_transcript", "text": ""}, {"message_type": "committed_transcript", "text": "Hello class."}, commit1],
    5: [commit2],  # arrives after the final commit
})
updates = asyncio.run(collect(ws, mic(sp.CHUNK_BYTES * 4 + 1001)))
got = [(type(u).__name__, getattr(u, "id", ""), u.text) for u in updates]
assert got == [
    ("Partial", "", "Hello"),
    ("TranscriptSegment", "t1", "Hello class."),
    ("TranscriptSegment", "t2", "TCP is reliable."),
    ("TranscriptSegment", "t3", "UDP is not"),
], got
assert all(m["message_type"] == "input_audio_chunk" and m["sample_rate"] == 16000 for m in ws.sent)
sizes = [len(base64.b64decode(m["audio_base_64"])) for m in ws.sent]
assert sizes == [sp.CHUNK_BYTES] * 4 + [1000], sizes  # odd byte dropped so samples stay whole
assert [m["commit"] for m in ws.sent] == [False] * 4 + [True]
assert "model_id=scribe_v2_realtime" in ws.url and "commit_strategy=vad" in ws.url and "include_timestamps=true" in ws.url
assert ws.closed
print("OK  partials, numbered segments, 0.25 s chunks, final commit, socket closed")

# 2. Audio that is an exact multiple of a chunk still ends with a commit (0.1 s of silence)
ws = FakeWS({})
asyncio.run(collect(ws, mic(sp.CHUNK_BYTES * 2)))
assert ws.sent[-1]["commit"] and len(base64.b64decode(ws.sent[-1]["audio_base_64"])) == 3200
print("OK  final commit sent even with no leftover audio; ends after FINAL_WAIT with no reply")

# 3. 'Nothing to commit' after the audio ends is fine; real errors raise
ws = FakeWS({3: [{"message_type": "insufficient_audio_activity", "error": "no speech"}]})
assert asyncio.run(collect(ws, mic(sp.CHUNK_BYTES * 2 + 10))) == []
ws = FakeWS({1: [{"message_type": "quota_exceeded", "error": "out of credit"}]})
try: asyncio.run(collect(ws, mic(sp.CHUNK_BYTES * 3))); print("FAIL")
except RuntimeError as e: assert ws.closed; print("OK  ElevenLabs error ->", e)
ws = FakeWS({}, hello={"message_type": "auth_error", "error": "bad key"})
try: asyncio.run(collect(ws, mic(10))); print("FAIL")
except RuntimeError as e: print("OK  session never started ->", str(e)[:60])

# 4. A broken microphone stream stops the session
async def broken():
    yield bytes(100)
    raise OSError("microphone unplugged")
try: asyncio.run(collect(FakeWS({}), broken())); print("FAIL")
except OSError as e: print("OK  mic error passed on ->", e)

os.environ.pop("ELEVENLABS_API_KEY")
try: asyncio.run(collect(FakeWS({}), mic(10))); print("FAIL")
except RuntimeError as e: print("OK  no key ->", e)
print("ALL PASSED")
