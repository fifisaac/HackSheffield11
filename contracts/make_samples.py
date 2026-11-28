"""Writes contracts/samples/*.json. Run: python contracts/make_samples.py"""

import json
from pathlib import Path

OUT = Path(__file__).parent / "samples"
LID = "lec_demo"

slides = [
    {"number": 1, "text": "Transport layer basics\nA port is a number that identifies an application on a host.\nA segment is the unit of data sent by TCP.\nLatency is the time taken for data to travel from sender to receiver.\nThroughput is the amount of data delivered per unit of time.\nAn acknowledgement is a message confirming that data has arrived."},
    {"number": 2, "text": "TCP three-way handshake\n1. Client sends SYN\n2. Server replies with SYN-ACK\n3. Client sends ACK\nThe handshake completes before application data is exchanged."},
    {"number": 3, "text": "Protocols by layer\nTransport: TCP, UDP\nApplication: HTTP, SMTP, DNS, FTP"},
    {"number": 4, "text": "TCP and UDP\nTCP delivers bytes to the application in order.\nUDP does not guarantee delivery.\nUDP sends data without a handshake."},
]

transcript = [
    {"id": "t1", "start": 0.0, "end": 6.5, "text": "So on this slide you can see the two transport protocols we care about."},
    {"id": "t2", "start": 6.5, "end": 14.0, "text": "Something that isn't written here: TCP slows down its sending rate when it detects packet loss."},
]


def fact(fid, ftype, ref, quote, data, kind="slide", approval="approved"):
    return {
        "id": fid, "lecture_id": LID, "type": ftype,
        "source": {"kind": kind, "ref": ref, "quote": quote},
        "data": data,
        "review": {"verdict": "pass", "reason": "Supported by the quoted source."},
        "approval": approval, "edited": False,
    }


def definition(fid, quote, term, meaning):
    return fact(fid, "definition", "1", quote, {"term": term, "meaning": meaning})


def claim(fid, ref, quote, statement, is_true, explanation, **kw):
    return fact(fid, "claim", ref, quote, {"statement": statement, "is_true": is_true, "explanation": explanation}, **kw)


facts = [
    definition("f1", "A port is a number that identifies an application on a host.", "Port", "A number that identifies an application on a host"),
    definition("f2", "A segment is the unit of data sent by TCP.", "Segment", "The unit of data sent by TCP"),
    definition("f3", "Latency is the time taken for data to travel from sender to receiver.", "Latency", "The time taken for data to travel from sender to receiver"),
    definition("f4", "Throughput is the amount of data delivered per unit of time.", "Throughput", "The amount of data delivered per unit of time"),
    definition("f5", "An acknowledgement is a message confirming that data has arrived.", "Acknowledgement", "A message confirming that data has arrived"),
    fact("f6", "process", "2", "1. Client sends SYN\n2. Server replies with SYN-ACK\n3. Client sends ACK",
         {"title": "TCP three-way handshake", "steps": ["Client sends SYN", "Server replies with SYN-ACK", "Client sends ACK"]}),
    fact("f7", "category", "3", "Transport: TCP, UDP\nApplication: HTTP, SMTP, DNS, FTP",
         {"title": "Protocols by layer", "categories": [
             {"name": "Transport", "members": ["TCP", "UDP"]},
             {"name": "Application", "members": ["HTTP", "SMTP", "DNS", "FTP"]}]}),
    claim("f8", "4", "UDP does not guarantee delivery.", "UDP guarantees that data arrives.", False, "UDP does not guarantee delivery."),
    claim("f9", "4", "TCP delivers bytes to the application in order.", "TCP delivers bytes to the application in order.", True, "Ordering is part of TCP."),
    claim("f10", "2", "The handshake completes before application data is exchanged.", "In this lecture's handshake, application data is exchanged before it completes.", False, "The handshake completes first."),
    claim("f11", "4", "UDP sends data without a handshake.", "UDP sends data without a handshake.", True, "UDP has no connection setup."),
    claim("f12", "t2", "TCP slows down its sending rate when it detects packet loss.", "TCP slows its sending rate when it detects packet loss.", True, "The lecturer said this aloud; it is not on the slides.", kind="speech"),
]
by_id = {f["id"]: f for f in facts}


def item(iid, prompt, options=(), grid=None):
    return {"id": iid, "prompt": prompt, "options": [{"id": i, "text": t} for i, t in options], "grid": grid}


