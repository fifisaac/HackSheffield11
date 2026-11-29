"""Following the talk (A10): works out which slide the lecturer is on from what they say, so they
do not have to move it by hand. Plain code, no model, instant.

Each finished sentence gets an unbiased guess of its slide from the word matcher
(coverage.Matcher.slide_guess: the slide whose facts it covers, else the one slide it shares at
least two distinctive words with; none when the evidence is not clear). The usual match leans to
the slide on screen whenever a sentence shares any word with it, which is right for coverage but
would hold the slide back. Everyday words never vote: a replay of a real lecture showed "need",
"find", "times" and "function" moving the slide during unrelated talk.

The last few on-topic guesses (from the last 90 s) vote. Each scores 1, or 2 if the sentence covers one of that slide's
facts (clear evidence). The lecture moves to another slide once it has enough votes and more than
the slide on screen: 2 for up to 3 slides ahead, 3 for going back up to 3 or ahead up to 8, and
4 for anything further (a replay of Lecture 5 jumped 20 slides on a passing mention of
"classification" in the recap). One stray sentence does not undo a move, and off-topic talk
(jokes, admin) does not vote.

If the lecturer moves the slide by hand, that wins: nothing moves by itself for 30 s afterwards.

How Person B uses it, one per live lecture screen:

    follow = SlideFollower()
    follow.manual(number, now)                 # the lecturer pressed Prev / Next (or the first slide)
    guess = live_coverage.words.slide_guess(lecture_id, segment, near=current_slide)   # clear evidence only
    new = follow.on_coverage(guess, now)       # a slide number when it moved, else None
"""

from collections import deque

from models import Coverage

WINDOW = 4  # the last on-topic sentences that vote...
VOTE_SECONDS = 90.0  # ...from the last minute and a half: older talk is a different moment
FORWARD_NEED = 2  # votes for a slide up to NEAR ahead
OTHER_NEED = 3  # going back up to NEAR, or up to FAR slides ahead
JUMP_NEED = 4  # further: a passing mention of a far-away topic must not move the lecture
FAR = 8
FACT_SCORE = 2  # a sentence that covers one of the slide's facts; any other on-topic sentence scores 1
NEAR = 3
MANUAL_HOLD = 30.0  # seconds after a manual change when nothing moves by itself


class SlideFollower:
    def __init__(self) -> None:
        self.current: int | None = None
        self.recent: deque[tuple[int, int, float]] = deque(maxlen=WINDOW)  # (slide, score, when)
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
        self.recent.append((guess.slide, FACT_SCORE if guess.fact_ids else 1, now))  # facts named are guess.slide's
        if guess.slide == self.current or now < self.hold_until:
            return None
        fresh = [(slide, score) for slide, score, when in self.recent if now - when <= VOTE_SECONDS]
        votes = sum(score for slide, score in fresh if slide == guess.slide)
        here = sum(score for slide, score in fresh if slide == self.current)
        ahead = None if self.current is None else guess.slide - self.current
        if ahead is None or 0 < ahead <= NEAR:
            need = FORWARD_NEED
        elif -NEAR <= ahead < 0 or NEAR < ahead <= FAR:
            need = OTHER_NEED
        else:
            need = JUMP_NEED
        if votes >= need and votes > here:
            self.current = guess.slide
            self.recent.clear()
            return self.current
        return None
