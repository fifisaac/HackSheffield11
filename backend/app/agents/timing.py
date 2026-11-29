"""Timing agent (A9): decides when to poll the students, and how.

Plain code with fixed numbers, no model, so it answers instantly and can be tuned from the
decision log. Two kinds of poll:

- Auto polls go straight to the students: only "pass" slide questions, only at strong moments
  (a topic finished, then a pause), and only in mode "auto_and_suggestions".
- Suggested polls go to the lecturer as a card (ask / edit / reject, expires after 30 s):
  a follow-up after a weak result, a medium moment, a point only said aloud (A8, never auto),
  or a borderline question.

One shared limit for everything the students see: at most one poll about every 5 minutes, never
two open at once. Ask now skips the 5-minute limit but not the one-open rule. Mode "off" sends
and suggests nothing (Ask now still works). A stopped question is never used again.

How Person B uses it, one Timing per live lecture:

    timing = Timing(lecture_id, questions, facts)
    timing.set_mode(mode)
    timing.set_pace("demo")                     # or "normal": the gaps below, or short ones for a rehearsal
    timing.restore(asked_question_ids)          # after a restart: questions already polled in this lecture
    timing.on_partial(text)                     # words heard mid-sentence
    timing.on_segment(segment, coverage)        # instant word coverage (coverage.LiveCoverage.add)
    timing.on_coverage(coverage)                # the LLM's coverage, a few seconds later (.flush)
    timing.on_slide(number)
    timing.tick()                               # about once a second: pauses, expiry, follow-ups
    timing.add_question(question)               # a spoken-point question from A8
    each of these returns a list of: AutoPoll (send now), PollSuggestion (show the card),
    PollDecision (a suggestion expired: store it)

    question, decision = timing.ask(suggestion_id, edited_text=None)   # lecturer asks (or edits)
    decision = timing.reject(suggestion_id)
    question, decision = timing.ask_now()       # (None, None) while a poll is open
    timing.opened(question_id)                  # B opened a poll (any kind)
    timing.closed(question_id, answered, correct, confused)   # raw counts, never shown
    decision = timing.stop(question_id, poll_id)
"""

import itertools
import os
import re
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

from models import (CheckInQuestion, Coverage, Fact, MIN_ANSWERS, PollDecision, PollMode, PollSuggestion, Signal,
                    Slide, TranscriptSegment)

MIN_GAP = 300.0  # seconds between student polls (auto, suggested, Ask now all count)
START_GAP = 180.0  # nothing in the first 3 minutes (Ask now still works)
REJECT_GAP = 120.0  # no new suggestion for 2 minutes after one is rejected or ignored
REJECT_COOLDOWN = 600.0  # a rejected or ignored question is not offered again for 10 minutes
PAUSE = 3.0  # seconds of quiet that count as a pause
HOLD = 8.0  # after a topic ends, wait this long for a pause before settling for a suggestion
ARMED = 20.0  # how long a signal stays usable
SUGGESTION_EXPIRES = 30.0
POLL_OPEN_MAX = 120.0  # if B never reports a close, a poll stops blocking after this
ALTERNATIVES = 3
QUIET_FACTOR = 2.0  # a bare pause suggests only after this many poll gaps without a poll
REACH_AHEAD = 6  # questions may come from up to this many slides past the one on screen (following can lag)
LOW_CORRECT = 60.0  # percent; below this a result is weak
CONFUSED = 20.0  # percent pressing Still confused; at or above this a result is weak

SIGNPOSTS = (
    "to summarise", "to summarize", "in summary", "to sum up", "summing up", "moving on", "move on",
    "any questions", "that's it for", "that is it for", "let's recap", "let us recap", "to recap",
    "next we'll", "next we will", "next up", "so that's", "so that is", "in short", "the key point",
)
_SIGNPOST = re.compile("|".join(re.escape(s) for s in SIGNPOSTS))



@dataclass(frozen=True)
class Pace:
    """The waits that decide how often students are polled. "demo" is for rehearsals and the
    hackathon demo, where a whole lecture lasts a few minutes."""

    start: float  # nothing in the first part of the lecture (Ask now still works)
    gap: float  # between student polls
    reject: float  # no new suggestion for this long after one is rejected or ignored
    cooldown: float  # a rejected or ignored question is not offered again for this long
    pause: float = PAUSE  # seconds of quiet that count as a pause (a natural break in the talk)
    # A finished topic with no pause within HOLD still sends the auto poll (instead of a card).
    # Live speech from a recording streams the next words at once, so a pause may never be seen.
    auto_without_pause: bool = False


