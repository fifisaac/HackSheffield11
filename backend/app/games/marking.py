"""Marking for every game (B4). The student gives each item one response, so one function marks them all.
Follows the wrong-answers table in contracts/CONTRACTS.md:

    typed (crossword)    1st miss: "not quite"   2nd miss: hint   3rd miss: answer and source
    3+ options           1st miss: hint (which slide)   2nd miss: answer and source
    2 options            1st try: answer and source
"""

import models as m
from app import db


def normalise(text: str) -> str:
    """Responses are compared ignoring case and outer spaces."""
    return text.strip().casefold()


def allowed_tries(item: m.Item) -> int:
    if not item.options:
        return m.TYPED_TRIES
    return m.CHOICE_TRIES if len(item.options) > 2 else 1


def is_correct(response: str, key: m.Answer) -> bool:
    return normalise(response) == normalise(key.response)


def source_of(key: m.Answer) -> m.Source | None:
    fact = db.get_fact(key.fact_id)
    return fact.source if fact else None


def hint(key: m.Answer, source: m.Source | None, typed: bool = True) -> str:
    """Where to look, plus the first letter of a typed word. Never quotes the source, because the quote gives the answer away."""
    if source is None:
        where = "Look back over the lecture."
    elif source.kind == "slide":
        where = f"See slide {source.ref}."
    else:
        where = "The lecturer said this."
    return f"Starts with {key.response.strip()[:1].upper()}. {where}" if typed else where


def result(item: m.Item, key: m.Answer, source: m.Source | None, try_number: int, correct: bool) -> m.AnswerOut:
    """What the student sees after their try number `try_number` at this item."""
    allowed = allowed_tries(item)
    finished = correct or try_number >= allowed
    typed = not item.options
    return m.AnswerOut(
        correct=correct,
        tries_left=0 if finished else allowed - try_number,
        hint=hint(key, source, typed) if not finished and try_number >= (2 if typed else 1) else None,
        # Nothing that gives the answer away until the item is finished.
        answer=key.response if finished else None,
        explanation=key.explanation if finished else None,
        source=source if finished else None,
    )


def is_finished(item: m.Item, tries: list[m.Attempt]) -> bool:
    """`tries` is one student's attempts at this item, oldest first."""
    if not tries:
        return False
    last = tries[-1]
    return last.correct or last.try_number >= allowed_tries(item)
