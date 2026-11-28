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

print("All samples are valid.")