def ans(response, fact_id, explanation=""):
    return {"response": response, "fact_id": fact_id, "explanation": explanation}


def game(gid, gtype, title, items, key):
    return {"game_id": gid, "type": gtype, "title": title, "items": items,
            "lecture_id": LID, "key": key, "released": True}


# crossword: definitions give the words and clues. Positions are hand placed here.
placed = [("f1", 1, 0, 4, "down"), ("f2", 2, 0, 10, "down"), ("f5", 3, 1, 0, "across"),
          ("f3", 4, 1, 6, "down"), ("f4", 5, 1, 14, "down")]
cw_items, cw_key = [], {}
for fid, number, row, col, direction in placed:
    data, iid = by_id[fid]["data"], f"x{number}"
    word = data["term"].upper()
    slot = {"number": number, "row": row, "col": col, "direction": direction, "length": len(word)}
    cw_items.append(item(iid, data["meaning"], grid=slot))
    cw_key[iid] = ans(word, fid)
crossword = game("g_cross", "crossword", "Transport words", cw_items, cw_key)

# odd one out: three from one category, one from another
odd_items = [
    item("o1", "Which one does not belong?", [("c47", "SMTP"), ("c82", "HTTP"), ("c19", "UDP"), ("c36", "DNS")]),
    item("o2", "Which one does not belong?", [("c58", "TCP"), ("c12", "FTP"), ("c95", "HTTP"), ("c31", "SMTP")]),
]
odd = game("g_odd", "odd_one_out", "Odd one out", odd_items,
           {"o1": ans("c19", "f7", "UDP is a transport protocol. The others are application protocols."),
            "o2": ans("c58", "f7", "TCP is a transport protocol. The others are application protocols.")})

# sequence: each step picks its position
steps = by_id["f6"]["data"]["steps"]
positions = [(f"p{n}", f"Step {n}") for n in (1, 2, 3)]
seq_ids = ["s64", "s28", "s11"]
seq_items = [item(i, t, positions) for i, t in zip(seq_ids, steps)]
sequence = game("g_seq", "sequence", "TCP three-way handshake", [seq_items[n] for n in (2, 0, 1)],
                {i: ans(f"p{n}", "f6") for n, i in enumerate(seq_ids, 1)})

# true / false
claims = [by_id[f"f{n}"] for n in range(8, 13)]
tf_ids = ["t52", "t14", "t93", "t37", "t68"]
true_false = [("true", "True"), ("false", "False")]
tf = game("g_tf", "true_false", "True or false",
          [item(i, c["data"]["statement"], true_false) for i, c in zip(tf_ids, claims)],
          {i: ans("true" if c["data"]["is_true"] else "false", c["id"], c["data"]["explanation"])
           for i, c in zip(tf_ids, claims)})

games = [crossword, odd, sequence, tf]
public = ("game_id", "type", "title", "items")


# ---------- Live check-ins ----------

def question(qid, fid, slide, kind, prompt, options, answer, explanation, source="slide"):
    return {"id": qid, "lecture_id": LID, "fact_id": fid, "slide": slide, "kind": kind,
            "item": item(qid, prompt, options), "key": ans(answer, fid, explanation),
            "source": source, "seconds": 20}


questions = [
    question("q1", "f1", 1, "multiple_choice", "What identifies an application on a host?",
             [("k31", "Throughput"), ("k74", "Port"), ("k12", "Segment"), ("k58", "Latency")],
             "k74", "A port is a number that identifies an application on a host."),
    question("q2", "f8", 4, "true_false", "UDP guarantees that data arrives.", true_false,
             "false", "UDP does not guarantee delivery."),
    question("q3", "f6", 2, "multiple_choice", "In the three-way handshake, what does the server reply with?",
             [("k66", "ACK"), ("k23", "SYN"), ("k90", "SYN-ACK"), ("k45", "FIN")],
             "k90", "Client sends SYN, the server replies with SYN-ACK, then the client sends ACK."),
    question("q4", "f7", 3, "multiple_choice", "Which of these is a transport protocol?",
             [("k17", "HTTP"), ("k82", "DNS"), ("k39", "UDP"), ("k54", "SMTP")],
             "k39", "TCP and UDP are transport protocols; the others are application protocols."),
    question("q5", "f12", 4, "true_false", "TCP slows its sending rate when it detects packet loss.", true_false,
             "true", "The lecturer said this aloud; it is not on the slides.", source="speech"),
]
by_q = {q["id"]: q for q in questions}

