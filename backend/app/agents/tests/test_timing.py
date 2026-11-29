# Run from the repo root: .venv/bin/python backend/app/agents/tests/test_timing.py  (no key needed, no model, fake clock)
# Scenarios on the sample deck, through the real word coverage and question bank.
import json, sys
sys.path.insert(0, "backend")
from pydantic import TypeAdapter
from models import Fact, PollDecision, PollSuggestion, QuestionCheck, Slide, TranscriptSegment
from app.agents.coverage import LiveCoverage
from app.agents.question_prep import build_questions
from app.agents.timing import AutoPoll, Timing, alert_reasons

facts = TypeAdapter(list[Fact]).validate_python(json.load(open("contracts/samples/facts.json")))
slides = TypeAdapter(list[Slide]).validate_python(json.load(open("contracts/samples/slides.json")))
PASS = QuestionCheck(verdict="pass", reasons=[], ai_reviewed=True)
BORDER = QuestionCheck(verdict="borderline", reasons=["AI review: unclear"], ai_reviewed=True)
bank = [q.model_copy(update={"check": PASS}) for q in build_questions("lec", facts)]

SLIDE1 = ["A port is just a number that identifies which application on the host gets the data.",
          "A segment is the unit of data that TCP sends.",
          "Latency is how long it takes data to get from the sender to the receiver.",
          "Throughput, on the other hand, is how much data gets delivered every second.",
          "An acknowledgement is a message confirming that data has arrived."]


class Lecture:
    def __init__(self, questions=None, mode="auto_and_suggestions"):
        self.now = 0.0
        self.t = Timing("lec", questions or bank, facts, clock=lambda: self.now, mode=mode)
        self.cov = LiveCoverage("lec", facts, slides, use_llm=False)
        self.n = 0

    def at(self, sec):
        self.now = float(sec)
        return self

    def slide(self, sec, num):
        return self.at(sec).t.on_slide(num)

    def say(self, sec, text):
        self.at(sec); self.n += 1
        seg = TranscriptSegment(id=f"t{self.n}", start=sec - 2, end=sec, text=text)
        return self.t.on_segment(seg, self.cov.add(seg, self.t.current_slide))

    def tick(self, sec):
        return self.at(sec).t.tick()

    def cover_slide1(self, start):
        self.slide(start, 1)
        for i, text in enumerate(SLIDE1):
            out = self.say(start + 2 + 3 * i, text)
        return out


def one(out, kind):
    assert len(out) == 1 and isinstance(out[0], kind), out
    return out[0]


# 1. Warm-up, then an auto poll at a strong moment (slide covered + pause), pass questions only
W = Lecture()
assert W.cover_slide1(10) == [] and W.tick(40) == []                       # all covered + pause, but in the 3-min warm-up
L = Lecture()
L.cover_slide1(190)
assert L.t.mid_sentence is False and "slide_covered" in L.t.armed
auto = one(L.tick(208), AutoPoll)
assert auto.question.check.verdict == "pass" and auto.question.source == "slide" and auto.question.slide == 1
assert set(auto.signals) >= {"slide_covered", "pause"}
print(f"OK  strong moment -> auto poll \"{auto.question.item.prompt[:45]}...\" {auto.signals}")

# 2. Never two polls open; the shared 5-minute limit; Ask now skips the limit
L.t.opened(auto.question.id)                                               # B reports the open: counted once
assert L.t.ask_now() == (None, None)                                       # a poll is open
L.at(230).t.closed(auto.question.id, answered=30, correct=27, confused=1)  # good result
L.slide(240, 2)
L.say(244, "First the client sends a SYN, then the server replies with a SYN-ACK.")
L.say(250, "And only once the handshake is done do we exchange any application data.")
assert L.tick(256) == []                                                   # strong moment, but 48 s since the auto poll
q, d = L.at(260).t.ask_now()
assert q.slide == 2 and q.source == "slide" and d.action == "ask_now" and d.seconds_since_last_poll == 52.0
assert L.at(262).t.ask_now() == (None, None)
print("OK  one poll open at a time; 5-minute limit blocks auto polls; Ask now skips the limit")

