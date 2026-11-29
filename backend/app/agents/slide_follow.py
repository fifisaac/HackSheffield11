"""Following the talk (A10): works out which slide the lecturer is on from what they say, so they
do not have to move it by hand. Plain code, no model, instant.

The word matcher (coverage.LiveCoverage.add) already says which slide each finished sentence is
about. When on-topic sentences in a row point to the same other slide, the lecture has moved there.
Each sentence scores 1, or 2 if it covers one of that slide's facts (clear evidence). Going forward
a little needs a score of 2; going back, or jumping far ahead, needs 3, because lecturers mention
earlier slides in passing. Off-topic talk (jokes, admin) neither moves nor resets it.

If the lecturer moves the slide by hand, that wins: nothing moves by itself for 30 s afterwards.

How Person B uses it, one per live lecture screen:

    follow = SlideFollower()
    follow.manual(number, now)                 # the lecturer pressed Prev / Next (or the first slide)
    new = follow.on_coverage(coverage, now)    # each word-match Coverage; a slide number when it moved
"""

from models import Coverage

FORWARD_RUN = 2  # score in a row for a slide up to NEAR ahead
OTHER_RUN = 3  # going back, or more than NEAR slides ahead
FACT_SCORE = 2  # a sentence that covers one of the slide's facts; any other on-topic sentence scores 1
NEAR = 3
MANUAL_HOLD = 30.0  # seconds after a manual change when nothing moves by itself


class SlideFollower:
    def __init__(self) -> None:
        self.current: int | None = None
        self.run_slide: int | None = None
        self.run = 0
        self.hold_until = 0.0

    def manual(self, number: int, now: float) -> None:
        """The lecturer chose the slide. The very first one (the page opening) holds nothing."""
        if self.current is not None and number != self.current:
            self.hold_until = now + MANUAL_HOLD
        self.current = number
        self.run_slide, self.run = None, 0

    def on_coverage(self, coverage: Coverage, now: float) -> int | None:
        """The new slide number if the talk has moved to another slide, else None."""
        if not coverage.on_topic or coverage.slide is None:
            return None  # off topic: says nothing about the slide
        if coverage.slide == self.current:
            self.run_slide, self.run = None, 0  # still on the slide on screen
            return None
        score = FACT_SCORE if coverage.fact_ids else 1  # the matcher only names facts of coverage.slide
        if coverage.slide == self.run_slide:
            self.run += score
        else:
            self.run_slide, self.run = coverage.slide, score
        ahead = None if self.current is None else coverage.slide - self.current
        need = FORWARD_RUN if ahead is None or 0 < ahead <= NEAR else OTHER_RUN
        if self.run >= need and now >= self.hold_until:
            self.current = coverage.slide
            self.run_slide, self.run = None, 0
            return self.current
        return None
