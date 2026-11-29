"""Following the talk (A10): works out which slide the lecturer is on from what they say, so they
do not have to move it by hand. Plain code, no model, instant.

Each finished sentence gets an unbiased guess of its slide from the word matcher
(coverage.Matcher.slide_guess: the slide whose facts it covers, else the one slide it shares at
least two distinctive words with; none when the evidence is not clear). The usual match leans to
the slide on screen whenever a sentence shares any word with it, which is right for coverage but
would hold the slide back. Everyday words never vote: a replay of a real lecture showed "need",
"find", "times" and "function" moving the slide during unrelated talk.

The last few on-topic guesses vote. Each scores 1, or 2 if the sentence covers one of that slide's
facts (clear evidence). The lecture moves to another slide once it has enough votes and more than
the slide on screen: 2 for up to 3 slides ahead, 3 for going back or jumping further (lecturers
mention earlier slides in passing). One stray sentence does not undo a move, and off-topic talk
(jokes, admin) does not vote.

If the lecturer moves the slide by hand, that wins: nothing moves by itself for 30 s afterwards.

How Person B uses it, one per live lecture screen:

    follow = SlideFollower()
    follow.manual(number, now)                 # the lecturer pressed Prev / Next (or the first slide)
    guess = live_coverage.words.slide_guess(lecture_id, segment)   # unbiased, clear evidence only
    new = follow.on_coverage(guess, now)       # a slide number when it moved, else None
"""

from collections import deque

from models import Coverage

WINDOW = 4  # the last on-topic sentences that vote
FORWARD_NEED = 2  # votes for a slide up to NEAR ahead
OTHER_NEED = 3  # going back, or more than NEAR slides ahead
FACT_SCORE = 2  # a sentence that covers one of the slide's facts; any other on-topic sentence scores 1
NEAR = 3
MANUAL_HOLD = 30.0  # seconds after a manual change when nothing moves by itself


class SlideFollower:
    def __init__(self) -> None:
        self.current: int | None = None
        self.recent: deque[tuple[int, int]] = deque(maxlen=WINDOW)  # (slide, score)
        self.hold_until = 0.0

    def manual(self, number: int, now: float) -> None:
        """The lecturer chose the slide. The very first one (the page opening) holds nothing."""
        if self.current is not None and number != self.current:
            self.hold_until = now + MANUAL_HOLD
        self.current = number
        self.recent.clear()

    def on_coverage(self, guess: Coverage, now: float) -> int | None:
        """The new slide number if the talk has moved to another slide, else None."""
        if not guess.on_topic or guess.slide is None:
            return None  # off topic: no vote
        self.recent.append((guess.slide, FACT_SCORE if guess.fact_ids else 1))  # facts named are guess.slide's
        if guess.slide == self.current or now < self.hold_until:
            return None
        votes = sum(score for slide, score in self.recent if slide == guess.slide)
        here = sum(score for slide, score in self.recent if slide == self.current)
        ahead = None if self.current is None else guess.slide - self.current
        need = FORWARD_NEED if ahead is None or 0 < ahead <= NEAR else OTHER_NEED
        if votes >= need and votes > here:
            self.current = guess.slide
            self.recent.clear()
            return self.current
        return None
