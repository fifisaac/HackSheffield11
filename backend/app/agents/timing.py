"""Timing agent (A9): decides when to suggest a live check-in poll.

Plain code with fixed numbers, no model, so it answers instantly and the team can tune it
from the decision log. Person B's live socket feeds it:

    timing = Timing(lecture_id, questions, facts)
    timing.on_partial(text)                 # words heard mid-sentence
    timing.on_segment(segment, coverage)    # a finished sentence, already matched (coverage.py)
    timing.on_slide(number)                 # the lecturer changed slide
    timing.tick()                           # about once a second, to notice pauses
    each of the last three returns a PollSuggestion or None

    timing.sent(question_id, trigger)       # a poll went out (suggested, picked or Ask now)
    timing.skipped(suggestion_id)           # the lecturer skipped a suggestion
    timing.ask_now()                        # the best question right now, ignoring the 5-minute gap
    timing.decision(action, ...)            # a PollDecision to store, with what timing saw

A suggestion needs every hard rule to pass and at least one moment signal:

Hard rules: 3 minutes into the lecture; 5 minutes since the last poll (2 since a skip); not mid-sentence; the last
sentence was on topic; a covered fact has a prepared question not asked yet; no poll open
and no suggestion waiting.
Moment signals: slide_change (moved on after covering something), slide_covered (every fact
on the slide covered), signpost ("to summarise", "moving on", "any questions"...), pause
(3 s of quiet after an on-topic sentence). A signal stays armed for 20 s, so a slide change
mid-sentence still counts once the sentence ends.
"""

import itertools
import re
import time
from datetime import datetime, timezone

from models import CheckInQuestion, Coverage, Fact, PollDecision, PollSuggestion, Signal, TranscriptSegment

MIN_GAP = 300.0  # seconds between polls
START_GAP = 180.0  # no suggestion in the first 3 minutes (Ask now still works)
SKIP_GAP = 120.0  # seconds after a skipped suggestion
PAUSE = 3.0  # seconds of quiet that count as a pause
ARMED = 20.0  # how long a signal stays usable
SUGGESTION_EXPIRES = 45.0  # an unanswered suggestion stops blocking after this
ALTERNATIVES = 3

SIGNPOSTS = (
    "to summarise", "to summarize", "in summary", "to sum up", "summing up", "moving on", "move on",
    "any questions", "that's it for", "that is it for", "let's recap", "let us recap", "to recap",
    "next we'll", "next we will", "next up", "so that's", "so that is", "in short", "the key point",
)
_SIGNPOST = re.compile("|".join(re.escape(s) for s in SIGNPOSTS))


def _iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _topic(fact: Fact | None, question: CheckInQuestion) -> str:
    """The X in "Good moment for a check-in on X?": the fact's name, kept short."""
    if fact is not None:
        d = fact.data
        name = getattr(d, "term", None) or getattr(d, "title", None) or getattr(d, "statement", None)
        if name:
            return name if len(name) <= 60 else name[:57].rstrip() + "..."
    p = question.item.prompt
    return p if len(p) <= 60 else p[:57].rstrip() + "..."


