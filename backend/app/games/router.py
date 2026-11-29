"""Which games a lecture's approved facts can support (B3). Code decides, not the model.
The rules are the "Needs (approved)" column of contracts/CONTRACTS.md."""

from dataclasses import dataclass, field

import models as m
from app.games.crossword import term_parts
from app.games.dedupe import words

MIN_DEFINITIONS = 5  # crossword: 5+ definitions whose terms fit a crossword
MIN_GROUP = 3        # odd one out: one category with 3+ members and another with 1+
MIN_STEPS = 3        # put in order: a process with 3+ steps
MIN_CLAIMS = 5       # true or false: 5+ claims
SHORT_OPTION = 4     # odd one out: words an option may have, while any question can be made that short
LONG_MEMBER = 5      # a group member with more words than this is flagged
LONG_STEP = 15       # a step with more words than this is flagged

# The order games are built and listed in. Odd one out first, as the issue asks.
ORDER: tuple[m.GameType, ...] = ("odd_one_out", "sequence", "true_false", "crossword")


def squash(text: str) -> str:
    return " ".join(text.split()).casefold()


def fits_crossword(term: str) -> bool:
    """Letters only (spaces and hyphens are dropped, as in a newspaper crossword), 2 to 15 letters."""
    return term_parts(term) is not None


def odd_groups(fact: m.CategoryFact) -> list[tuple[str, list[str], str, list[str]]]:
    """(group, its members, other group, members that can be the odd one) for every usable pairing.
    A member that is in both groups can never be the odd one, so it is left out."""
    groups = [(c.name, list(dict.fromkeys(c.members))) for c in fact.data.categories]
    out = []
    for name, members in groups:
        if len(members) < MIN_GROUP:
            continue
        inside = {squash(x) for x in members}
        for other, others in groups:
            odd = [x for x in others if other != name and squash(x) not in inside]
            if odd:
                out.append((name, members, other, odd))
    return out


def word_count(text: str) -> int:
    """Words a student reads: a lone "/" or "&" is not one."""
    return sum(any(ch.isalnum() for ch in w) for w in text.split())


Pairing = tuple[m.Fact, str, list[str], str, list[str]]  # fact, group, members, other group, odd ones


def _topic(fact: m.CategoryFact) -> tuple:
    return (fact.source.kind, fact.source.ref), tuple(words(fact.data.title))


def _same_topic(a: m.CategoryFact, b: m.CategoryFact) -> bool:
    return any(x == y for x, y in zip(_topic(a), _topic(b)))


def _distinct(a: list[str], b: list[str]) -> bool:
    """No item of one is, or contains, an item of the other, so the odd one cannot belong to both."""
    x, y = [f" {' '.join(words(t))} " for t in a], [f" {' '.join(words(t))} " for t in b]
    return not any(p in q or q in p for p in x for q in y)


def _topics(categories: list[m.CategoryFact]) -> list[list[m.CategoryFact]]:
    """Categories split into topics (same slide or same title, and anything linked through those).
    Only topics of two or more facts: a lone category is already covered by odd_groups."""
    clusters: list[list[m.CategoryFact]] = []
    for f in categories:
        linked = [c for c in clusters if any(_same_topic(f, g) for g in c)]
        clusters = [c for c in clusters if c not in linked] + [[x for c in linked for x in c] + [f]]
    return [c for c in clusters if len(c) > 1]


def _merge_groups(cluster: list[m.CategoryFact]) -> list[tuple[m.CategoryFact, str, list[str]]]:
    """Groups of one name pooled across a topic's facts, e.g. "Stack" with its allocation triggers
    from one fact and its deallocation triggers from another. "Static" and "Static / Text" are one
    group under two names. Each pooled group keeps the first fact it came from."""
    merged: list[tuple[m.CategoryFact, str, set[str], list[str]]] = []
    for f in cluster:
        for c in f.data.categories:
            key = set(words(c.name))
            for n, (fact, name, k, members) in enumerate(merged):
                if key and k and (key <= k or k <= key):
                    merged[n] = (fact, name, k | key, list(dict.fromkeys(members + c.members)))
                    break
            else:
                merged.append((f, c.name, key, list(dict.fromkeys(c.members))))
    return [(fact, name, _shortest(members)) for fact, name, _, members in merged]


