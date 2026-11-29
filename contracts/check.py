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
    "settings": m.LiveSettings,
    "suggestions": list[m.PollSuggestion],
    "polls": list[m.Poll],
    "student_poll": m.StudentPoll,
    "poll_answer_in": m.PollAnswerIn,
    "poll_answer_out": m.PollAnswerOut,
    "poll_feedback": m.Feedback,
    "poll_answers": list[m.Attempt],
    "poll_presses": list[m.PollPress],
    "poll_decisions": list[m.PollDecision],
    "poll_results": list[m.PollResult],
    "poll_alerts": list[m.PollAlert],
    "topic_summaries": list[m.TopicSummary],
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

# Live check-ins: questions come from facts the reviewer passed, quote them, and have one valid answer.
facts_by_id = {f["id"]: f for f in data["facts"]}
questions = {q["id"]: q for q in data["questions"]}
for q in data["questions"]:
    qid, fact = q["id"], facts_by_id.get(q["fact_id"])
    assert fact and fact["approval"] != "rejected" and (fact["review"] or {}).get("verdict") != "reject", f"{qid}: unusable fact"
    assert q["key"]["fact_id"] == q["fact_id"], f"{qid}: key names another fact"
    assert q["key"]["response"] in {o["id"] for o in q["item"]["options"]}, f"{qid}: answer is not an option"
    assert q["source"] == fact["source"]["kind"], f"{qid}: source differs from its fact"
    assert q["feedback"]["quote"] == fact["source"]["quote"], f"{qid}: feedback quote is not the fact's quote"
    if q["source"] == "slide":
        assert str(q["slide"]) == fact["source"]["ref"] == str(q["feedback"]["slide"]), f"{qid}: wrong slide"
    else:
        assert q["check"]["verdict"] == "borderline", f"{qid}: a spoken point is never auto"
    if q["check"]["verdict"] == "pass":
        assert not q["check"]["reasons"] and q["check"]["ai_reviewed"], f"{qid}: pass needs no reasons and the AI review"
    if q["kind"] == "true_false":
        assert [o["id"] for o in q["item"]["options"]] == ["true", "false"], f"{qid}: true/false options"

segments = {t["id"] for t in data["transcript"]}
for c in data["coverage"]:
    assert c["segment_id"] in segments, f"coverage: unknown segment {c['segment_id']}"
    assert set(c["fact_ids"]) <= set(facts_by_id), "coverage: unknown fact"
    assert c["on_topic"] or not c["fact_ids"], "coverage: off-topic talk cannot cover a fact"

for s_ in data["suggestions"]:
    assert {s_["question_id"], *s_["alternatives"]} <= set(questions), f"{s_['id']}: unknown question"
    assert s_["expires_at"] > s_["at"], f"{s_['id']}: expires before it starts"

stopped_at = {}
open_until = []
for p in sorted(data["polls"], key=lambda p: p["sent_at"]):
    q = questions[p["question_id"]]
    if p["kind"] == "auto":
        assert q["check"]["verdict"] == "pass" and q["source"] == "slide", f"{p['id']}: auto polls use pass slide questions only"
    if p["kind"] == "ask_now":
        assert q["source"] == "slide", f"{p['id']}: Ask now sent a speech question"
    assert q["id"] not in stopped_at or stopped_at[q["id"]] > p["sent_at"], f"{p['id']}: reuses a stopped question"
    assert all(p["sent_at"] >= until for until in open_until), f"{p['id']}: two polls open at once"
    open_until.append(p["closes_at"])
    if p["status"] == "stopped":
        stopped_at[q["id"]] = p["sent_at"]
        assert q["stopped"], f"{p['id']}: stopped poll but its question is not marked stopped"

def hidden_ok(n):
    return n is None or n >= 0  # null only when MIN_GROUP_SIZE hides small counts

polls = {p["id"]: p for p in data["polls"]}
for r in data["poll_results"]:
    assert r["poll_id"] in polls and polls[r["poll_id"]]["question_id"] == r["question_id"], f"{r['poll_id']}: wrong poll"
    counts = [r["answered"], r["why"], r["confused"], *r["options"].values()]
    assert all(hidden_ok(n) for n in counts), f"{r['poll_id']}: a count from 1 to 4 is shown"
    assert r["percent_correct"] is None or (r["answered"] or 0) >= 1, f"{r['poll_id']}: percent with no answers"
    assert set(r["options"]) == {o["id"] for o in questions[r["question_id"]]["item"]["options"]}, f"{r['poll_id']}: options"
for a in data["poll_alerts"]:
    r = next(r for r in data["poll_results"] if r["poll_id"] == a["poll_id"])
    assert (r["answered"] or 0) >= m.MIN_ANSWERS, f"alert {a['poll_id']}: fewer than {m.MIN_ANSWERS} answered"
    assert ("low_correct" in a["reasons"]) == (a["percent_correct"] < 60), f"alert {a['poll_id']}: low_correct"
    assert ("confused" in a["reasons"]) == (a["percent_confused"] >= 20), f"alert {a['poll_id']}: confused"
for t in data["topic_summaries"]:
    assert t["poll_id"] in polls and questions[polls[t["poll_id"]]["question_id"]]["fact_id"] == t["fact_id"], "summary: wrong fact"
for d in data["poll_decisions"]:
    assert (d["action"] == "edit") == (d["edited_text"] is not None), "decision: edited_text only for edit"
    assert (d["action"] == "stop") == (d["poll_id"] is not None), "decision: poll_id only for stop"
for a in data["poll_answers"]:
    assert a["game_id"] in polls and polls[a["game_id"]]["question_id"] == a["item_id"], "poll answer: wrong poll"

sp = data["student_poll"]
assert sp["poll_id"] in polls, "student_poll: unknown poll"
assert not {"key", "feedback", "check"} & (set(sp) | set(sp["item"])), "student_poll: carries the answer"

print("All samples are valid.")
