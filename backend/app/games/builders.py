"""One builder per game type (B3). Plain code, so a game can never contain an answer the facts do not give.
Every builder takes the approved facts the router picked for it and returns finished games, or raises Skip.
Item, option and game ids are random, so they never give the answer away."""

import random
import secrets

import models as m
from app import db
from app.games import crossword as cw
from app.games.router import MIN_GROUP, MIN_STEPS, SHORT_OPTION, odd_pairings, squash, word_count

MAX_ODD = 8      # questions per odd one out game
ODD_REUSE = 2    # questions one odd member may answer, each with a different three from a group of 4+
MAX_CLAIMS = 10  # questions per true or false game
MAX_STEPS = 10   # longer processes are too fiddly to put in order

rng = random.SystemRandom()


class Skip(Exception):
    """The game cannot be built from these facts. The message says why and is shown in the log."""


def rid(prefix: str) -> str:
    return f"{prefix}{secrets.token_hex(4)}"


def titled(kind: str, facts: list[m.Fact], title_of) -> str:
    return f"{kind}: {title_of(facts[0])}" if len(facts) == 1 else kind


def _short(pairings: list) -> list:
    """The pairings cut to short options. If nothing is short enough, all of them: a game with long
    options beats no game."""
    out = []
    for f, name, members, other, odds in pairings:
        members = [t for t in members if word_count(t) <= SHORT_OPTION]
        odds = [t for t in odds if word_count(t) <= SHORT_OPTION]
        if len(members) >= MIN_GROUP and odds:
            out.append((f, name, members, other, odds))
    return out or pairings


async def odd_one_out(lecture_id: str, facts: list[m.CategoryFact | m.ProcessFact]) -> list[m.Game]:
    """Each question: three members of one group (or steps of one process) and one from another."""
    pairings = _short(odd_pairings(facts))
    # a group of 4+ can make the same odd one out again with three different others
    choices = [(f, name, members, other, odd) for f, name, members, other, odds in pairings for odd in odds
               for _ in range(1 if len(members) == MIN_GROUP else ODD_REUSE)]
    rng.shuffle(choices)
    # spread the questions: each odd one, then each group, gets a turn before any gets a second
    used_odd: dict[str, int] = {}
    used_group: dict[tuple, int] = {}
    order = []
    for c in choices:
        f, name, _, _, odd = c
        order.append(((used_odd.get(squash(odd), 0), used_group.get((f.id, name), 0)), c))
        used_odd[squash(odd)] = used_odd.get(squash(odd), 0) + 1
        used_group[(f.id, name)] = used_group.get((f.id, name), 0) + 1
    choices = [c for _, c in sorted(order, key=lambda pair: pair[0])]
    items, key, seen = [], {}, set()
    for f, name, members, other, odd in choices:
        if len(items) == MAX_ODD:
            break
        for _ in range(5):  # a fresh set of three, if this one was asked already
            picks = rng.sample(members, 3) + [odd]
            if frozenset(map(squash, picks)) not in seen:
                break
        if frozenset(map(squash, picks)) in seen:
            continue
        seen.add(frozenset(map(squash, picks)))
        rng.shuffle(picks)
        options = [m.Option(id=rid("c"), text=t) for t in picks]
        item = m.Item(id=rid("o"), prompt="Which one does not belong?", options=options)
        items.append(item)
        key[item.id] = m.Answer(response=options[picks.index(odd)].id, fact_id=f.id,
                                explanation=f"{odd} belongs to {other}. The others belong to {name}.")
    if not items:
        raise Skip("no usable categories")
    sources = list({f.id: f for f, *_ in pairings}.values())
    title = titled("Odd one out", sources, lambda f: f.data.title)
    return [m.Game(game_id=rid("g_"), lecture_id=lecture_id, type="odd_one_out", title=title, items=items, key=key)]


async def sequence(lecture_id: str, facts: list[m.ProcessFact]) -> list[m.Game]:
    """One game per process. Each step is a question; the options are the positions, in order."""
    games, skipped = [], []
    for f in facts:
        steps = f.data.steps
        if len({squash(s) for s in steps}) != len(steps):
            skipped.append(f"“{f.data.title}” repeats a step")
            continue
        if not MIN_STEPS <= len(steps) <= MAX_STEPS:
            skipped.append(f"“{f.data.title}” has {len(steps)} steps; at most {MAX_STEPS} fit")
            continue
        positions = [m.Option(id=rid("p"), text=f"Step {n}") for n in range(1, len(steps) + 1)]
        items = [m.Item(id=rid("s"), prompt=step, options=positions) for step in steps]
        key = {item.id: m.Answer(response=positions[n].id, fact_id=f.id) for n, item in enumerate(items)}
        order = items[:]
        while order == items:  # never show the steps already in order
            rng.shuffle(order)
        games.append(m.Game(game_id=rid("g_"), lecture_id=lecture_id, type="sequence",
                            title=f.data.title, items=order, key=key))
    if not games:
        raise Skip("; ".join(skipped) or "no usable processes")
    return games


async def true_false(lecture_id: str, facts: list[m.ClaimFact]) -> list[m.Game]:
    claims = rng.sample(facts, min(len(facts), MAX_CLAIMS))
    options = [m.Option(id="true", text="True"), m.Option(id="false", text="False")]
    items, key = [], {}
    for f in claims:
        item = m.Item(id=rid("t"), prompt=f.data.statement, options=options)
        items.append(item)
        key[item.id] = m.Answer(response="true" if f.data.is_true else "false", fact_id=f.id,
                                explanation=f.data.explanation)
    return [m.Game(game_id=rid("g_"), lecture_id=lecture_id, type="true_false", title="True or false",
                   items=items, key=key)]


async def crossword(lecture_id: str, facts: list[m.DefinitionFact]) -> list[m.Game]:
    """Code chooses the words and places them so they interlock (B7). Words left out are logged."""
    entries, notes = cw.choose_words(facts)
    by_word = {e.word: e for e in entries}
    placed = cw.lay_out(list(by_word))
    left = [w for w in by_word if w not in {p.word for p in placed}]
    if left:
        tried = set(cw.pick_pool(list(by_word))[0])
        unused = [w for w in left if w not in tried]
        no_fit = [w for w in left if w in tried]
        if unused:
            notes.append(f"not tried (at most {cw.POOL} terms are, favouring the shortest): " + ", ".join(w.capitalize() for w in unused))
        if no_fit:
            notes.append("did not fit the 15 x 15 grid: " + ", ".join(w.capitalize() for w in no_fit))
    if notes:
        db.add_event(m.Event(lecture_id=lecture_id, stage="building", agent="builder",
                             message="Crossword left out " + "; ".join(notes), at=db.now()))
    if len(placed) < cw.MIN_WORDS:
        raise Skip(f"only {len(placed)} of {len(facts)} definitions could be placed so they cross; needs {cw.MIN_WORDS}")
    items, key = [], {}
    for number, p in cw.numbered(placed):
        e = by_word[p.word]
        slot = m.GridSlot(number=number, row=p.row, col=p.col, direction="down" if p.down else "across", length=len(p.word))
        item = m.Item(id=rid("x"), prompt=e.clue, grid=slot)
        items.append(item)
        key[item.id] = m.Answer(response=p.word, fact_id=e.fact.id)
    return [m.Game(game_id=rid("g_"), lecture_id=lecture_id, type="crossword", title="Key terms crossword",
                   items=items, key=key)]


BUILDERS = {
    "odd_one_out": odd_one_out,
    "sequence": sequence,
    "true_false": true_false,
    "crossword": crossword,
}
