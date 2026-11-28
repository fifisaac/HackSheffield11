# Run from the repo root: .venv/bin/python backend/app/agents/tests/game_coverage.py [pdf ...]  (needs a model key in .env)
# For each lecture PDF (default: every file in "lecture slides/"): parse, extract, drop facts that
# fail the code grounding check, then ask Person B's router which games the facts can build.
# Treats every grounded fact as approved, so real lectures have less room once the lecturer rejects some.
import asyncio, collections, glob, os, sys, time
sys.path.insert(0, "backend")
from dotenv import load_dotenv
load_dotenv(".env")
from app.agents.parser import parse_slides
from app.agents.extractor import extract_facts
from app.agents.reviewer import _code_check
from app.games.router import ORDER, route

SHORT = {"odd_one_out": "odd", "sequence": "order", "true_false": "t/f", "crossword": "cross"}
pdfs = sys.argv[1:] or sorted(glob.glob("lecture slides/*.pdf"))
print(f"{'lecture':<44} {'slides':>6} {'facts':>5} {'def':>4} {'cat':>4} {'proc':>4} {'claim':>5}  games  missing")
totals = collections.Counter()
for path in pdfs:
    name = os.path.basename(path)[:43]
    slides = parse_slides(open(path, "rb").read())
    t = time.time()
    try:
        facts = asyncio.run(extract_facts("lec", slides))
    except RuntimeError as e:
        print(f"{name:<44} extractor failed: {str(e)[:80]}")
        continue
    grounded = [f.model_copy(update={"approval": "approved"}) for f in facts if _code_check(f, slides, []) is None]
    plan = route(grounded)
    kinds = collections.Counter(f.type for f in grounded)
    built = [g for g in ORDER if g in plan.build]
    totals["decks"] += 1
    totals["full"] += len(built) == 4
    missing = "; ".join(f"{SHORT[g]}: {why}" for g, why in plan.skipped.items())
    print(f"{name:<44} {len(slides):>6} {len(grounded):>5} {kinds['definition']:>4} {kinds['category']:>4} "
          f"{kinds['process']:>4} {kinds['claim']:>5}  {len(built)}/4    {missing[:120]}  ({time.time() - t:.0f}s, {len(facts) - len(grounded)} ungrounded)")
print(f"\n{totals['full']} of {totals['decks']} lectures can build all four games")
