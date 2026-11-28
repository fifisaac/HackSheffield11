"""Question bank (A7): short check-in questions prepared before the lecture.

Every approved slide fact gets one or two questions a student can answer in about
20 seconds: multiple choice or true/false, each linked to its fact and slide. They are
built by plain code from the fact itself, so they are instant, free, and say nothing the
lecturer did not approve. Nothing is generated when a poll is sent.

Wrong options come from other facts in the same lecture, so they are plausible. A question
is dropped if its prompt gives the answer away or it would take too long to read.
"""

import random
import re

from models import Answer, CheckInQuestion, Fact, Item, Option, TranscriptSegment

MAX_PER_FACT = 2
OPTIONS = 4  # multiple choice: the answer plus up to 3 wrong options
MAX_PROMPT = 160  # characters; longer will not be read and answered in 20 s
MAX_OPTION = 70
TRUE_FALSE = [Option(id="true", text="True"), Option(id="false", text="False")]


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def _gives_away(prompt: str, answer: str) -> bool:
    """True if the answer's words appear in the prompt."""
    a = _norm(answer)
    return bool(a) and f" {a} " in f" {_norm(prompt)} "


def _clip(text: str) -> str:
    return text.strip().rstrip(".")


class _Builder:
    def __init__(self, lecture_id: str, facts: list[Fact], slide: int | None = None, source: str = "slide"):
        self.lecture_id = lecture_id
        self.facts = facts
        self.slide = slide  # set for spoken points, which have no slide of their own
        self.source = source
        self.out: list[CheckInQuestion] = []

    def _rng(self, fact: Fact, n: int) -> random.Random:
        # Same facts give the same questions, so the bank is stable across rebuilds.
        return random.Random(f"{self.lecture_id}:{fact.id}:{n}")

    def multiple_choice(self, fact: Fact, n: int, prompt: str, answer: str, wrong: list[str], why: str) -> CheckInQuestion | None:
        rng = self._rng(fact, n)
        seen = {_norm(answer)}
        pool = []
        for w in wrong:
            if _norm(w) and _norm(w) not in seen and len(w) <= MAX_OPTION:
                seen.add(_norm(w))
                pool.append(w)
        if not pool or len(answer) > MAX_OPTION or len(prompt) > MAX_PROMPT or _gives_away(prompt, answer):
            return None
        rng.shuffle(pool)
        texts = [answer] + pool[: OPTIONS - 1]
        rng.shuffle(texts)
        ids = rng.sample(range(10, 100), len(texts))  # random ids, so an id never hints at the answer
        options = [Option(id=f"o{i}", text=t) for i, t in zip(ids, texts)]
        correct = options[texts.index(answer)].id
        return self._question(fact, n, "multiple_choice", prompt, options, correct, why)

    def true_false(self, fact: Fact, n: int, statement: str, is_true: bool, why: str) -> CheckInQuestion | None:
        if len(statement) > MAX_PROMPT:
            return None
        return self._question(fact, n, "true_false", statement, TRUE_FALSE, "true" if is_true else "false", why)

    def _question(self, fact, n, kind, prompt, options, correct, why) -> CheckInQuestion:
        qid = f"{self.lecture_id}_q{len(self.out) + 1}"
        return CheckInQuestion(
            id=qid,
            lecture_id=self.lecture_id,
            fact_id=fact.id,
            slide=self.slide if self.slide is not None else int(fact.source.ref),
            kind=kind,
            item=Item(id=qid, prompt=prompt, options=options),
            key=Answer(response=correct, fact_id=fact.id, explanation=why),
            source=self.source,
        )

    def add(self, q: CheckInQuestion | None) -> None:
        if q is not None:
            # Keep ids sequential even when a candidate was dropped.
            q = q.model_copy(update={"id": f"{self.lecture_id}_q{len(self.out) + 1}"})
            q.item.id = q.id
            self.out.append(q)


