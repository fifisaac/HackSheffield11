# Run from the repo root: .venv/bin/python backend/app/agents/tests/test_slide_follow.py  (no key, no model)
# Following the talk: rules on hand-made coverage, then real sentences through the word matcher.
import json, sys
sys.path.insert(0, "backend")
from pydantic import TypeAdapter
from models import Coverage, Fact, Slide, TranscriptSegment
from app.agents.coverage import LiveCoverage
from app.agents.slide_follow import MANUAL_HOLD, SlideFollower

def cov(slide, on_topic=True):
    return Coverage(lecture_id="l", segment_id="t", slide=slide, fact_ids=[], on_topic=on_topic)

# 1. Two sentences about the next slide move it; one does not
F = SlideFollower()
F.manual(1, 0)
assert F.on_coverage(cov(2), 1) is None
assert F.on_coverage(cov(2), 2) == 2 and F.current == 2
print("OK  two sentences in a row about the next slide move it")

# 2. Talk about the slide on screen resets the run; off-topic talk neither moves nor resets
F = SlideFollower(); F.manual(1, 0)
F.on_coverage(cov(2), 1)
F.on_coverage(cov(1), 2)                       # back on slide 1: run starts again
assert F.on_coverage(cov(2), 3) is None
assert F.on_coverage(cov(None, on_topic=False), 4) is None   # a joke in between
assert F.on_coverage(cov(2), 5) == 2
print("OK  the slide on screen resets the run; off-topic talk is ignored")

# 3. Going back, or far ahead, needs three in a row
F = SlideFollower(); F.manual(5, 0)
assert F.on_coverage(cov(4), 1) is None and F.on_coverage(cov(4), 2) is None
assert F.on_coverage(cov(4), 3) == 4
assert F.on_coverage(cov(12), 4) is None and F.on_coverage(cov(12), 5) is None and F.on_coverage(cov(12), 6) == 12
print("OK  going back or jumping far ahead needs 3 sentences")

# 4. A manual change wins for 30 s; the first slide (page opening) holds nothing
F = SlideFollower()
F.manual(1, 0)                                 # first: no hold
assert F.on_coverage(cov(2), 1) is None and F.on_coverage(cov(2), 2) == 2
F.manual(5, 10)                                # the lecturer moved it by hand
assert [F.on_coverage(cov(6), 11 + i) for i in range(3)] == [None, None, None]
assert F.on_coverage(cov(6), 10 + MANUAL_HOLD) == 6
print("OK  a manual change wins for 30 s")

# 5. Real sentences from the sample deck through the word matcher follow slides 1 -> 2
facts = TypeAdapter(list[Fact]).validate_python(json.load(open("contracts/samples/facts.json")))
slides = TypeAdapter(list[Slide]).validate_python(json.load(open("contracts/samples/slides.json")))
live = LiveCoverage("l", facts, slides, use_llm=False)
F = SlideFollower(); F.manual(1, 0)
said = ["A port is just a number that identifies which application on the host gets the data.",
        "First the client sends a SYN, then the server replies with a SYN-ACK.",
        "And then the client finishes the handshake with an ACK before any data flows."]
moved = [F.on_coverage(live.add(TranscriptSegment(id=f"t{i}", start=i, end=i + 1, text=t), F.current), i) for i, t in enumerate(said)]
assert moved == [None, 2, None], moved
print("OK  real sentences: one clear sentence about the handshake moves slide 1 -> 2, and it stays there")

# 6. A clear sentence about an earlier slide is not enough on its own to go back
F = SlideFollower(); F.manual(3, 0)
assert F.on_coverage(Coverage(lecture_id="l", segment_id="t", slide=1, fact_ids=["f1"], on_topic=True), 1) is None
assert F.on_coverage(cov(1), 2) == 1
print("OK  going back needs a clear sentence plus one more")
print("ALL PASSED")
