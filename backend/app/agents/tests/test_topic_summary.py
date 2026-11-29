# Run from the repo root: .venv/bin/python backend/app/agents/tests/test_topic_summary.py  (no key needed, the AI is faked)
import asyncio, json, sys, time
sys.path.insert(0, "backend")
from pydantic import TypeAdapter
from models import Fact, PollResult, QuestionCheck, TopicSummary
from app.agents import llm
from app.agents.question_prep import build_questions
from app.agents.topic_summary import check_text, make_alert, summarise, template

facts = TypeAdapter(list[Fact]).validate_python(json.load(open("contracts/samples/facts.json")))
by_id = {f.id: f for f in facts}
q = next(q for q in build_questions("lec", facts) if q.fact_id == "f7")      # Protocols by layer, multiple choice
q = q.model_copy(update={"check": QuestionCheck(verdict="pass", reasons=[], ai_reviewed=True)})
right = q.key.response
wrong = [o for o in q.item.options if o.id != right]
counts = {right: 19, wrong[0].id: 12, wrong[1].id: None}
counts.update({o.id: 0 for o in wrong[2:]})
stats = PollResult(poll_id="p3", question_id=q.id, answered=35, percent_correct=54.3, options=counts,
                   why=11, confused=8, closed=True)
fact = by_id["f7"]
calls = []
def say(text, delay=0.0):
    async def complete_json(system, prompt, name, schema):
        calls.append(prompt)
        await asyncio.sleep(delay)
        return json.dumps({"text": text})
    return complete_json

# 1. Template: only the numbers, "a few" for a hidden count (only when MIN_GROUP_SIZE hides them)
t = template(stats, q, fact)
assert t == f"Protocols by layer: 54% of 35 answered correctly. Most common wrong answer: {wrong[0].text} (12); 8 pressed Still confused.", t
hidden = stats.model_copy(update={"confused": None})
assert "; a few pressed Still confused." in template(hidden, q, fact)
assert check_text("Protocols by layer: 54% of 35 answered correctly. 11 pressed Why? and 8 pressed Still confused.", stats, q) is None
print(f"OK  template: \"{t}\"")

# 2. A good AI summary is used, and the prompt carries the stats, the answer and the fact as data
llm.complete_json = say(f"Protocols by layer: 54% of 35 students answered correctly. The most common wrong answer was {wrong[0].text}, chosen by 12.")
s = asyncio.run(summarise("lec", stats, q, fact))
TopicSummary.model_validate(s.model_dump())
assert s.source == "ai" and s.fact_id == "f7" and s.poll_id == "p3" and "54%" in s.text
p = calls[-1]
assert '"answered": 35' in p and '"correct": true' in p and "<data>" in p and fact.source.quote.split("\n")[0] in p
print(f"OK  AI summary used: \"{s.text}\"")

# 3. Anything beyond the numbers falls back to the template
bad = {
    "a reason": "Protocols by layer: 54% of 35 answered correctly, probably because students mix up the layers.",
    "advice": "Protocols by layer: 54% of 35 answered correctly. You should revisit the transport layer.",
    "a made-up number": "Protocols by layer: 61% of 35 answered correctly.",
    "a hidden count": f"Protocols by layer: 54% of 35 answered correctly; 3 chose {wrong[1].text}.",
    "too long": "Protocols by layer: 54% of 35 answered correctly. " * 4,
    "'a few' for a real 0": "Protocols by layer: 54% of 35 answered correctly; a few pressed Why?",
}
for why, text in bad.items():
    if why.startswith("'a few"):
        stats_ = stats
        stats = stats.model_copy(update={"options": {k: (v if v is not None else 0) for k, v in stats.options.items()}})
        t_saved, t = t, template(stats, q, fact)
    llm.complete_json = say(text)
    s = asyncio.run(summarise("lec", stats, q, fact))
    assert s.source == "template" and s.text == t, (why, s)
    assert check_text(text, stats, q) is not None
    if why.startswith("'a few"):
        stats, t = stats_, t_saved
print(f"OK  {len(bad)} unusable AI replies (reason, advice, made-up number, hidden count, too long, 'a few' for a real 0) -> template")

# 4. Slow or failing AI -> template within the timeout; under 3 answers -> nothing yet
llm.complete_json = say("Protocols by layer: 54% of 35 answered correctly.", delay=10)
t0 = time.perf_counter()
s = asyncio.run(summarise("lec", stats, q, fact, timeout=0.3))
assert s.source == "template" and time.perf_counter() - t0 < 1.0
async def down(*a): raise RuntimeError("429 quota")
llm.complete_json = down
assert asyncio.run(summarise("lec", stats, q, fact)).source == "template"
calls.clear(); llm.complete_json = say("x")
few = stats.model_copy(update={"answered": 2, "percent_correct": 50.0})
assert asyncio.run(summarise("lec", few, q, fact)) is None and not calls
calls.clear(); llm.complete_json = say("Protocols by layer: 67% of 3 answered correctly.")
three = stats.model_copy(update={"answered": 3, "percent_correct": 66.7, "options": {o.id: 0 for o in q.item.options}, "why": 0, "confused": 0})
assert asyncio.run(summarise("lec", three, q, fact)) is not None, "3 answers are enough"
print("OK  slow AI -> template within the timeout; AI down -> template; under 3 answered -> no summary, no call")

# 5. The instant alert is plain code on the raw counts
a = make_alert("lec", "p3", q.id, answered=35, correct=19, confused=8)
assert a.reasons == ["low_correct", "confused"] and a.percent_correct == 54.3 and a.percent_confused == 22.9
assert make_alert("lec", "p1", q.id, answered=38, correct=32, confused=2) is None
assert make_alert("lec", "p1", q.id, answered=2, correct=0, confused=2) is None
assert make_alert("lec", "p1", q.id, answered=3, correct=1, confused=0).reasons == ["low_correct"]
print("OK  alert: 54% correct and 23% confused -> both reasons; good result or under 3 answers -> no alert")
print("ALL PASSED")
