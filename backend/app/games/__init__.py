"""Router and builders (B3), crossword layout (B7) and marking (B4)."""

import models as m
from app import db


async def build_games(lecture_id: str, facts: list[m.Fact]) -> list[m.Game]:
    """Turns approved facts into games. The pipeline passes approved facts only.

    STAND-IN until B3 (#15): returns the games already stored for this lecture, so the
    approval gate and stages can be used now. B3 replaces the body; the pipeline does not change.
    """
    return db.get_games(lecture_id)