# 3. A weak result queues a follow-up, suggested once the limit allows; reject is logged; expiry is logged
L.at(285).t.closed(q.id, answered=20, correct=9, confused=5)               # 45% correct, 25% confused
assert alert_reasons(20, 9, 5) == ["low_correct", "confused"]
assert L.tick(400) == []                                                   # still within 5 minutes of Ask now
sug = one(L.tick(561), PollSuggestion)
assert sug.reason == "follow_up" and "weak_result" in sug.signals and L.t.questions[sug.question_id].fact_id in {"f6", "f10"}
d = L.at(570).t.reject(sug.id)
assert d.action == "reject" and d.suggestion_id == sug.id
L.slide(575, 3)
assert L.say(600, "To summarise, HTTP and DNS sit at the application layer, while TCP and UDP are transport.") == []  # 2 min after a reject
s2 = one(L.say(700, "So that's the key point about layers, any questions?"), PollSuggestion)
assert s2.reason == "moment" and "signpost" in s2.signals                  # medium moment: suggested, not auto
exp = L.tick(731)
d = [x for x in exp if isinstance(x, PollDecision)]
assert d and d[0].action == "expired" and d[0].suggestion_id == s2.id and L.t.waiting is None
assert len(exp) == 1  # an ignored card is not offered again straight away
print("OK  weak result -> follow-up suggestion after the limit; reject and 30 s expiry are logged")

# 4. Ask with an edit logs the edited text; stop removes the question for good
L.say(860, "In summary, application protocols sit on top of transport.")
s3 = L.t.waiting or one(L.tick(864), PollSuggestion)
qq, d = L.at(865).t.ask(s3.id, edited_text="Which layer do TCP and UDP belong to?")
assert d.action == "edit" and d.edited_text == "Which layer do TCP and UDP belong to?" and qq.id == s3.question_id
d = L.at(870).t.stop(qq.id, "p9")
assert d.action == "stop" and d.poll_id == "p9" and qq.id in L.t.stopped
assert all(x.id != qq.id for x in L.t._candidates())
for _ in range(30):
    got, _d = L.at(L.now + 1).t.ask_now()
    if got is None:
        break
    assert got.id != qq.id
    L.t.closed(got.id, 0, 0, 0)
print("OK  edit logged with its text; a stopped question is never used again, not even by Ask now")

# 5. Suggestions-only mode: a strong moment becomes a suggestion, never an auto poll
M = Lecture(mode="suggestions_only")
s = one(M.cover_slide1(190) or M.tick(208), PollSuggestion)   # no auto possible: suggested as soon as the slide is covered
assert s.reason == "moment" and "slide_covered" in s.signals and M.now == 204
print("OK  suggestions only: strong moment -> suggestion, no auto poll")

# 6. Borderline questions are only ever suggested
B = Lecture(questions=[q.model_copy(update={"check": BORDER}) if q.slide == 1 else q for q in bank])
s = one(B.cover_slide1(190) or B.tick(208), PollSuggestion)
assert s.reason == "borderline" and B.t.questions[s.question_id].check.verdict == "borderline"
print("OK  borderline question at a strong moment -> suggested, not auto")

# 7. Spoken point (A8): suggested at a medium moment, never auto, never Ask now
spoken = bank[0].model_copy(update={"id": "lec_sq_t9", "fact_id": "f12", "slide": 4, "source": "speech",
                                     "check": QuestionCheck(verdict="borderline", reasons=["Spoken: suggest only"], ai_reviewed=True)})
S = Lecture()
S.slide(185, 4)
assert S.at(190).t.add_question(spoken) == []                              # no signal yet
s = one(S.say(200, "Any questions on that before we move on?"), PollSuggestion)
assert s.reason == "spoken" and s.question_id == "lec_sq_t9"
S.t.reject(s.id)
for _ in range(30):
    got, _d = S.at(S.now + 1).t.ask_now()
    if got is None:
        break
    assert got.source == "slide"
    S.t.closed(got.id, 0, 0, 0)
print("OK  spoken point -> suggestion; Ask now never sends it")

# 8. Mode off: nothing is sent or suggested; Ask now still works
O = Lecture(mode="off")
assert O.cover_slide1(190) == [] and O.tick(208) == [] and O.at(209).t.ask_now()[0] is not None
print("OK  mode off: no auto polls or suggestions; Ask now still works")

# 9. Mid-sentence and off-topic block everything
X = Lecture()
X.cover_slide1(190)
X.at(206).t.on_partial("and another thing")
assert X.tick(210) == []
assert X.say(212, "Remember the exam is on the twelfth of December and coursework is due Friday.") == []
assert X.tick(216) == []
print("OK  mid-sentence and off-topic talk block polls")

