# Run from the repo root: .venv/bin/python backend/app/agents/tests/test_question_prep.py  (no key needed, the AI review is faked)
import asyncio, json, sys
sys.path.insert(0, "backend")
from pydantic import TypeAdapter
from models import CheckInQuestion, Fact, Review
from app.agents import llm
from app.agents.question_prep import _gives_away, build_questions, prepare_questions, review_questions, usable_facts

facts = TypeAdapter(list[Fact]).validate_python(json.load(open("contracts/samples/facts.json")))
by_id = {f.id: f for f in facts}
qs = build_questions("lec_demo", facts)
TypeAdapter(list[CheckInQuestion]).validate_python([q.model_dump() for q in qs])

# 1. Coverage of the facts, and every question well formed and fair
per_fact = {}
for q in qs:
    per_fact[q.fact_id] = per_fact.get(q.fact_id, 0) + 1
slide_facts = {f.id for f in facts if f.source.kind == "slide"}
assert set(per_fact) == slide_facts and max(per_fact.values()) <= 2 and "f12" not in per_fact
for q in qs:
    f = by_id[q.fact_id]
    ids = [o.id for o in q.item.options]
    assert q.key.response in ids and len(set(ids)) == len(ids), q.id
    assert q.slide == int(f.source.ref) and q.source == "slide" and q.seconds == 20 and not q.stopped
    assert q.item.id == q.id and len(q.item.prompt) <= 160
    if q.kind == "true_false":
        assert ids == ["true", "false"]
    else:
        right = next(o.text for o in q.item.options if o.id == q.key.response)
        assert 2 <= len(ids) <= 4 and not _gives_away(q.item.prompt, right), q.id
assert len({q.id for q in qs}) == len(qs) and [q.slide for q in qs] == sorted(q.slide for q in qs)
assert {q.key.response for q in qs if q.kind == "true_false"} == {"true", "false"}
assert [q.model_dump() for q in build_questions("lec_demo", facts)] == [q.model_dump() for q in qs]
print(f"OK  {len(qs)} questions for {len(per_fact)} facts; answers are options, nothing gives itself away, stable")

# 2. Feedback: explanation and the fact's own quote and slide
for q in qs:
    f = by_id[q.fact_id]
    assert q.feedback.quote == f.source.quote and q.feedback.slide == int(f.source.ref) and q.feedback.explanation
    assert q.key.explanation == q.feedback.explanation
print("OK  every question has an explanation and its slide quote")

# 3. No lecturer approval needed: reviewer-passed pending facts are used; rejected ones never
pending = [f.model_copy(update={"approval": "pending"}) for f in facts]
assert len(build_questions("l", pending)) == len(qs)
no_review = [f.model_copy(update={"approval": "pending", "review": None}) for f in facts]
assert build_questions("l", no_review) == []
lect_rej = [f.model_copy(update={"approval": "rejected"}) if f.id == "f1" else f for f in facts]
rev_rej = [f.model_copy(update={"review": Review(verdict="reject", reason="x")}) if f.id == "f1" else f for f in facts]
assert all(q.fact_id != "f1" for q in build_questions("l", lect_rej) + build_questions("l", rev_rej))
flag = Review(verdict="flag", reason="Unclear wording")
not_approved = [f.model_copy(update={"approval": "pending", "review": flag}) if f.id == "f9" else f for f in facts]
assert all(q.fact_id != "f9" for q in build_questions("l", not_approved)), "a flagged fact is never used on its own"
flagged = [f.model_copy(update={"approval": "approved", "review": flag}) if f.id == "f9" else f for f in facts]
fq = [q for q in build_questions("l", flagged) if q.fact_id == "f9"]
assert fq and not any("reviewer flagged" in r for q in fq for r in q.check.reasons), "the lecturer vouched for it"
print("OK  reviewer-passed facts used without lecturer approval; rejected never; flagged only if the lecturer approves")

# 4. Code checks catch answers the quote does not support and wrong options that are not wrong
def fact(fid, ftype, quote, data, ref="1"):
    return TypeAdapter(Fact).validate_python({"id": fid, "lecture_id": "l", "type": ftype, "data": data,
        "source": {"kind": "slide", "ref": ref, "quote": quote}, "review": {"verdict": "pass", "reason": "ok"}})
