# Run from the repo root: .venv/bin/python backend/app/agents/tests/test_question_prep.py  (no key needed, no model used)
import json, sys
sys.path.insert(0, "backend")
from pydantic import TypeAdapter
from models import CheckInQuestion, Fact
from app.agents.question_prep import prepare_questions, _gives_away

facts = TypeAdapter(list[Fact]).validate_python(json.load(open("contracts/samples/facts.json")))
by_id = {f.id: f for f in facts}
qs = prepare_questions("lec_demo", facts)
TypeAdapter(list[CheckInQuestion]).validate_python([q.model_dump() for q in qs])

for q in qs:
    print(f"  [{q.kind[:2]}] slide {q.slide} {q.fact_id:>4}: {q.item.prompt}")
    for o in q.item.options:
        print(f"        {'*' if o.id == q.key.response else ' '} {o.text}")

# 1. Only approved slide facts, at most 2 each, every slide fact covered
slide_facts = {f.id for f in facts if f.approval == "approved" and f.source.kind == "slide"}
per_fact = {}
for q in qs:
    per_fact[q.fact_id] = per_fact.get(q.fact_id, 0) + 1
assert set(per_fact) == slide_facts, set(per_fact) ^ slide_facts
assert max(per_fact.values()) <= 2
assert "f12" not in per_fact  # spoken-only fact: left to A8
print(f"OK  {len(qs)} questions for {len(per_fact)} facts, none for the spoken-only fact")

# 2. Every question is well formed and fair
for q in qs:
    f = by_id[q.fact_id]
    ids = [o.id for o in q.item.options]
    assert q.key.response in ids and len(set(ids)) == len(ids), q.id
    assert q.slide == int(f.source.ref) and q.source == "slide" and q.seconds == 20
    assert q.key.fact_id == f.id and q.item.id == q.id and q.key.explanation
    assert len(q.item.prompt) <= 160
    if q.kind == "true_false":
        assert ids == ["true", "false"]
    else:
        right = next(o.text for o in q.item.options if o.id == q.key.response)
        assert 2 <= len(ids) <= 4 and not _gives_away(q.item.prompt, right), q.id
        assert len({o.text.lower() for o in q.item.options}) == len(ids), q.id
assert len({q.id for q in qs}) == len(qs) and qs[0].id == "lec_demo_q1"
assert [q.slide for q in qs] == sorted(q.slide for q in qs)
print("OK  answers are options, no prompt gives its answer away, ids unique, slide order")

# 3. Answers are spread over positions, the true/false mix has both, and it is stable
pos = {[o.id for o in q.item.options].index(q.key.response) for q in qs if q.kind == "multiple_choice"}
assert len(pos) >= 2, pos
assert {q.key.response for q in qs if q.kind == "true_false"} == {"true", "false"}
again = prepare_questions("lec_demo", facts)
assert [q.model_dump() for q in again] == [q.model_dump() for q in qs]
print("OK  correct option position varies, both true and false answers, same input gives same bank")

# 4. Pending facts and empty input give nothing
pending = [f.model_copy(update={"approval": "pending"}) for f in facts]
assert prepare_questions("l", pending) == [] and prepare_questions("l", []) == []
print("OK  unapproved facts give no questions")
print("ALL PASSED")
