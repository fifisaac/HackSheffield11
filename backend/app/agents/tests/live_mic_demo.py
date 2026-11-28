# Run from the repo root: .venv/bin/python backend/app/agents/tests/live_mic_demo.py <16 kHz mono 16-bit .wav>  (needs ELEVENLABS_API_KEY)
# Streams the file to live_transcribe() at real speaking pace, as a microphone would,
# and prints partial text as it changes and each finished sentence.
# Make a test file on a Mac:  say -o x.aiff "Hello class" && afconvert -f WAVE -d LEI16@16000 x.aiff x.wav
import asyncio, sys, time, wave
sys.path.insert(0, "backend")
from dotenv import load_dotenv
load_dotenv(".env")
from app.agents.speech import live_transcribe, Partial, SAMPLE_RATE, LIVE_MODEL

with wave.open(sys.argv[1]) as w:
    assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (SAMPLE_RATE, 1, 2), "need 16 kHz mono 16-bit"
    pcm = w.readframes(w.getnframes())


async def microphone():
    step = SAMPLE_RATE * 2 // 10  # 0.1 s, like a browser audio callback
    for i in range(0, len(pcm), step):
        yield pcm[i : i + step]
        await asyncio.sleep(0.1)


async def main():
    t0 = time.monotonic()
    print(f"{LIVE_MODEL}: streaming {len(pcm) / SAMPLE_RATE / 2:.1f}s of audio")
    async for u in live_transcribe(microphone()):
        at = time.monotonic() - t0
        if isinstance(u, Partial):
            print(f"  [{at:5.1f}s] ... {u.text}")
        else:
            print(f"  [{at:5.1f}s] SEGMENT {u.id} {u.start:.2f}-{u.end:.2f}: {u.text}")
    print(f"done after {time.monotonic() - t0:.1f}s")


asyncio.run(main())