def _definition(b: _Builder, f: Fact, others: list[Fact]) -> list:
    term, meaning = _clip(f.data.term), _clip(f.data.meaning)
    why = f"{term}: {meaning[0].lower() + meaning[1:]}."
    rivals = [o for o in others if o.type == "definition"]
    out = [
        b.multiple_choice(f, 1, f"Which term means: {meaning[0].lower() + meaning[1:]}?", term,
                          [_clip(o.data.term) for o in rivals], why),
    ]
    if rivals:
        # True or false, about half each: this term's own meaning, or another term's.
        rng = b._rng(f, 2)
        if rng.random() < 0.5:
            out.append(b.true_false(f, 2, f"{term} means: {meaning[0].lower() + meaning[1:]}.", True, why))
        else:
            wrong = _clip(rivals[rng.randrange(len(rivals))].data.meaning)
            out.append(b.true_false(f, 2, f"{term} means: {wrong[0].lower() + wrong[1:]}.", False, why))
    return out


def _process(b: _Builder, f: Fact) -> list:
    title, steps = _clip(f.data.title), [_clip(s) for s in f.data.steps]
    why = f"{title}: " + ", then ".join(steps) + "."
    out = [b.multiple_choice(f, 1, f"{title}: which step comes first?", steps[0], steps[1:], why)]
    i = b._rng(f, 2).randrange(len(steps) - 1)
    after = [s for j, s in enumerate(steps) if j not in (i, i + 1)]
    out.append(b.multiple_choice(f, 2, f"{title}: what comes straight after \"{steps[i]}\"?", steps[i + 1], after, why))
    return out


def _category(b: _Builder, f: Fact) -> list:
    title, groups = _clip(f.data.title), f.data.categories
    out = []
    for n, g in enumerate(groups[:MAX_PER_FACT], 1):
        rng = b._rng(f, n)
        member = g.members[rng.randrange(len(g.members))]
        wrong = [m for other in groups if other is not g for m in other.members]
        why = f"{member} is in {g.name}." + "".join(f" {o.name}: {', '.join(o.members)}." for o in groups if o is not g)
        out.append(b.multiple_choice(f, n, f"{title}: which of these belongs to {g.name}?", member, wrong, why))
    return out


def _claim(b: _Builder, f: Fact) -> list:
    return [b.true_false(f, 1, f.data.statement.strip(), f.data.is_true, f.data.explanation.strip())]


def prepare_questions(lecture_id: str, facts: list[Fact]) -> list[CheckInQuestion]:
    """Return the question bank for a lecture: up to 2 questions per approved slide fact,
    in slide order. Facts that are not approved, or only spoken (no slide), are skipped;
    spoken points get their questions from A8 during the lecture."""
    usable = [f for f in facts if f.approval == "approved" and f.source.kind == "slide" and f.source.ref.isdigit()]
    usable.sort(key=lambda f: int(f.source.ref))
    b = _Builder(lecture_id, usable)
    for f in usable:
        for q in _for_fact(b, f, [o for o in usable if o.id != f.id]):
            b.add(q)
    return b.out


def _for_fact(b: _Builder, f: Fact, others: list[Fact]) -> list[CheckInQuestion]:
    if f.type == "definition":
        made = _definition(b, f, others)
    elif f.type == "process":
        made = _process(b, f)
    elif f.type == "category":
        made = _category(b, f)
    else:
        made = _claim(b, f)
    return [q for q in made if q][:MAX_PER_FACT]


async def prepare_spoken_question(
    lecture_id: str, segment: TranscriptSegment, slide: int, facts: list[Fact]
) -> tuple[Fact, CheckInQuestion] | None:
    """A8: during the lecture, in the background. For one finished sentence that is on topic
    but covers no known fact (see coverage.py), find the point it makes and prepare a
    question about it. Returns the new pending speech fact and its question, or None.

    Uses the strict spoken_facts (A5), so admin, jokes and filler never reach the model and
    the quote must be found in the sentence. The question is source "speech": it can be
    suggested to the lecturer, whose Send is its approval, but never sent by Ask now.
    Store both: the question's fact_id points at the returned fact.
    """
    from app.agents.speech import spoken_facts

    found = await spoken_facts(lecture_id, [segment], facts)
    if not found:
        return None
    fact = found[0].model_copy(update={"id": f"{lecture_id}_sp_{segment.id}"})
    b = _Builder(lecture_id, facts, slide=slide, source="speech")
    others = [f for f in facts if f.approval == "approved" and f.source.kind == "slide"]
    made = _for_fact(b, fact, others)
    if not made:
        return None
    q = made[0]
    qid = f"{lecture_id}_sq_{segment.id}"
    q = q.model_copy(update={"id": qid, "item": q.item.model_copy(update={"id": qid})})
    return fact, q
