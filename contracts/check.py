"""Checks the samples against backend/models.py. Run: python contracts/check.py"""

import json
import sys
from pathlib import Path

from pydantic import TypeAdapter

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
import models as m  # noqa: E402

SAMPLES = ROOT / "contracts" / "samples"
SHAPES = {
    "lecture": m.Lecture,
    "slides": list[m.Slide],
    "transcript": list[m.TranscriptSegment],
    "facts": list[m.Fact],
    "games": list[m.Game],
    "student_games": list[m.StudentGame],
    "answer_in": m.AnswerIn,
    "answer_out": list[m.AnswerOut],
    "progress": list[m.ItemProgress],
    "users": list[m.User],
    "attempts": list[m.Attempt],
    "dashboard": m.Dashboard,
    "events": list[m.Event],
    "questions": list[m.CheckInQuestion],
    "coverage": list[m.Coverage],
    "suggestions": list[m.PollSuggestion],
    "polls": list[m.Poll],
    "student_poll": m.StudentPoll,
    "poll_answer_in": m.PollAnswerIn,
    "poll_decisions": list[m.PollDecision],
    "poll_results": list[m.PollResult],
}

data = {}
for name, shape in SHAPES.items():
    raw = (SAMPLES / f"{name}.json").read_text(encoding="utf-8")
    TypeAdapter(shape).validate_json(raw)
    data[name] = json.loads(raw)

# Grounding: every quote must appear in the slide or segment it cites.
sources = {("slide", str(s["number"])): s["text"] for s in data["slides"]}
sources |= {("speech", t["id"]): t["text"] for t in data["transcript"]}
for f in data["facts"]:
    src = f["source"]
    assert src["quote"] in sources.get((src["kind"], src["ref"]), ""), f"{f['id']}: quote not in source"

# Games: every item has one valid answer, and no unapproved fact is used.
approved = {f["id"] for f in data["facts"] if f["approval"] == "approved"}
for g in data["games"]:
    gid = g["game_id"]
    assert set(g["key"]) == {i["id"] for i in g["items"]}, f"{gid}: key does not cover the items"
    cells = {}
    for i in g["items"]:
        a = g["key"][i["id"]]
        assert a["fact_id"] in approved, f"{gid}: unapproved fact"
        if i["options"]:
            assert a["response"] in {o["id"] for o in i["options"]}, f"{gid}: unknown option"
        if slot := i["grid"]:
            word = a["response"]
            assert word.isalpha() and len(word) == slot["length"], f"{gid}: bad word {word}"
            down = slot["direction"] == "down"
            for n, letter in enumerate(word):
                cell = (slot["row"] + n * down, slot["col"] + n * (not down))
                assert cells.setdefault(cell, letter) == letter, f"{gid}: letters clash at {cell}"

# Live check-ins: questions come from approved facts on their own slide, with one valid answer.
facts_by_id = {f["id"]: f for f in data["facts"]}
questions = {q["id"]: q for q in data["questions"]}
for q in data["questions"]:
    qid, fact = q["id"], facts_by_id.get(q["fact_id"])
    assert fact and fact["approval"] == "approved", f"{qid}: not an approved fact"
    assert q["key"]["fact_id"] == q["fact_id"], f"{qid}: key names another fact"
    assert q["key"]["response"] in {o["id"] for o in q["item"]["options"]}, f"{qid}: answer is not an option"
    assert q["source"] == fact["source"]["kind"], f"{qid}: source differs from its fact"
    if q["source"] == "slide":
        assert str(q["slide"]) == fact["source"]["ref"], f"{qid}: wrong slide"
    if q["kind"] == "true_false":
        assert [o["id"] for o in q["item"]["options"]] == ["true", "false"], f"{qid}: true/false options"

segments = {t["id"] for t in data["transcript"]}
for c in data["coverage"]:
    assert c["segment_id"] in segments, f"coverage: unknown segment {c['segment_id']}"
    assert set(c["fact_ids"]) <= set(facts_by_id), "coverage: unknown fact"
    assert c["on_topic"] or not c["fact_ids"], "coverage: off-topic talk cannot cover a fact"

for s in data["suggestions"]:
    assert {s["question_id"], *s["alternatives"]} <= set(questions), f"{s['id']}: unknown question"
for p in data["polls"]:
    assert p["question_id"] in questions, f"{p['id']}: unknown question"
    if p["trigger"] == "ask_now":
        assert questions[p["question_id"]]["source"] == "slide", f"{p['id']}: Ask now sent a speech question"
sp = data["student_poll"]
assert sp["poll_id"] in {p["id"] for p in data["polls"]}, "student_poll: unknown poll"
assert "key" not in sp and "key" not in sp["item"], "student_poll: carries the answer"

print("All samples are valid.")