# 10. The instant alert: plain code, at least 5 answers, under 60% correct or 20%+ confused
assert alert_reasons(2, 0, 2) == [], "2 answers are too few to call a topic weak"
assert alert_reasons(3, 0, 0) == ["low_correct"], "from 3 answers on"
assert alert_reasons(10, 6, 1) == [] and alert_reasons(10, 5, 1) == ["low_correct"] and alert_reasons(10, 9, 2) == ["confused"]
print("OK  alert: needs 3 answers; under 60% correct or at least 20% still confused")

# 11. Topic ended but the lecturer talks straight on: wait up to 8 s for a pause, then suggest instead
H = Lecture()
assert H.cover_slide1(190) == []                                           # 204: slide covered, holding for a pause
assert H.say(207, "And the data link layer handles frames between neighbours on the same network.") == []
s = one(H.say(213, "Which brings us neatly onto the next part of the port story."), PollSuggestion)
assert s.reason == "moment" and "slide_covered" in s.signals
print("OK  topic end without a pause -> holds 8 s for one, then suggests instead of auto")

# 11b. Demo pace: a recording streams the next words at once, so no pause is seen. After the 8 s
#      hold, the finished topic still sends the auto poll instead of a card.
HD = Lecture(); HD.t.set_pace("demo")
assert HD.cover_slide1(30) == []                                           # 44: slide covered, holding
HD.at(46).t.on_partial("And the data link layer handles")                  # still talking: no pause
assert HD.tick(48) == []
HD.say(50, "And the data link layer handles frames between neighbours.")  # within the hold: wait
HD.at(51).t.on_partial("Which brings us onto")
got = HD.say(53, "Which brings us neatly onto the next part of the port story.")  # hold over, still no pause
assert len(got) == 1 and isinstance(got[0], AutoPoll) and "slide_covered" in got[0].signals, got
N2 = Lecture()                                                             # normal pace: a card, as before
N2.t.set_pace("normal"); N2.cover_slide1(190)
N2.say(200, "And the data link layer handles frames between neighbours.")
assert isinstance(N2.say(213, "Which brings us neatly onto the next part of the port story.")[0], PollSuggestion)
print("OK  demo pace: topic end without a pause -> auto poll after the 8 s hold")

# 12. Late LLM coverage counts: facts the word match missed are added, and its off-topic verdict wins
from models import Coverage
G = Lecture()
G.slide(185, 1)
G.say(190, "So that first idea, the number that picks out an app on a machine.")   # paraphrase: words miss it
assert "f1" not in G.t.covered
G.at(192).t.on_coverage(Coverage(lecture_id="lec", segment_id="t1", slide=1, fact_ids=["f1"], on_topic=True))
assert "f1" in G.t.covered
G.say(195, "Right, and I'll quickly tell you about my weekend climbing trip.")
G.at(197).t.on_coverage(Coverage(lecture_id="lec", segment_id="t2", slide=None, fact_ids=[], on_topic=False))
assert G.t.last_on_topic is False and G.tick(202) == []
print("OK  late LLM coverage adds missed facts; its off-topic verdict blocks polls")

# 13. Demo pace: 20 s warm-up and 60 s between polls; a weak result's follow-up is a different question
D = Lecture()
D.t.set_pace("demo")
assert D.t.pace_name == "demo" and D.cover_slide1(5) == [] and D.tick(19) == []   # still in the 20 s warm-up
auto = one(D.tick(23), AutoPoll)
D.t.opened(auto.question.id)
D.at(40).t.closed(auto.question.id, answered=10, correct=3, confused=0)           # weak
assert D.tick(70) == []                                                          # 47 s since the poll
fu = one(D.tick(84), PollSuggestion)
assert fu.reason == "follow_up" and fu.question_id != auto.question.id and fu.question_id not in D.t.asked
fq = D.t.questions[fu.question_id]
assert fq.fact_id == auto.question.fact_id or fq.slide == auto.question.slide
D.t.set_pace("silly")
assert D.t.pace_name == "demo"
P = Lecture(); P.t.set_pace("demo")
P.say(30, "A port is just a number that identifies which application on the host gets the data.")
P.tick(31.6)
assert "pause" in P.t.armed, "demo counts 1.5 s of quiet as a pause"
N = Lecture()
N.say(30, "A port is just a number that identifies which application on the host gets the data.")
N.tick(31.6)
assert "pause" not in N.t.armed, "normal needs 3 s"
print("OK  demo pace: 20 s warm-up, 60 s gap; follow-up is a different question on the same fact or slide")

