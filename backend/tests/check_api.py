r"""Testing tool, not part of the app. Calls every API endpoint on a fresh copy of the sample data
and checks the responses against backend/models.py, plus logins and role checks on every route.
Expects the default passwords in backend/app/demo_accounts.json, so DEMO_PASSWORD is ignored here.

Run from the repo root: .venv\Scripts\python backend/tests/check_api.py
Uses a throwaway database, so backend/data/app.db is not touched.
"""

import json, os, sys, tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
db_file = Path(tempfile.mkdtemp()) / "check_api.db"
os.environ["DB_PATH"] = str(db_file)
os.environ["DEMO_PASSWORD"] = ""  # main.py's load_dotenv does not override a variable that is already set
sys.path.insert(0, str(REPO / "backend"))

from fastapi.testclient import TestClient
from pydantic import TypeAdapter
import models as m
from app.main import app

from fastapi.routing import APIRoute

def client(username=None, password=None):
    c = TestClient(app)
    if username:
        r = c.post("/api/login", json={"username": username, "password": password})
        assert r.status_code == 200, f"login {username}: {r.status_code} {r.text}"
    return c

ok = lambda r, code=200: (r.status_code == code) or sys.exit(f"{r.request.method} {r.request.url}: {r.status_code} {r.text}")
def check(path, shape, method="get", code=200, c=None, **kw):
    r = getattr(c or lec, method)(path, **kw); ok(r, code)
    if shape is not None:
        TypeAdapter(shape).validate_python(r.json())
    return r

# ---------- Logins (B6) ----------
anon = client()
bad = anon.post("/api/login", json={"username": "lecturer", "password": "wrong"})
unknown = anon.post("/api/login", json={"username": "nobody", "password": "wrong"})
assert bad.status_code == unknown.status_code == 401 and bad.json() == unknown.json(), "wrong login must not reveal usernames"
assert "set-cookie" not in bad.headers

r = anon.post("/api/login", json={"username": "lecturer", "password": "lecturer-demo"}); ok(r)
cookie = r.headers["set-cookie"].lower()
assert "httponly" in cookie and "samesite=lax" in cookie and "path=/" in cookie, cookie
assert r.json() == {"id": "u_lec", "role": "lecturer", "display_name": "Dr Helen Carter"}, r.json()
assert "scrypt" not in r.text and "password" not in r.text
lec = anon
stu = client(" Student ", "student-demo")  # usernames ignore case and outer spaces
assert check("/api/me", m.User).json()["role"] == "lecturer"
assert check("/api/me", m.User, c=stu).json()["id"] == "u_s1"
print("login ok")

# Every route: 401 logged out, 403 for the other role.
ARGS = {"lecture_id": "lec_demo", "fact_id": "f1", "game_id": "g_cross"}
from app.routes import answers, auth, facts, games, lectures, student
OTHER_ROLE = {lectures: stu, facts: stu, games: stu, student: lec, answers: lec, auth: None}
swept = 0
for module, other in OTHER_ROLE.items():
    for route in module.router.routes:
        if not isinstance(route, APIRoute) or route.path == "/login":
            continue
        path = "/api" + route.path.format(**ARGS)
        for method in route.methods:
            ok(client().request(method, path), 401)
            if other is not None:
                ok(other.request(method, path), 403)
            swept += 1
assert swept == 19, swept
print(f"role checks ok on {swept} routes")

# Logout ends the session, even if the old cookie is replayed.
tmp = client("student2", "student-demo")
old = tmp.cookies.get("session")
ok(tmp.post("/api/logout"), 204)
ok(tmp.get("/api/me"), 401)
ok(client().get("/api/me", cookies={"session": old}), 401)
ok(client().get("/api/me", cookies={"session": "made-up"}), 401)
print("logout ok")

L = "/api/lectures/lec_demo"
print("lecture:", check(L, m.Lecture).json())
print("slides:", len(check(L + "/slides", list[m.Slide]).json()))
print("transcript:", len(check(L + "/transcript", list[m.TranscriptSegment]).json()))
facts = check(L + "/facts", list[m.Fact]).json(); print("facts:", len(facts))
games = check(L + "/games", list[m.Game]).json(); print("games:", [(g["game_id"], g["released"]) for g in games])
print("build:", len(check(L + "/build", list[m.Game], "post").json()))
print("audio:", len(check(L + "/audio", list[m.TranscriptSegment], "post", files={"file": ("a.mp3", b"xx")}).json()))

r = lec.get(L + "/events"); ok(r)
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
sl = check("/api/student/lectures", list[m.Lecture], c=stu).json(); print("student lectures:", [l["id"] for l in sl])
sg = check(L.replace("/lectures", "/student/lectures") + "/games", list[m.StudentGame], c=stu)
assert "key" not in sg.text and "lecture_id" not in sg.text and "explanation" not in sg.text
ids = [g["game_id"] for g in sg.json()]; assert g0 not in ids; print("student games:", ids)
check(f"/api/student/games/{g0}/open", None, "post", 404, c=stu)
check(f"/api/student/games/{g0}/progress", None, "get", 404, c=stu)
check("/api/answers", None, "post", 404, json={"game_id": g0, "item_id": "x1", "response": "port"}, c=stu)
check(f"/api/games/{g0}", m.Game, "patch", json={"released": True})
assert g0 in [g["game_id"] for g in check("/api/student/lectures/lec_demo/games", list[m.StudentGame], c=stu).json()]
check(f"/api/student/games/{g0}/open", None, "post", 204, c=stu)
check(f"/api/student/games/{g0}/open", None, "post", 204, c=stu)
print("progress:", check(f"/api/student/games/{g0}/progress", list[m.ItemProgress], c=stu).json())
item = games[0]["items"][0]["id"]
print("answer:", check("/api/answers", m.AnswerOut, "post", json={"game_id": g0, "item_id": item, "response": "port"}, c=stu).json())
check("/api/answers", None, "post", 404, json={"game_id": g0, "item_id": "nope", "response": "x"}, c=stu)
check("/api/answers", None, "post", 422, json={"game_id": g0, "item_id": item, "response": "x", "user_id": "u_lec"}, c=stu)

dash = check(L + "/dashboard", m.Dashboard).json(); print("dashboard:", dash)
assert dash["students_total"] == 5 and dash["students_active"] == 1, dash

# Upload
check("/api/lectures", None, "post", 400, files={"file": ("x.pdf", b"not a pdf")}, data={"title": "T"})
new = check("/api/lectures", m.Lecture, "post", files={"file": ("x.pdf", b"%PDF-1.4 fake")}, data={"title": "New one"}).json()
assert new["stage"] == "uploaded"; print("uploaded:", new)
assert check(f"/api/lectures/{new['id']}", m.Lecture).json() == new
check("/api/lectures/missing", None, "get", 404)
assert new["id"] not in [l["id"] for l in check("/api/student/lectures", list[m.Lecture], c=stu).json()]
print("\nAll API checks passed.")
