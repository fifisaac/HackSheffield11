# Run from the repo root: .venv/bin/python backend/app/agents/tests/live_run.py "lecture slides/<file>.pdf" facts_out.json  (needs OPENROUTER_API_KEY in .env)
"""Live run: real PDF -> parse_slides -> extract_facts (OpenRouter). Prints a summary."""
import asyncio, collections, json, logging, re, sys, time
sys.path.insert(0, "backend")
from dotenv import load_dotenv
load_dotenv(".env")
logging.basicConfig(level=logging.INFO, format="  log: %(message)s")
from pydantic import TypeAdapter
from models import Fact
from app.agents.parser import parse_slides
from app.agents.extractor import extract_facts, MODEL

pdf_path, out = sys.argv[1], sys.argv[2]
slides = parse_slides(open(pdf_path, "rb").read())
print(f"PARSER: {len(slides)} slides with text, numbers {slides[0].number}..{slides[-1].number}")
t = time.time()
facts = asyncio.run(extract_facts("lec_live", slides))
print(f"EXTRACTOR ({MODEL}): {len(facts)} facts in {time.time()-t:.1f}s")
TypeAdapter(list[Fact]).validate_python([f.model_dump() for f in facts])
print("  all valid Fact JSON")
print("  by type:", dict(collections.Counter(f.type for f in facts)))
claims = [f for f in facts if f.type == "claim"]
print(f"  claims: {sum(c.data.is_true for c in claims)} true, {sum(not c.data.is_true for c in claims)} false")
norm = lambda s: re.sub(r"\s+", " ", s).strip().lower()
text = {str(s.number): norm(s.text) for s in slides}
bad = [f for f in facts if norm(f.source.quote) not in text[f.source.ref]]
print(f"  quotes found on their slide (ignoring whitespace): {len(facts)-len(bad)}/{len(facts)}")
for f in bad[:5]: print(f"    NOT FOUND slide {f.source.ref}: {f.source.quote[:80]!r}")
json.dump([f.model_dump() for f in facts], open(out, "w"), indent=2)
print("\nEXAMPLES:")
shown = set()
for f in facts:
    if f.type in shown: continue
    shown.add(f.type)
    print(f"  [{f.type}] slide {f.source.ref}: {json.dumps(f.data.model_dump())[:200]}")
    print(f"      quote: {f.source.quote[:120]!r}")
