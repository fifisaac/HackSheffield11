from models import Fact, Slide


async def extract_facts(lecture_id: str, slides: list[Slide]) -> list[Fact]:
    raise NotImplementedError("A2")
