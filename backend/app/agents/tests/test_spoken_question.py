# Run from the repo root: .venv/bin/python backend/app/agents/tests/test_spoken_question.py  (no key needed, the model is faked)
import asyncio, json, sys
sys.path.insert(0, "backend")
from pydantic import TypeAdapter
from models import CheckInQuestion, Fact, TranscriptSegment
from app.agents import llm
from app.agents.question_prep import prepare_spoken_question
from app.agents.timing import Timing

facts = TypeAdapter(list[Fact]).validate_python(json.load(open("contracts/samples/facts.json")))
known = [f for f in facts if f.source.kind == "slide"]
calls = []
def fake(reply):
    async def complete_json(system, prompt, name, schema):
        calls.append(prompt)
        return json.dumps({"facts": reply})
    return complete_json
nulls = {k: None for k in ["term", "meaning", "title", "steps", "categories", "statement", "is_true", "explanation"]}

# 1. An on-topic spoken point gives a pending speech fact and a speech question on the current slide
seg = TranscriptSegment(id="t9", start=60, end=66, text="Something that isn't written here: TCP slows down its sending rate when it detects packet loss.")
llm.complete_json = fake([nulls | {"type": "claim", "slide": 1, "quote": "TCP slows down its sending rate when it detects packet loss",
                                   "statement": "TCP slows its sending rate when it detects packet loss.", "is_true": True,
                                   "explanation": "The lecturer said this aloud."}])
fact, q = asyncio.run(prepare_spoken_question("lec", seg, 4, known))
CheckInQuestion.model_validate(q.model_dump())
assert (fact.id, fact.source.kind, fact.source.ref, fact.approval) == ("lec_sp_t9", "speech", "t9", "pending")
assert (q.id, q.fact_id, q.slide, q.source, q.kind) == ("lec_sq_t9", "lec_sp_t9", 4, "speech", "true_false")
assert q.item.id == q.id and q.key.response == "true" and q.key.fact_id == fact.id
print(f"OK  on-topic point -> pending speech fact + question: \"{q.item.prompt}\" (slide {q.slide})")

# 2. Off-topic talk never reaches the model
calls.clear()
for text in ("The exam is on the twelfth and coursework is due on Friday at noon.",
             "My cat once unplugged my router during a video call, which was hilarious."):
    assert asyncio.run(prepare_spoken_question("lec", TranscriptSegment(id="t1", start=0, end=1, text=text), 4, known)) is None
assert not calls
print("OK  admin talk and a joke give nothing, with no model call")

# 3. The model finding nothing gives nothing
llm.complete_json = fake([])
assert asyncio.run(prepare_spoken_question("lec", seg, 4, known)) is None
print("OK  no point found -> None")

# 4. Timing can suggest the speech question but Ask now never sends it
t = Timing("lec", [q], known + [fact], clock=lambda: 0.0)
t.covered[fact.id] = 1
assert t._candidates() == [q] and t.ask_now() is None
print("OK  timing can suggest it; Ask now never sends it")
print("ALL PASSED")
