"""Which games a lecture's approved facts can support (B3). Code decides, not the model.
The rules are the "Needs (approved)" column of contracts/CONTRACTS.md."""

from dataclasses import dataclass, field

import models as m
from app.games.crossword import term_parts

MIN_DEFINITIONS = 5  # crossword: 5+ definitions whose terms fit a crossword
MIN_GROUP = 3        # odd one out: one category with 3+ members and another with 1+
MIN_STEPS = 3        # put in order: a process with 3+ steps
MIN_CLAIMS = 5       # true or false: 5+ claims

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


@dataclass
class Plan:
    build: dict[m.GameType, list[m.Fact]] = field(default_factory=dict)
    skipped: dict[m.GameType, str] = field(default_factory=dict)


def route(facts: list[m.Fact]) -> Plan:
    """Splits approved facts between the games they can support, with a reason for each game skipped."""
    plan = Plan()
    words = [f for f in facts if f.type == "definition" and fits_crossword(f.data.term)]
    groups = [f for f in facts if f.type == "category" and odd_groups(f)]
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
