# Run from the repo root: .venv/bin/python backend/app/agents/tests/test_timing.py  (no key needed, no model, fake clock)
# Replays a scripted lecture on the sample deck through coverage + timing and checks when polls are suggested.
import json, sys
sys.path.insert(0, "backend")
from pydantic import TypeAdapter
from models import CheckInQuestion, Fact, PollDecision, PollSuggestion, Slide, TranscriptSegment
from app.agents.coverage import Matcher
from app.agents.question_prep import prepare_questions
from app.agents.timing import Timing

facts = TypeAdapter(list[Fact]).validate_python(json.load(open("contracts/samples/facts.json")))
slides = TypeAdapter(list[Slide]).validate_python(json.load(open("contracts/samples/slides.json")))
bank = prepare_questions("lec", facts)
# Add a speech question (from A8) so we can check Ask now never uses it.
speech_q = bank[0].model_copy(update={"id": "lec_speech1", "fact_id": "f12", "slide": 4, "source": "speech"})
bank.append(speech_q)
qs = {q.id: q for q in bank}

now = [0.0]
t = Timing("lec", bank, facts, clock=lambda: now[0])
matcher = Matcher(facts, slides)
n = [0]

def at(sec): now[0] = sec
def say(sec, text):
    at(sec); n[0] += 1
    seg = TranscriptSegment(id=f"t{n[0]}", start=sec - 2, end=sec, text=text)
    return t.on_segment(seg, matcher.match("lec", seg, t.current_slide))
def tick(sec): at(sec); return t.tick()
def slide(sec, num): at(sec); return t.on_slide(num)
def check(got, expect, label):
    assert (got is not None) == expect, f"{label}: expected {'a suggestion' if expect else 'none'}, got {got}"
    print(f"OK  t={now[0]:>5.0f}s  {label}" + (f"  -> \"{got.topic}\" {got.signals}" if got else ""))
    return got

check(slide(0, 1), False, "lecture starts on slide 1")
check(say(10, "A port is just a number that identifies which application on the host gets the data."), False, "covers Port")
check(tick(14), False, "pause, but still in the 3-minute warm-up")
check(say(190, "Latency is how long it takes data to get from the sender to the receiver."), False, "covers Latency; no signal yet")
at(191); t.on_partial("and throughput is")
check(tick(195), False, "4 s quiet but mid-sentence: no pause")
check(say(197, "Throughput, on the other hand, is how much data gets delivered every second."), False, "covers Throughput")
s1 = check(say(199, "Okay, any questions?"), True, "signpost after on-topic talk: suggest")
assert qs[s1.question_id].fact_id == "f4" and s1.signals == ["signpost"], s1   # most recently covered
assert all(qs[a].fact_id != "f4" for a in s1.alternatives) and len(s1.alternatives) == 3
check(say(203, "That is the key point about throughput on this slide."), False, "suggestion still waiting: no second one")

d = t.decision("send", s1.id, s1.question_id)
assert d.action == "send" and d.signals == ["signpost"] and d.seconds_since_last_poll is None
t.sent(s1.question_id, "suggested")
print(f"OK  t={now[0]:>5.0f}s  lecturer sends it; decision logged {d.signals}")

check(slide(230, 2), False, "slide 2: moved on, but 5-minute gap since the poll")
check(say(240, "First the client sends a SYN, then the server replies with a SYN-ACK."), False, "covers handshake")
check(say(250, "And only once the handshake is done do we exchange any application data."), False, "slide 2 fully covered, gap still blocks")

at(320)
q = t.ask_now()
assert q is not None and q.source == "slide" and q.slide == 2 and q.fact_id in {"f6", "f10"}, q
d = t.decision("ask_now", None, q.id)
assert d.seconds_since_last_poll == 117.0
t.sent(q.id, "ask_now")
print(f"OK  t=  320s  Ask now ignores the gap: \"{q.item.prompt[:50]}...\" (slide {q.slide})")

check(slide(590, 3), False, "slide 3 (slide 2 was covered: slide_change armed), gap from Ask now")
check(say(595, "Remember the exam is on the twelfth of December and coursework is due Friday."), False, "admin talk: off topic")
check(tick(600), False, "quiet after off-topic talk: no pause, no suggestion")
check(say(610, "So HTTP and DNS sit at the application layer, while TCP and UDP are transport."), False, "covers layers, 290 s since Ask now")
s2 = check(tick(625), True, "pause, 305 s since the last poll: suggest")
assert qs[s2.question_id].fact_id == "f7" and "pause" in s2.signals and "slide_covered" in s2.signals, s2

d = t.decision("skip", s2.id, s2.question_id)
assert d.signals == s2.signals
t.skipped(s2.id)
print(f"OK  t=  630s  lecturer skips it")
check(say(700, "Let's recap the application layer protocols we just saw."), False, "signpost 70 s after a skip: too soon")
s3 = check(say(760, "To summarise, application protocols sit on top of transport."), True, "signpost 130 s after the skip: suggest again")
assert s3.question_id != s2.question_id  # the skipped question is offered last
waiting = t.waiting
check(say(780, "To summarise again, the layers stack."), False, "unanswered suggestion still blocks")
check(say(810, "Moving on, the transport layer protocols."), True, "after 45 s an ignored suggestion stops blocking")
assert t.waiting.id != waiting.id

# Ask now never picks the speech question, even when it is the only one covered.
t2 = Timing("lec", [speech_q, bank[-2]], facts, clock=lambda: now[0])
t2.covered["f12"] = 1
assert t2.ask_now().source == "slide"
t2.sent(bank[-2].id, "ask_now")
assert t2.ask_now() is None
print("OK  Ask now never sends a speech question; None once every slide question was asked")

for s in t.suggested.values():
    PollSuggestion.model_validate(s.model_dump())
    assert s.question_id in qs and set(s.alternatives) <= set(qs)
PollDecision.model_validate(d.model_dump())
print("ALL PASSED")
