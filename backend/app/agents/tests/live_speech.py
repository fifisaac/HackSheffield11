# Run from the repo root: .venv/bin/python backend/app/agents/tests/live_speech.py <audio file>  (needs ELEVENLABS_API_KEY in .env)
# The audio is sent to ElevenLabs and not saved anywhere. Don't commit recordings.
import asyncio, sys, time
sys.path.insert(0, "backend")
from dotenv import load_dotenv
load_dotenv(".env")
from app.agents.speech import transcribe, STT_MODEL

audio = open(sys.argv[1], "rb").read()
t = time.time()
segments = asyncio.run(transcribe(audio))
print(f"{STT_MODEL}: {len(segments)} segments in {time.time() - t:.1f}s")
for s in segments:
    print(f"  {s.id:>4}  {s.start:6.2f}-{s.end:6.2f}  {s.text}")
