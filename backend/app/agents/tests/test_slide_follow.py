# Run from the repo root: .venv/bin/python backend/app/agents/tests/test_slide_follow.py  (no key, no model)
# Following the talk: rules on hand-made guesses, then real sentences through the word matcher.
import json, sys
sys.path.insert(0, "backend")
from pydantic import TypeAdapter
from models import Coverage, Fact, Slide, TranscriptSegment
from app.agents.coverage import LiveCoverage
from app.agents.slide_follow import MANUAL_HOLD, SlideFollower

def cov(slide, on_topic=True, facts=()):
    return Coverage(lecture_id="l", segment_id="t", slide=slide, fact_ids=list(facts), on_topic=on_topic)

# 1. Two sentences about the next slide move it; one does not
F = SlideFollower(); F.manual(1, 0)
assert F.on_coverage(cov(2), 1) is None
assert F.on_coverage(cov(2), 2) == 2 and F.current == 2
print("OK  two sentences about the next slide move it")

# 2. Talk about the slide on screen outvotes the other slide; off-topic talk does not vote
F = SlideFollower(); F.manual(1, 0)
assert [F.on_coverage(cov(s), i) for i, s in enumerate([2, 1, 1, 2])] == [None, None, None, None]  # 2 votes vs 2
assert F.on_coverage(cov(None, on_topic=False), 5) is None
assert F.on_coverage(cov(2), 6) is None                       # window 1,1,2,2: a tie
assert F.on_coverage(cov(2), 7) == 2                          # window 1,2,2,2: moves
print("OK  the slide on screen holds while it has as many votes; off-topic talk does not vote")

# 3. One stray sentence does not stop a move
F = SlideFollower(); F.manual(1, 0)
assert [F.on_coverage(cov(s), i) for i, s in enumerate([3, 7, 3])] == [None, None, 3]
print("OK  a stray sentence in between does not stop the move")

# 4. Going back, or far ahead, needs three votes
F = SlideFollower(); F.manual(5, 0)
assert F.on_coverage(cov(4), 1) is None and F.on_coverage(cov(4), 2) is None
assert F.on_coverage(cov(4), 3) == 4
assert F.on_coverage(cov(12), 4) is None and F.on_coverage(cov(12), 5) is None and F.on_coverage(cov(12), 6) == 12  # 8 ahead
F = SlideFollower(); F.manual(2, 0)
assert [F.on_coverage(cov(21, facts=["x"]), 1), F.on_coverage(cov(21), 2)] == [None, None], "20 ahead needs 4 votes"
assert F.on_coverage(cov(21), 3) == 21
F = SlideFollower(); F.manual(3, 0)
assert F.on_coverage(cov(1, facts=["f1"]), 1) is None and F.on_coverage(cov(1), 2) == 1   # a clear sentence + one more
print("OK  going back or up to 8 ahead needs 3 votes, further needs 4 (a sentence covering a fact counts 2)")

# 5. A manual change wins for 30 s; the first slide (page opening) holds nothing
F = SlideFollower(); F.manual(1, 0)
assert F.on_coverage(cov(2), 1) is None and F.on_coverage(cov(2), 2) == 2
F.manual(5, 10)
assert [F.on_coverage(cov(6), 11 + i) for i in range(3)] == [None, None, None]
assert F.on_coverage(cov(6), 10 + MANUAL_HOLD) == 6
print("OK  a manual change wins for 30 s")

# 6. Real sentences through the word matcher, guessed without leaning to the slide on screen
facts = TypeAdapter(list[Fact]).validate_python(json.load(open("contracts/samples/facts.json")))
slides = TypeAdapter(list[Slide]).validate_python(json.load(open("contracts/samples/slides.json")))
live = LiveCoverage("l", facts, slides, use_llm=False)
seg = lambda i, t: TranscriptSegment(id=f"t{i}", start=i, end=i + 1, text=t)
guess = lambda i, t: live.words.slide_guess("l", seg(i, t))

F = SlideFollower(); F.manual(1, 0)
said = ["A port is just a number that identifies which application on the host gets the data.",
        "First the client sends a SYN, then the server replies with a SYN-ACK.",
        "And then the client finishes the handshake with an ACK before any data flows."]
assert [F.on_coverage(guess(i, t), i) for i, t in enumerate(said)] == [None, None, 2]
print("OK  real sentences: once the handshake outvotes slide 1, it moves 1 -> 2")

# 7. Skipping ahead in a recording: talk about UDP (slide 4) while slide 1 is on screen
skip = ["UDP does not guarantee delivery of your data.",
        "So UDP just sends the data without a handshake at all.",
        "Whereas TCP delivers the bytes to the application in order."]
F = SlideFollower(); F.manual(1, 0)
moved = [F.on_coverage(guess(20 + i, t), 20 + i) for i, t in enumerate(skip)]
assert 4 in moved, moved
print(f"OK  skipping ahead: the talk about UDP moves slide 1 -> 4 ({moved})")
# 8. Everyday words never point at a slide (a replay of a real lecture moved the slide on "need",
#    "find", "times", "first", "change" during unrelated talk); clear terms still do
for t in ["So we just need to find the first change, and then times it by the value.",
          "OK so that is the whole point, just remember the order of the steps."]:
    assert live.words.slide_guess("l", seg(30, t)).slide is None, t
assert live.words.slide_guess("l", seg(31, "So the acknowledgement confirms the segment arrived.")).slide is not None
print("OK  everyday words never move the slide; clear terms still do")

# 9. Votes expire: two mentions of a slide minutes apart do not add up; fresh talk outweighs old
F = SlideFollower(); F.manual(2, 0)
assert F.on_coverage(cov(21, facts=["x"]), 10) is None and F.on_coverage(cov(21, facts=["x"]), 130) is None
F = SlideFollower(); F.manual(21, 0)
for t in (10, 20, 30):
    F.on_coverage(cov(21, facts=["x"]), t)                   # talk about the slide on screen, long ago
assert F.on_coverage(cov(25), 300) is None and F.on_coverage(cov(25, facts=["y"]), 305) == 25
print("OK  votes expire after 90 s")

# 10. A summary slide that repeats the lecture never pulls the slide forward
with_summary = slides + [Slide(number=5, text="Take home messages\nThe TCP three-way handshake: client sends SYN, server replies SYN-ACK, client sends ACK. A port identifies an application.")]
summ = LiveCoverage("l", facts, with_summary, use_llm=False)
g = summ.words.slide_guess("l", seg(40, "First the client sends a SYN, then the server replies with a SYN-ACK."), near=1)
assert g.slide == 2, g
print("OK  a summary slide never pulls the lecture forward")

# 11. The speech service writes American spelling; slides are often British
from app.agents.coverage import words
for us, uk in [("regularization", "regularisation"), ("modeling", "modelling"), ("labeled", "labelled"),
               ("centered", "centred"), ("optimizing", "optimising"), ("analyze", "analyse")]:
    assert words(us) == words(uk), (us, uk)
assert words("size") != words("sise") and words("prize") == ["priz"], "short words are left alone"
print("OK  American and British spellings match")
print("ALL PASSED")
