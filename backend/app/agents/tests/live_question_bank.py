# Run from the repo root: .venv/bin/python backend/app/agents/tests/live_question_bank.py "<pdf>"  (needs a model key in .env)
# Real lecture -> parser -> extractor -> reviewer -> question bank with the real AI clarity review.
import asyncio, collections, sys, time
sys.path.insert(0, "backend")
from dotenv import load_dotenv
load_dotenv(".env")
from app.agents.parser import parse_slides
from app.agents.extractor import extract_facts
from app.agents.reviewer import review_facts
from app.agents.question_prep import prepare_questions

async def main(path):
    slides = parse_slides(open(path, "rb").read())
    facts = await extract_facts("lec", slides)
    reviewed = await review_facts(facts, slides, [])
    t = time.time()
    qs = await prepare_questions("lec", reviewed)
    print(f"{len(slides)} slides -> {len(facts)} facts {dict(collections.Counter(f.review.verdict for f in reviewed))} "
          f"-> {len(qs)} questions in {time.time() - t:.1f}s: {dict(collections.Counter(q.check.verdict for q in qs))}, "
          f"AI reviewed: {sum(q.check.ai_reviewed for q in qs)}")
    for q in [q for q in qs if q.check.verdict == "borderline"][:4] + [q for q in qs if q.check.verdict == "pass"][:3]:
        print(f"\n[{q.check.verdict}] slide {q.slide}: {q.item.prompt}")
        for o in q.item.options:
            print(f"   {'*' if o.id == q.key.response else ' '} {o.text}")
        print(f"   explanation: {q.feedback.explanation[:110]}")
        for r in q.check.reasons:
            print(f"   reason: {r[:140]}")

asyncio.run(main(sys.argv[1]))