PACES = {
    "normal": Pace(start=START_GAP, gap=MIN_GAP, reject=REJECT_GAP, cooldown=REJECT_COOLDOWN),
    # A recorded lecturer rarely stops for 3 s, so a shorter quiet counts as a pause here.
    "demo": Pace(start=20.0, gap=60.0, reject=30.0, cooldown=120.0, pause=1.5, auto_without_pause=True),
}


def default_pace() -> str:
    """LIVE_PACE=demo in the environment starts every lecture at the demo pace."""
    pace = os.environ.get("LIVE_PACE", "normal").strip().lower()
    return pace if pace in PACES else "normal"


# ---------- Topics, from the slide titles ----------
# A lecture moves through topics, each a run of slides: "Garbage Collection Model 1: Reference
# Counting", "The Fatal Flaw of Reference Counting", then "Garbage Collection Model 2: Mark-and-Sweep".
# A slide starts a new topic when its title shares no meaningful word with the titles of the topic
# so far. Titles such as "Example" or "Visualising ..." carry on the topic they follow.

_TITLE_STOP = set("""a an and are as at be by can do does for from has have how in into is it its of on or our
so that the their this to vs what when where which who why with your you we us not no all more most
using use used model part section""".split())
_CARRY_ON = {"example", "examples", "visualising", "visualizing", "continued", "cont", "demo", "illustration"}


def _title(slide: Slide) -> str:
    return next((line.strip() for line in slide.text.splitlines() if line.strip()), "")


def _title_words(title: str) -> set[str]:
    out = set()
    for w in re.findall(r"[a-z]+", title.lower()):
        if len(w) < 3 or w in _TITLE_STOP:
            continue
        out.add(w[:-1] if w.endswith("s") and len(w) > 4 else w)  # "rules" ~ "rule"
    return out


COMMON_TITLES = 4  # a word in this many titles is the lecture's theme ("type", "memory"), not a topic


def topic_starts(slides: list[Slide]) -> set[int]:
    """Slide numbers that start a new topic (the first slide is not counted)."""
    ordered = sorted(slides, key=lambda s: s.number)
    titles = [_title_words(_title(s)) for s in ordered]
    common = {w for w in set().union(*titles) if sum(w in t for t in titles) >= COMMON_TITLES} if titles else set()
    starts: set[int] = set()
    group: set[str] = set()
    for s, all_words in zip(ordered, titles):
        words = all_words - common - _CARRY_ON
        carries_on = bool(all_words & _CARRY_ON) or len(words) == 0  # "Java example" carries on
        if group and not carries_on and not (words & group):
            starts.add(s.number)
            group = set()
        group |= words
    return starts


@dataclass
class AutoPoll:
    """Send this question to the students now (Poll kind "auto")."""

    question: CheckInQuestion
    signals: list[Signal] = field(default_factory=list)


def alert_reasons(answered: int, correct: int, confused: int) -> list[str]:
    """The instant alert, plain code: once at least MIN_ANSWERS (3) have answered, under 60%
    correct or at least 20% pressed Still confused. Fewer answers are not enough to call a topic
    weak. Also decides whether a closed poll gets a follow-up."""
    if answered < MIN_ANSWERS:
        return []
    reasons = []
    if 100.0 * correct / answered < LOW_CORRECT:
        reasons.append("low_correct")
    if 100.0 * confused / answered >= CONFUSED:
        reasons.append("confused")
    return reasons


def _iso(offset: float = 0.0) -> str:
    return (datetime.now(timezone.utc) + timedelta(seconds=offset)).strftime("%Y-%m-%dT%H:%M:%SZ")


def _topic(fact: Fact | None, question: CheckInQuestion) -> str:
    """The X in "Good moment for a check-in on X?": the fact's name, kept short."""
    name = None
    if fact is not None:
        d = fact.data
        name = getattr(d, "term", None) or getattr(d, "title", None) or getattr(d, "statement", None)
    name = name or question.item.prompt
    return name if len(name) <= 60 else name[:57].rstrip() + "..."