# 14. A rejected question is not offered again for 10 minutes, even when it is the only one left
only = [q for q in bank if q.slide == 1][:1]
R = Lecture(questions=only, mode="suggestions_only")
R.slide(190, 1)
outs = [x for i, text in enumerate(SLIDE1) for x in R.say(192 + 3 * i, text)] + R.tick(208)
s = one(outs, PollSuggestion)
R.at(R.now).t.reject(s.id)
assert R.say(340, "To summarise, a port is the number that picks the application.") == []   # reject gap over, cooldown not
assert R.tick(344) == []
again = one(R.say(820, "To sum up, the port tells the host which application gets the data."), PollSuggestion)
assert again.question_id == s.question_id
print("OK  rejected question stays away for the cooldown, then may come back last")

# 15. Ask now prefers facts nobody has been asked about yet
A = Lecture()
slide_facts = {q.fact_id for q in bank if q.source == "slide"}
seen = []
for i in range(len(slide_facts)):
    got, _d = A.at(10 + i).t.ask_now()
    A.t.closed(got.id, 0, 0, 0)
    seen.append(got.fact_id)
assert len(set(seen)) == len(slide_facts), seen
print(f"OK  Ask now covers all {len(slide_facts)} facts before repeating one")

# 16. restore(): questions polled before a restart are never used again
T = Lecture()
T.t.restore([bank[0].id, "no-such-question"])
assert bank[0].id in T.t.asked and bank[0].fact_id in T.t.asked_facts
for _ in range(len(bank)):
    got, _d = T.at(T.now + 1).t.ask_now()
    if got is None:
        break
    assert got.id != bank[0].id
    T.t.closed(got.id, 0, 0, 0)
print("OK  restore: questions asked before a restart are not asked again")

# 17. Topics from slide titles: a new topic + pause is the strong moment; a slide change inside a
#     topic only gives a suggestion. "Example" titles carry on; words in many titles do not join topics.
from app.agents.timing import topic_starts
TITLED = [Slide(number=1, text="Transport layer basics\nA port is..."), Slide(number=2, text="Transport layer: the handshake"),
          Slide(number=3, text="Application protocols"), Slide(number=4, text="TCP and UDP")]
assert topic_starts(TITLED) == {3, 4}, topic_starts(TITLED)
assert topic_starts([Slide(number=1, text="Type equivalence"), Slide(number=2, text="Java example"),
                     Slide(number=3, text="Soundness of programs")]) == {3}
def titled():
    x = Lecture()
    x.t = Timing("lec", bank, facts, clock=lambda: x.now, slides=TITLED)
    return x
W = titled(); W.slide(185, 1); W.say(190, SLIDE1[0])
out = W.slide(195, 2) + W.tick(199)                       # same topic, then a pause
assert any(isinstance(o, PollSuggestion) for o in out) and not any(isinstance(o, AutoPoll) for o in out), out
T = titled(); T.slide(185, 1); T.say(190, SLIDE1[0])
assert T.slide(195, 3) == []                               # a new topic: hold for a pause
auto = one(T.tick(199), AutoPoll)
assert "topic_change" in auto.signals and auto.question.fact_id == "f1", auto
print("OK  topics: a new topic + pause sends an auto poll; a slide change inside a topic only suggests")

# 18. A new lecture session: every question may be asked again, stopped ones too
NS = Lecture()
q1, _ = NS.at(5).t.ask_now(); NS.t.closed(q1.id, 0, 0, 0)
NS.t.stop(q1.id)
assert q1.id in NS.t.stopped and q1.fact_id in NS.t.asked_facts
NS.t.new_session()
assert not NS.t.asked and not NS.t.asked_facts and not NS.t.stopped and not NS.t.covered
assert NS.t._usable(NS.t.questions[q1.id]), "a stopped question is usable in a new session"
q2, _ = NS.at(10).t.ask_now()
assert q2.id == q1.id, "the same best question can be asked again in a new session"
print("OK  new session: asked and stopped questions are usable again")

for s in list(L.t.suggested.values()) + list(S.t.suggested.values()):
    PollSuggestion.model_validate(s.model_dump())
print("ALL PASSED")
