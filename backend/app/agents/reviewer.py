from models import Fact, Slide, TranscriptSegment


async def review_facts(
    facts: list[Fact], slides: list[Slide], transcript: list[TranscriptSegment]
) -> list[Fact]:
    """Includes the grounding check: a quote not in its source means verdict "reject"."""
    raise NotImplementedError("A3")