class Timing:
    def __init__(self, lecture_id: str, questions: list[CheckInQuestion], facts: list[Fact],
                 clock=time.monotonic, mode: PollMode = "auto_and_suggestions", pace: str | None = None,
                 slides: list[Slide] | None = None):
        self.lecture_id = lecture_id
        self.clock = clock
        self.mode: PollMode = mode
        self.pace_name = pace if pace in PACES else default_pace()
        self.pace = PACES[self.pace_name]
        # With slide titles, a change of topic is the strong moment for an auto poll, and a slide
        # change inside a topic only gives a suggestion. Without them, every slide change counts.
        self.topic_starts: set[int] | None = topic_starts(slides) if slides else None
        self.facts = {f.id: f for f in facts}
        self.questions: dict[str, CheckInQuestion] = {}
        self.by_fact: dict[str, list[CheckInQuestion]] = {}
        self.slide_facts: dict[int, set[str]] = {}
        self.stopped: set[str] = set()
        for q in questions:
            self._index(q)

        self.covered: dict[str, int] = {}  # fact id -> order it was (last) covered in
        self._order = itertools.count(1)
        self.current_slide: int | None = None
        self.previous_slide: int | None = None
        self.full_slides: set[int] = set()
        self.mid_sentence = False
        self.last_on_topic = True
        self.last_segment: str | None = None
        self.last_speech: float | None = None
        self.paused_after: float | None = None
        self.armed: dict[str, float] = {}

        self.asked: set[str] = set()
        self.asked_facts: set[str] = set()
        self.last_kind: str | None = None
        self.started = clock()
        self.last_poll: float | None = None
        self.poll_open_since: float | None = None
        self.open_question: str | None = None
        self.last_reject: float | None = None
        self.waiting: PollSuggestion | None = None
        self.waiting_since: float | None = None
        self.suggested: dict[str, PollSuggestion] = {}
        self.follow_ups: list[str] = []  # question ids to suggest after a weak result
        self.spoken: list[str] = []  # speech question ids from A8, waiting for a medium moment
        self.rejected_q: dict[str, float] = {}  # question id -> when it was last rejected or ignored
        self._ids = itertools.count(1)

    def _index(self, q: CheckInQuestion) -> None:
        self.questions[q.id] = q
        self.by_fact.setdefault(q.fact_id, []).append(q)
        if q.stopped:
            self.stopped.add(q.id)
        if q.source == "slide":
            self.slide_facts.setdefault(q.slide, set()).add(q.fact_id)

    # ---------- What the live socket reports ----------

    def set_mode(self, mode: PollMode) -> None:
        self.mode = mode
        if mode == "off":
            self.waiting = None

    def set_pace(self, pace: str) -> None:
        """ "normal" or "demo" (see PACES). Anything else is ignored."""
        if pace in PACES:
            self.pace_name, self.pace = pace, PACES[pace]

    def restore(self, asked_question_ids: list[str]) -> None:
        """Questions already polled in this lecture, for example before a server restart: they are
        never used again and their facts count as asked. Does not open or time anything."""
        for qid in asked_question_ids:
            q = self.questions.get(qid)
            if q is not None:
                self.asked.add(q.id)
                self.asked_facts.add(q.fact_id)

    def new_session(self) -> None:
        """A new lecture session (a new join code, or End lecture): every question may be asked
        again, stopped ones included. Within one session nothing is ever repeated."""
        questions = [q.model_copy(update={"stopped": False}) for q in self.questions.values()]
        self.questions, self.by_fact, self.slide_facts, self.stopped = {}, {}, {}, set()
        for q in questions:
            self._index(q)
        self.asked, self.asked_facts, self.rejected_q = set(), set(), {}
        self.covered, self.full_slides, self.armed = {}, set(), {}
        self.follow_ups, self.spoken = [], []
        self.waiting = self.waiting_since = None
        self.last_poll = self.poll_open_since = self.open_question = self.last_reject = None
        self.last_kind = None
        self.started = self.clock()

    def add_question(self, q: CheckInQuestion) -> list:
        """A question prepared during class (A8). Speech questions wait for a medium moment."""
        self._index(q)
        if q.source == "speech":
            self.spoken.append(q.id)
            self.covered.setdefault(q.fact_id, next(self._order))
        return self._consider(self.clock())

    def on_partial(self, text: str) -> None:
        if text.strip():
            self.mid_sentence = True

    def on_segment(self, segment: TranscriptSegment, coverage: Coverage) -> list:
        now = self.clock()
        self.mid_sentence = False
        self.last_speech = now
        self.last_segment = segment.id
        if coverage.on_topic and _SIGNPOST.search(segment.text.lower()):
            self._arm("signpost", now)
        return self._apply(coverage, now)

    def on_coverage(self, coverage: Coverage) -> list:
        """A later, better verdict on a sentence (the LLM matcher). Adds its facts; if it is the
        latest sentence, its on/off-topic verdict replaces the word matcher's."""
        return self._apply(coverage, self.clock())

    def _apply(self, coverage: Coverage, now: float) -> list:
        if coverage.segment_id == self.last_segment:
            self.last_on_topic = coverage.on_topic
        for fid in coverage.fact_ids:
            if fid not in self.covered or coverage.segment_id == self.last_segment:
                self.covered[fid] = next(self._order)
        slide = self.current_slide
        if slide is not None and slide not in self.full_slides:
            needed = self.slide_facts.get(slide, set())
            if needed and needed <= set(self.covered):
                self.full_slides.add(slide)
                self._arm("slide_covered", now)
        return self._consider(now)

    def on_slide(self, number: int) -> list:
        now = self.clock()
        if number == self.current_slide:
            return []
        before = self.current_slide
        self.previous_slide, self.current_slide = before, number
        taught = before is not None and any(f in self.covered for f in self.slide_facts.get(before, set()))
        if taught:
            self._arm("slide_change", now)
        # Moving forward into a new topic, after teaching something: the topic just finished.
        if (taught and self.topic_starts is not None and number > before
                and any(before < n <= number for n in self.topic_starts)):
            self._arm("topic_change", now)
        return self._consider(now)

    def tick(self) -> list:
        now = self.clock()
        out: list = []
        if self.waiting is not None and now - self.waiting_since >= SUGGESTION_EXPIRES:
            s, self.waiting = self.waiting, None
            self.last_reject = now  # ignored counts like a soft reject: wait, and offer it last
            self.rejected_q[s.question_id] = now
            out.append(self._decision("expired", s.id, s.question_id, signals=list(s.signals)))
        if self.poll_open_since is not None and now - self.poll_open_since >= POLL_OPEN_MAX:
            self.poll_open_since = self.open_question = None
        if (self.last_speech is not None and not self.mid_sentence and self.last_on_topic
                and now - self.last_speech >= self.pace.pause and self.paused_after != self.last_speech):
            self.paused_after = self.last_speech
            self._arm("pause", now)
        return out + self._consider(now)

    # ---------- What the lecturer and the poll did ----------

    def ask(self, suggestion_id: str, edited_text: str | None = None) -> tuple[CheckInQuestion | None, PollDecision | None]:
        """The lecturer asked a suggestion, maybe with edited text. B opens a "suggested" poll."""
        s = self.suggested.get(suggestion_id)
        if s is None or self.waiting is None or self.waiting.id != suggestion_id or self._poll_open(self.clock()):
            return None, None
        action = "edit" if edited_text and edited_text.strip() != self.questions[s.question_id].item.prompt else "ask"
        d = self._decision(action, s.id, s.question_id, edited_text=edited_text if action == "edit" else None,
                           signals=list(s.signals))
        self.waiting = None
        self._sent(s.question_id)
        return self.questions[s.question_id], d

    def reject(self, suggestion_id: str) -> PollDecision | None:
        s = self.suggested.get(suggestion_id)
        if s is None or self.waiting is None or self.waiting.id != suggestion_id:
            return None
        self.waiting = None
        self.last_reject = self.clock()
        self.rejected_q[s.question_id] = self.last_reject
        return self._decision("reject", s.id, s.question_id, signals=list(s.signals))

    def ask_now(self) -> tuple[CheckInQuestion | None, PollDecision | None]:
        """The best slide question now. Skips the 5-minute limit, never a speech or stopped
        question, and returns (None, None) while a poll is open."""
        now = self.clock()
        if self._poll_open(now):
            return None, None
        pool = [q for q in self.questions.values() if q.source == "slide" and self._usable(q)]
        if not pool:
            return None, None
        fresh = [q for q in pool if q.fact_id not in self.asked_facts]
        pool = fresh or pool  # a fact not asked about yet, if there is one
        covered = [q for q in pool if q.fact_id in self.covered and q.fact_id not in self.asked_facts]
        here = [q for q in pool if q.slide == self.current_slide] or [q for q in pool if q.slide == self.previous_slide]
        if covered:
            q = self._rank(covered)[0]
        elif here:
            q = self._rank(here)[0]
        else:
            cur = self.current_slide or 1
            q = min(pool, key=lambda q: (q.check.verdict != "pass", q.slide > cur, abs(q.slide - cur), q.id))
        d = self._decision("ask_now", None, q.id, signals=self._fresh(now))
        self.waiting = None  # a card on screen is superseded
        self._sent(q.id)
        return q, d

    def opened(self, question_id: str) -> None:
        """B opened a poll. Safe to call for polls timing already counted."""
        if self.open_question != question_id:
            self._sent(question_id)

    def closed(self, question_id: str, answered: int, correct: int, confused: int) -> None:
        """The poll closed. A weak result queues a follow-up suggestion."""
        if self.open_question == question_id:
            self.poll_open_since = self.open_question = None
        if alert_reasons(answered, correct, confused):
            q = self.questions.get(question_id)
            if q is not None:
                # A different question on the same fact (the asked one is no longer usable), else
                # one from the same slide. Never a spoken point here, never one rejected just now.
                now = self.clock()
                ok = [o for o in self.questions.values() if o.source == "slide" and self._offerable(o, now)]
                same = [o for o in ok if o.fact_id == q.fact_id]
                near = [o for o in ok if o.slide == q.slide]
                pick = self._rank(same or near)
                if pick:
                    self.follow_ups.append(pick[0].id)

    def stop(self, question_id: str, poll_id: str | None = None) -> PollDecision:
        """The lecturer stopped a poll early: its question is never used again."""
        self.stopped.add(question_id)
        if self.open_question == question_id:
            self.poll_open_since = self.open_question = None
        self.follow_ups = [q for q in self.follow_ups if q != question_id]
        self.spoken = [q for q in self.spoken if q != question_id]
        return self._decision("stop", None, question_id, poll_id=poll_id, signals=[])

    # ---------- Deciding ----------

    def _arm(self, signal: str, now: float) -> None:
        self.armed[signal] = now

    def _fresh(self, now: float) -> list[Signal]:
        self.armed = {s: t for s, t in self.armed.items() if now - t <= ARMED}
        return [s for s in ("topic_change", "slide_change", "slide_covered", "signpost", "pause") if s in self.armed]

    def _usable(self, q: CheckInQuestion) -> bool:
        """Never asked in this lecture and never stopped."""
        return q.id not in self.asked and q.id not in self.stopped and not q.stopped

    def _offerable(self, q: CheckInQuestion, now: float) -> bool:
        """Usable, and not rejected or ignored in the last few minutes (pace.cooldown)."""
        rejected = self.rejected_q.get(q.id)
        return self._usable(q) and (rejected is None or now - rejected >= self.pace.cooldown)

    def _sent(self, question_id: str) -> None:
        now = self.clock()
        q = self.questions[question_id]
        self.asked.add(q.id)
        self.asked_facts.add(q.fact_id)
        self.last_kind = q.kind
        self.last_poll = now
        self.poll_open_since, self.open_question = now, q.id
        self.follow_ups = [f for f in self.follow_ups if f != q.id]
        self.spoken = [s for s in self.spoken if s != q.id]
        self.armed.clear()

    def _poll_open(self, now: float) -> bool:
        return self.poll_open_since is not None and now - self.poll_open_since < POLL_OPEN_MAX

    def _candidates(self) -> list[CheckInQuestion]:
        """Slide questions on covered facts that have not been asked about yet, from slides the
        lecture has reached (up to REACH_AHEAD slides on). A preview ("later we'll see neural
        networks") matches a later slide's fact but is not teaching it."""
        now = self.clock()
        return [q for fid in self.covered if fid not in self.asked_facts
                for q in self.by_fact.get(fid, []) if self._offerable(q, now) and q.source == "slide"
                and self._reached(q)]

    def _reached(self, q: CheckInQuestion) -> bool:
        return self.current_slide is None or q.slide <= self.current_slide + REACH_AHEAD

    def _rank(self, qs: list[CheckInQuestion]) -> list[CheckInQuestion]:
        """Rejected last; pass before borderline; the most recently covered fact (so the slide
        just finished comes first); a different kind from the last poll."""
        return sorted(qs, key=lambda q: (
            q.id in self.rejected_q,
            q.check.verdict != "pass",
            -self.covered.get(q.fact_id, 0),
            q.kind == self.last_kind,
            q.id,
        ))

    def _blocked(self, now: float) -> bool:
        if self.waiting is not None or self._poll_open(now):
            return True
        if now - self.started < self.pace.start:
            return True
        if self.last_poll is not None and now - self.last_poll < self.pace.gap:
            return True
        return self.mid_sentence or not self.last_on_topic

    def _consider(self, now: float) -> list:
        if self.mode == "off" or self._blocked(now):
            return []
        signals = self._fresh(now)
        can_suggest = self.last_reject is None or now - self.last_reject >= self.pace.reject

        # 1. A follow-up after a weak result: suggested as soon as the limit allows.
        if self.follow_ups and can_suggest:
            q = self.questions[self.follow_ups.pop(0)]
            if self._offerable(q, now):
                return [self._suggest(q, "follow_up", ["weak_result"] + signals, now)]
        if not signals:
            return []

        # A topic finished, then a pause. Without slide titles, any slide change counts as a topic.
        ended_topic = "topic_change" in signals or ("slide_change" in signals and self.topic_starts is None)
        strong = "pause" in signals and ("slide_covered" in signals or ended_topic)
        ranked = self._rank(self._candidates())

        # 2. Strong moment: an auto poll with a pass question, if the mode allows.
        auto_ok = bool(ranked) and self.mode == "auto_and_suggestions" and ranked[0].check.verdict == "pass"
        if strong and auto_ok:
            q = ranked[0]
            self._sent(q.id)
            return [AutoPoll(question=q, signals=signals)]
        # A topic just ended but no pause yet: wait a few seconds, it may become a strong moment.
        ended = [self.armed[s] for s in ("slide_covered", "topic_change") if s in self.armed]
        if self.topic_starts is None and "slide_change" in self.armed:
            ended.append(self.armed["slide_change"])
        if auto_ok and ended and "pause" not in signals and now - max(ended) < HOLD:
            return []
        if auto_ok and ended and "pause" not in signals and self.pace.auto_without_pause:
            q = ranked[0]  # Demo: the topic ended and HOLD passed without a pause; send it anyway
            self._sent(q.id)
            return [AutoPoll(question=q, signals=signals)]
        if not can_suggest:
            return []
        # A bare pause (nothing finished, no signpost) is a weak moment: it only suggests after a
        # long quiet spell, so clear moments, and topic changes for auto polls, are not crowded out.
        # (A replay of Lecture 5 suggested at every pause and never reached an auto poll.)
        bare = set(signals) <= {"pause"}
        since = now - (self.last_poll if self.last_poll is not None else self.started)
        if bare and since < QUIET_FACTOR * self.pace.gap:
            return []

        # 3. Medium moment (or strong, when auto is not possible): a spoken point first, then the best question.
        spoken = [self.questions[i] for i in self.spoken if self._offerable(self.questions[i], now)]
        if spoken:
            q = spoken[0]
            self.spoken.remove(q.id)
            return [self._suggest(q, "spoken", signals, now)]
        if ranked:
            q = ranked[0]
            return [self._suggest(q, "moment" if q.check.verdict == "pass" else "borderline", signals, now)]
        return []

    def _suggest(self, q: CheckInQuestion, reason: str, signals: list[Signal], now: float) -> PollSuggestion:
        others = [o.id for o in self._rank(self._candidates()) if o.fact_id != q.fact_id][:ALTERNATIVES]
        self.waiting = PollSuggestion(
            id=f"{self.lecture_id}_sg{next(self._ids)}", lecture_id=self.lecture_id, question_id=q.id,
            topic=_topic(self.facts.get(q.fact_id), q), reason=reason, signals=list(dict.fromkeys(signals)),
            alternatives=others, at=_iso(), expires_at=_iso(SUGGESTION_EXPIRES),
        )
        self.waiting_since = now
        self.suggested[self.waiting.id] = self.waiting
        return self.waiting

    def _decision(self, action: str, suggestion_id: str | None, question_id: str | None, *,
                  edited_text: str | None = None, poll_id: str | None = None, signals: list) -> PollDecision:
        now = self.clock()
        return PollDecision(
            lecture_id=self.lecture_id, action=action, suggestion_id=suggestion_id, question_id=question_id,
            poll_id=poll_id, edited_text=edited_text, signals=signals, at=_iso(),
            seconds_since_last_poll=None if self.last_poll is None else round(now - self.last_poll, 1),
        )