coverage = [
    {"lecture_id": LID, "segment_id": "t1", "slide": 4, "fact_ids": [], "on_topic": True},
    {"lecture_id": LID, "segment_id": "t2", "slide": 4, "fact_ids": ["f12"], "on_topic": True},
]

suggestions = [
    {"id": "sg1", "lecture_id": LID, "question_id": "q2", "topic": "TCP and UDP",
     "signals": ["slide_covered", "pause"], "alternatives": ["q5"], "at": "2026-11-28T12:20:05Z"},
]

polls = [
    {"id": "p1", "lecture_id": LID, "question_id": "q2", "trigger": "suggested",
     "sent_at": "2026-11-28T12:20:09Z", "closes_at": "2026-11-28T12:20:29Z"},
    {"id": "p2", "lecture_id": LID, "question_id": "q3", "trigger": "ask_now",
     "sent_at": "2026-11-28T12:22:40Z", "closes_at": "2026-11-28T12:23:00Z"},
]

decisions = [
    {"lecture_id": LID, "action": "send", "suggestion_id": "sg1", "question_id": "q2",
     "signals": ["slide_covered", "pause"], "seconds_since_last_poll": None, "at": "2026-11-28T12:20:09Z"},
    {"lecture_id": LID, "action": "ask_now", "suggestion_id": None, "question_id": "q3",
     "signals": [], "seconds_since_last_poll": 151.0, "at": "2026-11-28T12:22:40Z"},
]

samples = {
    "lecture": {"id": LID, "title": "Transport layer basics", "stage": "ready"},
    "slides": slides,
    "transcript": transcript,
    "facts": facts,
    "games": games,
    "student_games": [{k: g[k] for k in public} for g in games],
    "users": [{"id": "u_lec", "role": "lecturer", "display_name": "Demo Lecturer"},
              {"id": "u_s1", "role": "student", "display_name": "Demo Student 1"}],
    "answer_in": {"game_id": "g_cross", "item_id": "x1", "response": "port"},
    # one crossword item: wrong, wrong with a hint, wrong and revealed
    "answer_out": [
        {"correct": False, "tries_left": 2, "hint": None, "answer": None, "explanation": None, "source": None},
        {"correct": False, "tries_left": 1, "hint": "Starts with P. See slide 1.", "answer": None, "explanation": None, "source": None},
        {"correct": False, "tries_left": 0, "hint": None, "answer": "PORT", "explanation": "", "source": by_id["f1"]["source"]},
    ],
    "progress": [{"item_id": "x1", "last_response": "pipe",
                  "result": {"correct": False, "tries_left": 2, "hint": None, "answer": None, "explanation": None, "source": None}}],
    "attempts": [{"user_id": "u_s1", "game_id": "g_cross", "item_id": "x1", "fact_id": "f1",
                  "response": "port", "correct": True, "try_number": 1, "at": "2026-11-28T12:05:00Z"}],
    "dashboard": {"students_total": 60, "students_active": 42,
                  "games": [{"game_id": "g_cross", "opened": 40, "completed": 25},
                            {"game_id": "g_odd", "opened": 36, "completed": 33}],
                  "facts": [{"fact_id": "f1", "attempts": 40, "correct": 33},
                            {"fact_id": "f7", "attempts": 71, "correct": 39}]},
    "events": [
        {"lecture_id": LID, "stage": "extracting", "agent": "extractor", "message": "Found 12 candidate facts", "at": "2026-11-28T12:00:00Z"},
        {"lecture_id": LID, "stage": "awaiting_approval", "agent": "system", "message": "Waiting for lecturer approval", "at": "2026-11-28T12:00:20Z"},
    ],
    "questions": questions,
    "coverage": coverage,
    "suggestions": suggestions,
    "polls": polls,
    "student_poll": {"poll_id": "p1", "item": by_q["q2"]["item"], "closes_at": "2026-11-28T12:20:29Z"},
    "poll_answer_in": {"response": "false"},
    "poll_decisions": decisions,
    "poll_results": [{"poll_id": "p1", "answered": 38, "correct": 29},
                     {"poll_id": "p2", "answered": 35, "correct": 31}],
}

OUT.mkdir(exist_ok=True)
for old in OUT.glob("*.json"):
    old.unlink()
for name, value in samples.items():
    (OUT / f"{name}.json").write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")
print(f"Wrote {len(samples)} files to {OUT}")
