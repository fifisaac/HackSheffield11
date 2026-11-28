r"""Testing tool, not part of the app. Calls every API endpoint on a fresh copy of the sample data
and checks the responses against backend/models.py.

Run from the repo root: .venv\Scripts\python backend/tests/check_api.py
Uses a throwaway database, so backend/data/app.db is not touched.
"""

import json, os, sys, tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
db_file = Path(tempfile.mkdtemp()) / "check_api.db"
os.environ["DB_PATH"] = str(db_file)
sys.path.insert(0, str(REPO / "backend"))

from fastapi.testclient import TestClient
from pydantic import TypeAdapter
import models as m
from app.main import app

c = TestClient(app)
ok = lambda r, code=200: (r.status_code == code) or sys.exit(f"{r.request.method} {r.request.url}: {r.status_code} {r.text}")
def check(path, shape, method="get", code=200, **kw):
    r = getattr(c, method)(path, **kw); ok(r, code)
    if shape is not None:
        TypeAdapter(shape).validate_python(r.json())
    return r

L = "/api/lectures/lec_demo"
lec = check(L, m.Lecture).json(); print("lecture:", lec)
print("slides:", len(check(L + "/slides", list[m.Slide]).json()))
print("transcript:", len(check(L + "/transcript", list[m.TranscriptSegment]).json()))
facts = check(L + "/facts", list[m.Fact]).json(); print("facts:", len(facts))
games = check(L + "/games", list[m.Game]).json(); print("games:", [(g["game_id"], g["released"]) for g in games])
print("build:", len(check(L + "/build", list[m.Game], "post").json()))
print("audio:", len(check(L + "/audio", list[m.TranscriptSegment], "post", files={"file": ("a.mp3", b"xx")}).json()))

r = c.get(L + "/events"); ok(r)
evs = [json.loads(l[6:]) for l in r.text.splitlines() if l.startswith("data: ")]
TypeAdapter(list[m.Event]).validate_python(evs); print("events:", len(evs), r.headers["content-type"])

# Fact patch: approve, edit, bad data
f = facts[0]
p = check(f"/api/facts/{f['id']}", m.Fact, "patch", json={"approval": "rejected"}).json()
assert p["approval"] == "rejected" and not p["edited"]
p = check(f"/api/facts/{f['id']}", m.Fact, "patch", json={"approval": "approved", "data": {**f["data"], "meaning": "Edited"}}).json()
assert p["edited"] and p["data"]["meaning"] == "Edited"
check(f"/api/facts/{f['id']}", None, "patch", 422, json={"data": {"nope": 1}})
check(f"/api/facts/{f['id']}", None, "patch", 422, json={"approval": "maybe"})
check("/api/facts/missing", None, "patch", 404, json={"approval": "approved"})
assert check(L + "/facts", list[m.Fact]).json()[0]["data"]["meaning"] == "Edited"
print("fact patch ok")

# Student view: no key anywhere, released only
g0 = games[0]["game_id"]
check(f"/api/games/{g0}", m.Game, "patch", json={"released": False})
sl = check("/api/student/lectures", list[m.Lecture]).json(); print("student lectures:", [l["id"] for l in sl])
sg = check(L.replace("/lectures", "/student/lectures") + "/games", list[m.StudentGame])
assert "key" not in sg.text and "lecture_id" not in sg.text and "explanation" not in sg.text
ids = [g["game_id"] for g in sg.json()]; assert g0 not in ids; print("student games:", ids)
check(f"/api/student/games/{g0}/open", None, "post", 404)
check(f"/api/student/games/{g0}/progress", None, "get", 404)
check("/api/answers", None, "post", 404, json={"game_id": g0, "item_id": "x1", "response": "port"})
check(f"/api/games/{g0}", m.Game, "patch", json={"released": True})
assert g0 in [g["game_id"] for g in check("/api/student/lectures/lec_demo/games", list[m.StudentGame]).json()]
check(f"/api/student/games/{g0}/open", None, "post", 204)
check(f"/api/student/games/{g0}/open", None, "post", 204)
print("progress:", check(f"/api/student/games/{g0}/progress", list[m.ItemProgress]).json())
item = games[0]["items"][0]["id"]
print("answer:", check("/api/answers", m.AnswerOut, "post", json={"game_id": g0, "item_id": item, "response": "port"}).json())
check("/api/answers", None, "post", 404, json={"game_id": g0, "item_id": "nope", "response": "x"})
check("/api/answers", None, "post", 422, json={"game_id": g0, "item_id": item, "response": "x", "user_id": "u_lec"})

print("dashboard:", check(L + "/dashboard", m.Dashboard).json())

# Upload
check("/api/lectures", None, "post", 400, files={"file": ("x.pdf", b"not a pdf")}, data={"title": "T"})
new = check("/api/lectures", m.Lecture, "post", files={"file": ("x.pdf", b"%PDF-1.4 fake")}, data={"title": "New one"}).json()
assert new["stage"] == "uploaded"; print("uploaded:", new)
assert check(f"/api/lectures/{new['id']}", m.Lecture).json() == new
check("/api/lectures/missing", None, "get", 404)
assert new["id"] not in [l["id"] for l in check("/api/student/lectures", list[m.Lecture]).json()]
print("\nAll API checks passed.")
