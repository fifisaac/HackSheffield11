"""Coverage (A5): match each finished sentence of the live transcript to the lecture's facts.

Plain code, no model, so it runs in about a millisecond per sentence. A sentence covers a
fact when it shares enough of that fact's distinctive words (rare words count more than
words every fact uses, like "TCP"). It is about the slide whose text it shares most with.

It is off-topic when it covers no fact and either talks admin (exam, deadline, coursework...)
or is long enough to judge and shares nothing with the slides: jokes, stories, asides.
Short filler ("Okay, any questions?") is not off-topic, so it never blocks a check-in.

The transcript is untrusted data: it is only compared with words, never interpreted.
"""

import math
import re

from models import Coverage, Fact, Slide, TranscriptSegment

COVER_SCORE = 0.35  # share of a fact's word weight a sentence must hit
MIN_SHARED = 2  # and at least this many of its words
FILLER_WORDS = 4  # sentences with fewer content words are filler: never off-topic

_STOP = set("""
a about above after again against all also am an and any are aren as at be because been before
being below between both but by can could did didn do does doesn doing don down during each else
even ever every few for from further get gets getting go going gonna got had has hasn have haven
having he her here hers him his how i if in into is isn it its itself just let ll m may me might
more most much must my no nor not now of off ok okay on once one only or other our ours out over
own re really right s same say says see she should so some something such t than that the their
them then there these they thing things think this those through to too two under until up us ve
very want was way we well were what when where which while who whom why will with won would yeah
yes you your yours
""".split())

# Words that mark admin talk. A sentence with one and no covered fact is off-topic.
_ADMIN = set("""
exam exams assessment assessments coursework assignment assignments deadline deadlines due submit
submission submissions grade grades graded marks marking mark homework quiz moodle blackboard
attendance register timetable room rooms building lab labs tutorial tutorials seminar seminars
office hours email emails announcement announcements break lunch toilet toilets microphone mic
projector wifi recording recorded
""".split())
_ADMIN_PHRASES = ("office hours", "see you next", "next week", "before we start", "take a break", "hand in")


def _stem(w: str) -> str:
    """Light stemming so "exchanged", "exchanges" and "exchange" all match."""
    if len(w) > 4 and w.endswith("ies"):
        return w[:-3] + "y"
    if w.endswith("ss"):
        return w
    for suffix in ("ing", "ed", "es", "s", "e"):
        if w.endswith(suffix) and len(w) - len(suffix) >= 3:
            return w[: -len(suffix)]
    return w


def words(text: str) -> list[str]:
    """Content words of a text, lower case and lightly stemmed."""
    return [_stem(w) for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in _STOP and len(w) > 1]


def _fact_text(f: Fact) -> str:
    d = f.data
    if f.type == "definition":
        parts = [d.term, d.meaning]
    elif f.type == "process":
        parts = [d.title, *d.steps]
    elif f.type == "category":
        parts = [d.title] + [p for c in d.categories for p in (c.name, *c.members)]
    else:
        parts = [d.statement]
    return " ".join(parts + [f.source.quote])


def _weights(docs: list[set[str]]) -> dict[str, float]:
    """Rare words weigh more: idf over the given documents."""
    n = len(docs)
    df: dict[str, int] = {}
    for d in docs:
        for w in d:
            df[w] = df.get(w, 0) + 1
    return {w: math.log(1 + n / c) for w, c in df.items()}


class Matcher:
    """Built once per lecture from its facts and slides, then used on every sentence."""

    def __init__(self, facts: list[Fact], slides: list[Slide]):
        self.facts = [f for f in facts if f.approval != "rejected"]
        self.fact_words = {f.id: set(words(_fact_text(f))) for f in self.facts}
        self.fact_w = _weights(list(self.fact_words.values()))
        self.anchors = {f.id: self._anchors(f) for f in self.facts}
        self.types = {f.id: f.type for f in self.facts}
        self.refs = {f.id: int(f.source.ref) if f.source.kind == "slide" and f.source.ref.isdigit() else None
                     for f in self.facts}
        self.slide_words = {s.number: set(words(s.text)) for s in slides}
        self.slide_w = _weights(list(self.slide_words.values()))

    @staticmethod
    def _anchors(f: Fact) -> list[set[str]]:
        """Names that identify a fact on their own: a definition's term, a category's members."""
        if f.type == "definition":
            return [set(words(f.data.term))]
        if f.type == "category":
            return [set(words(m)) for c in f.data.categories for m in c.members]
        return []

    def _covers(self, fid: str, said: set[str]) -> bool:
        k = self.fact_words[fid]
        shared = said & k
        if not k or len(shared) < MIN_SHARED:
            return False
        anchors = [a for a in self.anchors[fid] if a and a <= said]
        f_type = self.types[fid]
        if f_type == "definition" and anchors:
            return True
        if f_type == "category" and len(anchors) >= 2:
            return True
        total = sum(self.fact_w.get(w, 0) for w in k)
        return sum(self.fact_w.get(w, 0) for w in shared) / total >= COVER_SCORE

    def _slide(self, said: set[str], current: int | None, covered: list[str]) -> int | None:
        """The slide a sentence is about: its covered facts' slide, else the slide on screen if
        they share a word, else the slide it shares the most rare words with."""
        refs = [self.refs[fid] for fid in covered if self.refs[fid] is not None]
        if refs:
            return max(set(refs), key=lambda n: (refs.count(n), n == current))
        if said & self.slide_words.get(current, set()):
            return current
        scores = {n: sum(self.slide_w.get(w, 0) for w in said & sw) for n, sw in self.slide_words.items()}
        best = max(scores.values(), default=0)
        return max(scores, key=lambda n: scores[n]) if best > 0 else None

    def match(self, lecture_id: str, segment: TranscriptSegment, current_slide: int | None = None) -> Coverage:
        said_list = words(segment.text)
        said = set(said_list)
        covered = [f.id for f in self.facts if self._covers(f.id, said)]
        slide = self._slide(said, current_slide, covered)
        lowered = segment.text.lower()
        admin = bool(said & _ADMIN) or any(p in lowered for p in _ADMIN_PHRASES)
        if covered:
            on_topic = True
        elif admin:
            on_topic = False
        elif len(said_list) < FILLER_WORDS:
            on_topic = True  # filler: neither on nor off, so it never blocks a check-in
        else:
            # On topic if it shares a word with the slide on screen, or two with any slide.
            on_screen = said & self.slide_words.get(current_slide, set())
            on_topic = bool(on_screen) or (slide is not None and len(said & self.slide_words[slide]) >= MIN_SHARED)
        return Coverage(
            lecture_id=lecture_id,
            segment_id=segment.id,
            slide=slide if on_topic else None,
            fact_ids=covered,
            on_topic=on_topic,
        )


def match_segment(
    lecture_id: str,
    segment: TranscriptSegment,
    facts: list[Fact],
    slides: list[Slide],
    current_slide: int | None = None,
) -> Coverage:
    """Match one finished sentence. For a live lecture, build a Matcher once and call
    `.match()` on each sentence instead; this rebuilds the word weights every time."""
    return Matcher(facts, slides).match(lecture_id, segment, current_slide)