def _shortest(members: list[str]) -> list[str]:
    """Drops a member that contains another ("Program startup / Load time" when "Load time" is
    there too, "Manual (free)" when "Manual" is), so no question shows one item twice."""
    padded = [f" {' '.join(words(t))} " for t in members]
    return [t for t, p in zip(members, padded) if not any(q != p and q in p for q in padded)]


def odd_pairings(facts: list[m.Fact]) -> list[Pairing]:
    """Everywhere an odd one out question can come from: two groups of one category, two groups of
    different categories on the same topic (same slide or title), or the steps of two processes.
    The fact given is the one whose group the three alike come from."""
    categories = [f for f in facts if f.type == "category"]
    out: list[Pairing] = [(f, *p) for f in categories for p in odd_groups(f)]

    for cluster in _topics(categories):
        merged = _merge_groups(cluster)
        for fact, name, members in merged:
            if len(members) < MIN_GROUP:
                continue
            for _, other, others in merged:
                odd = [t for t in others if other != name and _distinct([t], members)]
                if odd:
                    out.append((fact, name, members, other, odd))

    processes = [f for f in facts if f.type == "process"]
    for a in processes:
        steps = list(dict.fromkeys(a.data.steps))
        for b in processes:
            if a is b or words(a.data.title) == words(b.data.title) or len(steps) < MIN_GROUP:
                continue
            odd = [t for t in b.data.steps if _distinct([t], steps)]
            # two accounts of one procedure share steps: then nothing in the second is surely odd
            if odd and len(odd) == len(b.data.steps):
                out.append((a, a.data.title, steps, b.data.title, odd))
    return out


def long_parts(fact: m.Fact) -> list[str]:
    """Group members and steps too long to read at a glance. The fact is flagged, never dropped."""
    if fact.type == "category":
        return [t for c in fact.data.categories for t in c.members if word_count(t) > LONG_MEMBER]
    if fact.type == "process":
        return [t for t in fact.data.steps if word_count(t) > LONG_STEP]
    return []


@dataclass
class Plan:
    build: dict[m.GameType, list[m.Fact]] = field(default_factory=dict)
    skipped: dict[m.GameType, str] = field(default_factory=dict)


def route(facts: list[m.Fact]) -> Plan:
    """Splits approved facts between the games they can support, with a reason for each game skipped."""
    plan = Plan()
    words = [f for f in facts if f.type == "definition" and fits_crossword(f.data.term)]
    used = odd_pairings(facts)
    groups = [f for f in facts if f.type in ("category", "process")] if used else []
    steps = [f for f in facts if f.type == "process" and len(f.data.steps) >= MIN_STEPS]
    claims = [f for f in facts if f.type == "claim"]

    def decide(game: m.GameType, usable: list[m.Fact], enough: bool, reason: str) -> None:
        if enough:
            plan.build[game] = usable
        else:
            plan.skipped[game] = reason

    decide("odd_one_out", groups, bool(groups),
           f"needs a category with {MIN_GROUP} or more members and a second category; found none")
    decide("sequence", steps, bool(steps), f"needs a process with {MIN_STEPS} or more steps; found none")
    decide("true_false", claims, len(claims) >= MIN_CLAIMS, f"needs {MIN_CLAIMS} claims; found {len(claims)}")
    decide("crossword", words, len(words) >= MIN_DEFINITIONS,
           f"needs {MIN_DEFINITIONS} definitions whose terms fit a crossword; found {len(words)}")
    plan.build = {g: plan.build[g] for g in ORDER if g in plan.build}
    return plan