class Timing:
    def __init__(self, lecture_id: str, questions: list[CheckInQuestion], facts: list[Fact],
                 clock=time.monotonic):
        self.lecture_id = lecture_id
        self.clock = clock
        self.questions = {q.id: q for q in questions}
        self.facts = {f.id: f for f in facts}
        self.by_fact: dict[str, list[CheckInQuestion]] = {}
        for q in questions:
            self.by_fact.setdefault(q.fact_id, []).append(q)
        self.slide_facts: dict[int, set[str]] = {}
        for q in questions:
            if q.source == "slide":
                self.slide_facts.setdefault(q.slide, set()).add(q.fact_id)

        self.covered: dict[str, int] = {}  # fact id -> order it was (last) covered in
        self._order = itertools.count(1)
        self.current_slide: int | None = None
        self.previous_slide: int | None = None
        self.full_slides: set[int] = set()  # slides whose facts are all covered (signalled once)
        self.mid_sentence = False
        self.last_on_topic = True
        self.last_speech: float | None = None  # when the last sentence ended
        self.paused_after: float | None = None  # the sentence a pause was already signalled for
        self.armed: dict[str, float] = {}  # signal -> when it fired
        self.suggested: dict[str, PollSuggestion] = {}

        self.asked: set[str] = set()  # question ids sent
        self.skipped_q: set[str] = set()  # question ids the lecturer skipped: offered last
        self.asked_facts: set[str] = set()
        self.last_kind: str | None = None
        self.last_poll: float | None = None
        self.last_skip: float | None = None
        self.poll_open_until: float | None = None
        self.waiting: PollSuggestion | None = None
        self.waiting_since: float | None = None
        self._ids = itertools.count(1)
        self.started = clock()

    # ---------- What the live socket reports ----------

    def on_partial(self, text: str) -> None:
        if text.strip():
            self.mid_sentence = True

    def on_segment(self, segment: TranscriptSegment, coverage: Coverage) -> PollSuggestion | None:
        now = self.clock()
        self.mid_sentence = False
        self.last_speech = now
        self.last_on_topic = coverage.on_topic
        for fid in coverage.fact_ids:
            self.covered[fid] = next(self._order)
        if coverage.on_topic and _SIGNPOST.search(segment.text.lower()):
            self._arm("signpost", now)
        slide = self.current_slide
        if slide is not None and slide not in self.full_slides:
            needed = self.slide_facts.get(slide, set())
            if needed and needed <= set(self.covered):
                self.full_slides.add(slide)
                self._arm("slide_covered", now)
        return self._consider(now)

    def on_slide(self, number: int) -> PollSuggestion | None:
        now = self.clock()
        if number == self.current_slide:
            return None
        before = self.current_slide
        self.previous_slide, self.current_slide = before, number
        if before is not None and any(f in self.covered for f in self.slide_facts.get(before, set())):
            self._arm("slide_change", now)
        return self._consider(now)

    def tick(self) -> PollSuggestion | None:
        now = self.clock()
        if (self.last_speech is not None and not self.mid_sentence and self.last_on_topic
                and now - self.last_speech >= PAUSE and self.paused_after != self.last_speech):
            self.paused_after = self.last_speech
            self._arm("pause", now)
        return self._consider(now)

    # ---------- What the lecturer did ----------

    def sent(self, question_id: str, trigger: str = "suggested") -> None:
        now = self.clock()
        q = self.questions[question_id]
        self.asked.add(q.id)
        self.asked_facts.add(q.fact_id)
        self.last_kind = q.kind
        self.last_poll = now
        self.poll_open_until = now + q.seconds
        self.waiting = None
        self.armed.clear()

    def skipped(self, suggestion_id: str | None = None) -> None:
        self.last_skip = self.clock()
        s = self.suggested.get(suggestion_id or "") or self.waiting
        if s is not None:
            self.skipped_q.add(s.question_id)
        self.waiting = None
        self.armed.clear()

    def ask_now(self) -> CheckInQuestion | None:
        """The best slide question right now. Ignores the 5-minute gap and any waiting
        suggestion; never a speech question. None only when every slide question was asked."""
        pool = [q for q in self.questions.values() if q.source == "slide" and q.id not in self.asked]
        if not pool:
            return None
        covered = [q for q in pool if q.fact_id in self.covered and q.fact_id not in self.asked_facts]
        if covered:
            return self._rank(covered)[0]
        here = [q for q in pool if q.slide == self.current_slide] or [q for q in pool if q.slide == self.previous_slide]
        if here:
            return self._rank(here)[0]
        # Nothing covered yet: the nearest slide at or before the current one.
        cur = self.current_slide or 1
        return min(pool, key=lambda q: (q.slide > cur, abs(q.slide - cur), q.id))

    def decision(self, action: str, suggestion_id: str | None = None, question_id: str | None = None) -> PollDecision:
        """Call it before sent() or skipped(), so the time since the last poll is the gap the
        lecturer acted on."""
        now = self.clock()
        s = self.suggested.get(suggestion_id or "")
        signals = list(s.signals) if s else self._fresh_signals(now)
        return PollDecision(
            lecture_id=self.lecture_id, action=action, suggestion_id=suggestion_id, question_id=question_id,
            signals=signals, at=_iso(),
            seconds_since_last_poll=None if self.last_poll is None else round(now - self.last_poll, 1),
        )

    # ---------- Deciding ----------

    def _arm(self, signal: str, now: float) -> None:
        self.armed[signal] = now

    def _fresh_signals(self, now: float) -> list[Signal]:
        self.armed = {s: t for s, t in self.armed.items() if now - t <= ARMED}
        order = ["slide_change", "slide_covered", "signpost", "pause"]
        return [s for s in order if s in self.armed]

    def _candidates(self) -> list[CheckInQuestion]:
        return [q for fid in self.covered if fid not in self.asked_facts
                for q in self.by_fact.get(fid, []) if q.id not in self.asked]

    def _rank(self, qs: list[CheckInQuestion]) -> list[CheckInQuestion]:
        """Skipped questions last; then the slide just finished; then the most recently
        covered fact; then a different kind from the last poll; slide before speech."""
        just_done = self.previous_slide if "slide_change" in self._fresh_signals(self.clock()) else self.current_slide
        return sorted(qs, key=lambda q: (
            q.id in self.skipped_q,
            q.slide != just_done,
            -self.covered.get(q.fact_id, 0),
            q.kind == self.last_kind,
            q.source != "slide",
            q.id,
        ))

    def _blocked(self, now: float) -> bool:
        if self.waiting is not None and now - self.waiting_since < SUGGESTION_EXPIRES:
            return True
        self.waiting = None
        if self.poll_open_until is not None and now < self.poll_open_until:
            return True
        if now - self.started < START_GAP:
            return True
        if self.last_poll is not None and now - self.last_poll < MIN_GAP:
            return True
        if self.last_skip is not None and now - self.last_skip < SKIP_GAP:
            return True
        return self.mid_sentence or not self.last_on_topic

    def _consider(self, now: float) -> PollSuggestion | None:
        signals = self._fresh_signals(now)
        if not signals or self._blocked(now):
            return None
        ranked = self._rank(self._candidates())
        if not ranked:
            return None
        best = ranked[0]
        others = [q.id for q in ranked[1:] if q.fact_id != best.fact_id][:ALTERNATIVES]
        self.waiting = PollSuggestion(
            id=f"{self.lecture_id}_sg{next(self._ids)}", lecture_id=self.lecture_id, question_id=best.id,
            topic=_topic(self.facts.get(best.fact_id), best), signals=signals, alternatives=others, at=_iso(),
        )
        self.waiting_since = now
        self.suggested[self.waiting.id] = self.waiting
        return self.waiting
