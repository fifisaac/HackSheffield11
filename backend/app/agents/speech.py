from models import Fact, TranscriptSegment


async def transcribe(audio: bytes) -> list[TranscriptSegment]:
    raise NotImplementedError("A4")


async def spoken_facts(
    lecture_id: str, transcript: list[TranscriptSegment], known: list[Fact]
) -> list[Fact]:
    raise NotImplementedError("A5")
