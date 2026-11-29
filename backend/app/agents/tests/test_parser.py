# Run from the repo root: .venv/bin/python backend/app/agents/tests/test_parser.py
"""Build a text PDF from contracts/samples/slides.json (plus a blank page), parse it, compare."""
import json, sys
sys.path.insert(0, "backend")
from app.agents.parser import parse_slides

def esc(s): return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

def make_pdf(pages):
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", None, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    kids = []
    for lines in pages:
        ops = "BT /F1 14 Tf 16 TL 50 750 Td " + " ".join(f"({esc(l)}) Tj T*" for l in lines) + " ET"
        objs.append(f"<< /Length {len(ops)} >>\nstream\n{ops}\nendstream")
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {len(objs)} 0 R >>")
        kids.append(f"{len(objs)} 0 R")
    objs[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(kids)} >>"
    out, offs = b"%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offs.append(len(out)); out += f"{i} 0 obj\n{o}\nendobj\n".encode("latin-1")
    x = len(out)
    out += f"xref\n0 {len(objs)+1}\n0000000000 65535 f \n".encode() + "".join(f"{o:010d} 00000 n \n" for o in offs).encode()
    out += f"trailer\n<< /Size {len(objs)+1} /Root 1 0 R >>\nstartxref\n{x}\n%%EOF\n".encode()
    return out

sample = json.load(open("contracts/samples/slides.json"))
pages = [s["text"].split("\n") for s in sample]
pages.insert(2, [])  # blank page 3: should be skipped, later slides keep their page numbers
got = [s.model_dump() for s in parse_slides(make_pdf(pages))]
expected = [{"number": n, "text": s["text"]} for n, s in zip([1, 2, 4, 5], sample)]
for g, e in zip(got, expected):
    print("OK " if g == e else "DIFF", g["number"], repr(g["text"][:60]) if g == e else (g, e))
assert got == expected, "mismatch"
try:
    parse_slides(b"not a pdf"); print("FAIL: no error")
except ValueError as e:
    print("OK  bad input ->", e)

# A footer on every slide (ending in the page number) is removed; slide content is kept
footed = [p + [f"Autumn 2026 Attendance Code: TB-FL-DD {i}"] for i, p in enumerate(pages, start=1) if p]
got = parse_slides(make_pdf(footed))
assert [s.text for s in got] == [s["text"] for s in sample], [s.text for s in got]
assert parse_slides(make_pdf(footed[:3]))[0].text.endswith("TB-FL-DD 1"), "under 4 pages: left alone"
print("OK  repeated footer removed; short decks left alone")
from app.agents.parser import _keep_layout
assert _keep_layout("    f x =\n\n        x + 1\n    g = f") == "f x =\n    x + 1\ng = f"
print("OK  code slides keep their indentation")
print("ALL PASSED")
