"""Router and builders (B3), crossword layout (B7) and marking (B4)."""

import asyncio

import models as m
from app import db
from app.games import builders, dedupe, router, validate


def _log(lecture_id: str, agent: str, message: str) -> None:
    db.add_event(m.Event(lecture_id=lecture_id, stage="building", agent=agent, message=message, at=db.now()))


LABELS = {"odd_one_out": "odd one out", "sequence": "put in order", "true_false": "true or false", "crossword": "crossword"}


async def build_games(lecture_id: str, facts: list[m.Fact]) -> list[m.Game]:
    """Turns approved facts into checked games. The pipeline passes approved facts only.
    The router picks the games, the builders run in parallel, and every game is checked before it is kept.
    Every decision, skip and failure goes in the lecture's log."""
    unique = dedupe.merge(facts, dedupe.best_reviewed)
    if len(unique) < len(facts):
        _log(lecture_id, "router", f"Left out {len(facts) - len(unique)} near-duplicate facts")
    facts = unique
    for fact in facts:
        long = router.long_parts(fact)
        if long:
            _log(lecture_id, "builder", f"Flagged “{fact.data.title}”: {len(long)} too long to read at a glance, "
                                        f"e.g. “{long[0]}”")
    plan = router.route(facts)
    if plan.build:
        _log(lecture_id, "router", "Building " + ", ".join(LABELS[g] for g in plan.build))
    for game_type, reason in plan.skipped.items():
        _log(lecture_id, "router", f"Skipped {LABELS[game_type]}: {reason}")

    types = list(plan.build)
    results = await asyncio.gather(
        *(builders.BUILDERS[g](lecture_id, plan.build[g]) for g in types), return_exceptions=True
    )
    approved = {f.id for f in facts}
    kept: list[m.Game] = []
    for game_type, result in zip(types, results):
        label = LABELS[game_type]
        if isinstance(result, builders.Skip):
            _log(lecture_id, "router", f"Skipped {label}: {result}")
            continue
        if isinstance(result, BaseException):
            _log(lecture_id, "builder", f"Could not build {label}: {type(result).__name__}: {result}")
            continue
        for game in result:
            wrong = validate.problems(game, approved)
            if wrong:
                _log(lecture_id, "builder", f"Dropped {label} “{game.title}”: {'; '.join(wrong)}")
                continue
            kept.append(game)
            _log(lecture_id, "builder", f"Built {label} “{game.title}” with {len(game.items)} questions")
    return kept
