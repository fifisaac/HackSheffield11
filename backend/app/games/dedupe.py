"""Near-duplicate facts: the same thing said twice, differing only in case, punctuation, plurals
or a word. Used by the extractor (before review) and by build_games (approved facts only)."""

import re
from collections.abc import Callable

import models as m

SAME_SHARE = 0.8  # share of steps or members two lists must have in common
_NEGATIONS = {"not", "no", "never"}


def words(text: str) -> list[str]:
    """Lower case, no punctuation, plurals made singular."""
    out = []
    for w in re.findall(r"[^\W_]+", text.casefold()):
        if len(w) > 3 and w.endswith("ies"):
            w = w[:-3] + "y"
        elif len(w) > 2 and w.endswith("s") and not w.endswith(("ss", "us", "is")):
            w = w[:-1]
        out.append(w)
    return out


def _items(texts: list[str]) -> set[str]:
    return {" ".join(words(t)) for t in texts}


def _share(a: set[str], b: set[str]) -> float:
    return len(a & b) / len(a | b) if a | b else 0.0


def _same_claim(a: m.ClaimData, b: m.ClaimData) -> bool:
    """Same truth value, and the same words or just one added. A swapped word is a different claim."""
    if a.is_true != b.is_true:
        return False
    short, long = sorted((words(a.statement), words(b.statement)), key=len)
    if len(long) - len(short) > 1:
        return False
    rest = list(long)
    for w in short:
        if w not in rest:
            return False
        rest.remove(w)
    return not set(rest) & _NEGATIONS


def same(a: m.Fact, b: m.Fact) -> bool:
    if a.type != b.type:
        return False
    if a.type == "definition":
        return words(a.data.term) == words(b.data.term)
    if a.type == "claim":
        return _same_claim(a.data, b.data)
    if a.type == "process":
        return _share(_items(a.data.steps), _items(b.data.steps)) >= SAME_SHARE
    x = _items([t for c in a.data.categories for t in c.members])
    y = _items([t for c in b.data.categories for t in c.members])
    # on one slide, a category holding nothing new is a repeat too
    return _share(x, y) >= SAME_SHARE or (a.source.ref == b.source.ref and (x <= y or y <= x))


def merge(facts: list[m.Fact], rank: Callable[[m.Fact], tuple]) -> list[m.Fact]:
    """One fact of each set of near-duplicates, the highest ranked, in the original order."""
    kept: list[int] = []
    for i in sorted(range(len(facts)), key=lambda i: rank(facts[i]), reverse=True):  # ties: earliest first
        if not any(same(facts[i], facts[k]) for k in kept):
            kept.append(i)
    return [facts[i] for i in sorted(kept)]


def size(fact: m.Fact) -> int:
    """How much a fact says, to choose between two that are otherwise equal."""
    return len(words(" ".join(_strings(fact.data.model_dump()))))


def _strings(value) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        value = value.values()
    if isinstance(value, (list, type({}.values()))):
        return [s for v in value for s in _strings(v)]
    return []


def best_reviewed(fact: m.Fact) -> tuple:
    verdict = fact.review.verdict if fact.review else None
    return (fact.edited, {"pass": 3, "flag": 2, None: 1, "reject": 0}[verdict], size(fact))