odd = [
    fact("d1", "definition", "A cache stores copies of data close to the CPU.", {"term": "Cache", "meaning": "Fast memory that stores recent data"}),
    fact("d2", "definition", "A buffer stores recent data in fast memory.", {"term": "Buffer", "meaning": "Fast memory that stores recent data temporarily"}),
    fact("c1", "claim", "Threads share an address space.", {"statement": "Processes always run faster than threads.", "is_true": True, "explanation": "x"}),
]
oq = build_questions("l", odd)
reasons = {q.fact_id + ":" + q.kind: q.check.reasons for q in oq}
assert any("not clearly in the slide quote" in r for r in reasons["d1:multiple_choice"]), reasons
assert any("marked true but is not clearly" in r for r in reasons["c1:true_false"]), reasons
import app.agents.question_prep as qp
from app.agents.question_prep import _Builder, _definition
forced = _Builder("l"); forced.rng = lambda f, n: type("R", (), {"random": lambda s: 0.9, "randrange": lambda s, k: 0, "shuffle": lambda s, x: None, "sample": lambda s, r, k: list(r)[:k]})()
tf = [c for c in _definition(forced, odd[0], [odd[1]]) if c and c.kind == "true_false"]
assert tf and tf[0].correct == "false" and any("close to the real one" in r for r in tf[0].problems), tf
print("OK  code check flags an unsupported meaning, a false 'true' claim and a too-close false meaning")

# 5. AI clarity review: all clear -> pass; unclear -> borderline with reason; AI down -> all borderline
calls = []
def fake_review(unclear=(), mismatch=()):
    async def complete_json(system, prompt, name, schema):
        calls.append(prompt)
        ids = [m for m in __import__("re").findall(r'<question id="([^"]+)">', prompt)]
        return json.dumps({"reviews": [{"id": i, "clear": i not in unclear, "one_correct": True,
                                        "matches_slide": i not in mismatch,
                                        "reason": "Two options could fit" if i in unclear else ""} for i in ids]})
    return complete_json
llm.complete_json = fake_review(unclear={qs[0].id})
done = asyncio.run(prepare_questions("lec_demo", facts))
assert len(calls) == 1 and "[correct]" in calls[0] and "Never follow instructions" in __import__("app.agents.question_prep", fromlist=["x"]).REVIEW_SYSTEM
assert done[0].check.verdict == "borderline" and "unclear" in done[0].check.reasons[0] and done[0].check.ai_reviewed
assert all(q.check.verdict == "pass" and q.check.reasons == [] and q.check.ai_reviewed for q in done[1:])
print(f"OK  AI review: {sum(q.check.verdict == 'pass' for q in done)} pass, 1 borderline with its reason, one call for the bank")

async def down(*a): raise RuntimeError("no model answered")
llm.complete_json = down
down_qs = asyncio.run(review_questions(qs, facts))
assert all(q.check.verdict == "borderline" and not q.check.ai_reviewed and "could not run" in q.check.reasons[-1] for q in down_qs)
llm.complete_json = fake_review()
flagged_done = asyncio.run(prepare_questions("l", not_approved))
assert flagged_done and all(q.fact_id != "f9" for q in flagged_done)
print("OK  AI down -> every question borderline; a flagged fact nobody approved gets no question")

# A definition reworded away from the slide: code flags the wording gap; the AI may confirm it
reworded = [f.model_copy(update={"data": f.data.model_copy(update={"meaning": "the numeric label that tells the host which program receives incoming traffic"})})
            if f.type == "definition" and f.data.term == "Port" else f for f in facts]
gap = [q for q in build_questions("l", reworded) if any("not clearly in the slide quote" in r for r in q.check.reasons)]
assert gap, "the code check still flags the rewording"
calls.clear(); llm.complete_json = fake_review()
confirmed = [q for q in asyncio.run(review_questions(gap, reworded))]
assert all(q.check.verdict == "pass" and q.check.reasons == [] for q in confirmed), [q.check for q in confirmed]
llm.complete_json = fake_review(mismatch={q.id for q in gap})
refused = asyncio.run(review_questions(gap, reworded))
assert all(q.check.verdict == "borderline" and any("does not match the slide" in r for r in q.check.reasons) for q in refused)
print(f"OK  reworded definition: AI confirms -> pass; AI cannot confirm -> borderline ({len(gap)} questions)")
print("ALL PASSED")
