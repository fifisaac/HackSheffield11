r"""Testing tool, not part of the app (B5). Runs Person A's real agents on known course decks and scores
the result the way our pipeline would, so agent and prompt changes are judged by numbers.

Run from the repo root:
  .venv\Scripts\python backend/tests/eval_agents.py                      current prompt, default decks
  .venv\Scripts\python backend/tests/eval_agents.py --prompt FILE        current prompt vs a trial prompt
  .venv\Scripts\python backend/tests/eval_agents.py --review             also run the reviewer (pass/flag/reject)
  .venv\Scripts\python backend/tests/eval_agents.py --decks 3,8          choose decks by lecture number
  .venv\Scripts\python backend/tests/eval_agents.py --repeat 3          3 runs per deck, averaged
  .venv\Scripts\python backend/tests/eval_agents.py --fake               sample agents: no model calls, free

Per deck: parse -> extract -> (review) -> our quote check -> our router and builders, offline (no app database).
A trial prompt only replaces the extractor's prompt inside this run; agents/extractor.py is never edited.
Cost: about 3-4 model calls per deck per prompt, about the same again with --review.
Results are saved to backend/tests/eval_results/ (git-ignored: they hold slide text and model output).
"""

import argparse
import asyncio
import json
import os
import re
import sys
import tempfile
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SLIDES_DIR = ROOT / "lecture slides"
RESULTS_DIR = Path(__file__).resolve().parent / "eval_results"
DEFAULT_DECKS = [3, 7, 8, 9, 10]

sys.path.insert(0, str(ROOT / "backend"))
os.environ.setdefault("DB_PATH", str(Path(tempfile.mkdtemp()) / "eval.db"))  # never the real app.db
from dotenv import load_dotenv  # noqa: E402

load_dotenv(ROOT / ".env")

import models as m  # noqa: E402
from app import pipeline, sample_agents  # noqa: E402
from app.games import build_games, crossword  # noqa: E402


def find_deck(number: int) -> Path | None:
    hits = sorted(SLIDES_DIR.glob(f"Lecture {number} - *"))
    return hits[0] if hits else None


def agents_for(fake: bool):
    if fake:
        sample_agents.DELAY = 0
        return sample_agents
    from app import agents
    return agents


async def run_once(pdf: bytes, deck: str, agents, prompt: str | None, review: bool) -> dict:
    """One deck through the agents with one prompt, scored. Never raises: errors are recorded."""
    lecture_id = f"eval_{re.sub(r'[^a-z0-9]+', '_', deck.lower())[:30]}"
    started = time.monotonic()
    try:
        slides = await asyncio.to_thread(agents.parse_slides, pdf)
        if prompt is not None:
            from app.agents import extractor
            original, extractor.SYSTEM = extractor.SYSTEM, prompt
        try:
            raw = await agents.extract_facts(lecture_id, slides)
        finally:
            if prompt is not None:
                extractor.SYSTEM = original
        facts = pipeline.clean_facts(lecture_id, raw)
        if review:
            facts = pipeline.clean_facts(lecture_id, await agents.review_facts(facts, slides, []),
                                         keep={f.id for f in facts})
        reviewed = Counter(f.review.verdict for f in facts if f.review)
        before = {f.id: f.review.verdict if f.review else None for f in facts}
        facts = pipeline.check_grounding(lecture_id, "reviewing", facts, slides, [])
        bad_quotes = sum(1 for f in facts if f.review and f.review.verdict == "reject" and before[f.id] != "reject")
        return score(slides, facts, bad_quotes, reviewed if review else None,
                     await build_games(lecture_id, facts), time.monotonic() - started)
    except Exception as e:  # noqa: BLE001 - one bad deck must not stop the others
        return {"error": f"{type(e).__name__}: {str(e)[:300]}"}


def score(slides, facts, bad_quotes, reviewed, games, seconds) -> dict:
    types = Counter(f.type for f in facts)
    defs = [f for f in facts if f.type == "definition"]
    terms = [" ".join(f.data.term.split()).casefold() for f in defs]
    cw_game = next((g for g in games if g.type == "crossword"), None)
    return {
        "slides": len(slides),
        "facts": len(facts),
        "by_type": dict(types),
        "definitions": len(defs),
        "fit_crossword": sum(1 for f in defs if crossword.term_parts(f.data.term)),
        "placed": len(cw_game.items) if cw_game else 0,
        "games": sorted(g.type for g in games),
        "claims": types.get("claim", 0),
        "bad_quotes": bad_quotes,
        "repeated_terms": len(terms) - len(set(terms)),
        "symbol_terms": sum(1 for f in defs if not re.search(r"[A-Za-z]", f.data.term)),
        "reviewer": dict(reviewed) if reviewed is not None else None,
        "seconds": round(seconds, 1),
        "definition_terms": [f.data.term for f in defs],
    }


# ---------- Repeats and report ----------

GAME_SHORT = {"crossword": "X", "odd_one_out": "O", "sequence": "S", "true_false": "T"}
NUMBERS = ["slides", "facts", "definitions", "fit_crossword", "placed", "claims", "bad_quotes",
           "repeated_terms", "symbol_terms"]
HIGHER_IS_BETTER = {"definitions": True, "fit_crossword": True, "placed": True, "facts": True,
                    "bad_quotes": False, "repeated_terms": False, "symbol_terms": False}


def aggregate(runs: list[dict]) -> dict:
    """Several runs of one deck and prompt: the mean and range of each measure, in how many runs a
    crossword was built, and the games built in at least half of the runs. Every run is kept too."""
    ok = [r for r in runs if "error" not in r]
    errors = [r["error"] for r in runs if "error" in r]
    if not ok:
        return {"error": errors[0], "runs": len(runs), "ok": 0, "errors": errors, "each": runs}
    games = Counter(g for r in ok for g in r["games"])
    reviewed = [r["reviewer"] for r in ok if r["reviewer"] is not None]
    return {
        "runs": len(runs), "ok": len(ok), "errors": errors,
        "mean": {k: sum(r[k] for r in ok) / len(ok) for k in NUMBERS},
        "min": {k: min(r[k] for r in ok) for k in NUMBERS},
        "max": {k: max(r[k] for r in ok) for k in NUMBERS},
        "crossword_built": sum("crossword" in r["games"] for r in ok),
        "games": sorted(g for g, n in games.items() if n * 2 >= len(ok)),
        "reviewer": ({v: sum(r.get(v, 0) for r in reviewed) / len(reviewed) for v in ("pass", "flag", "reject")}
                     if reviewed else None),
        "each": runs,
    }


def number(x: float) -> str:
    return str(int(x)) if float(x).is_integer() else f"{x:.1f}"


def cell(a: dict, key: str) -> str:
    if "error" in a:
        return "error"
    if key == "games":
        return "".join(GAME_SHORT[g] for g in a["games"]) or "-"
    if key == "built":
        return f"{a['crossword_built']}/{a['ok']}"
    if key == "reviewer":
        v = a["reviewer"]
        return "/".join(number(v[k]) for k in ("pass", "flag", "reject")) if v is not None else "-"
    low, high = a["min"][key], a["max"][key]
    return number(a["mean"][key]) + ("" if low == high else f" ({low}-{high})")


def report(results: dict, labels: list[str], repeat: int) -> None:
    cols = [("slides", "slides"), ("facts", "facts"), ("definitions", "defs"), ("fit_crossword", "fit"),
            ("placed", "placed"), ("built", "X built"), ("games", "games"), ("claims", "claims"),
            ("bad_quotes", "badQ"), ("repeated_terms", "repeat"), ("symbol_terms", "symbol"),
            ("reviewer", "pass/flag/rej")]
    print()
    print("games: X crossword, O odd one out, S put in order, T true or false (built in at least half the runs).")
    print("badQ: quotes not on their slide.  X built: runs where a crossword was built."
          + (f"  Numbers are means over {repeat} runs, (low-high) where runs differed." if repeat > 1 else ""))
    rows = [(deck[:22], [" → ".join(cell(runs[l], key) for l in labels) for key, _ in cols])
            for deck, runs in results.items()]
    widths = [max([len(h)] + [len(r[1][i]) for r in rows]) + 2 for i, (_, h) in enumerate(cols)]
    print(f"{'deck':22}" + "".join(f"{h:>{w}}" for (_, h), w in zip(cols, widths)))
    for (deck, cells), runs in zip(rows, results.values()):
        for l in labels:
            for e in runs[l].get("errors", []):
                print(f"{deck:22}  {l}: failed run: {e}")
        print(f"{deck:22}" + "".join(f"{c:>{w}}" for c, w in zip(cells, widths)))
    ok = {l: [runs[l] for runs in results.values() if "error" not in runs[l]] for l in labels}
    print()
    for key, better_up in HIGHER_IS_BETTER.items():
        totals = [round(sum(a["mean"][key] for a in ok[l]), 1) for l in labels]
        verdict = ""
        if len(labels) == 2 and totals[0] != totals[1]:
            verdict = "better" if (totals[1] > totals[0]) == better_up else "WORSE"
        print(f"  total {key:15} {' → '.join(map(number, totals)):>14}  {verdict}")
    for l in labels:
        built = sum(a["crossword_built"] for a in ok[l])
        print(f"  {l}: crossword built in {built} of {sum(a['ok'] for a in ok[l])} runs")


async def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--decks", default=",".join(map(str, DEFAULT_DECKS)), help="lecture numbers, e.g. 3,8")
    ap.add_argument("--prompt", help="a file with a trial extractor prompt, compared with the current one")
    ap.add_argument("--review", action="store_true", help="also run the reviewer agent")
    ap.add_argument("--repeat", type=int, default=1, help="runs per deck and prompt, averaged (model output varies)")
    ap.add_argument("--fake", action="store_true", help="sample agents: no model calls")
    ap.add_argument("--no-save", action="store_true", help="do not write a results file")
    args = ap.parse_args(argv)
    if args.repeat < 1:
        ap.error("--repeat must be at least 1")

    agents = agents_for(args.fake)
    trial = Path(args.prompt).read_text(encoding="utf-8") if args.prompt else None
    labels = ["current"] + (["trial"] if trial else [])
    results: dict[str, dict] = {}
    for n in [int(n) for n in args.decks.split(",") if n.strip()]:
        path = find_deck(n)
        if path is None or path.suffix.lower() != ".pdf":
            print(f"Lecture {n}: skipped ({'no such deck' if path is None else 'not a PDF: ' + path.name})")
            continue
        deck = path.stem.split(" - ", 1)[-1]
        pdf = path.read_bytes()
        runs: dict[str, list[dict]] = {label: [] for label in labels}
        for i in range(args.repeat):
            print(f"Lecture {n}: {deck}" + (f", run {i + 1} of {args.repeat}" if args.repeat > 1 else "") + " ...",
                  flush=True)
            for label in labels:  # alternate prompts, so a slow or busy spell affects both alike
                runs[label].append(await run_once(pdf, deck, agents, None if label == "current" else trial, args.review))
        results[f"{n} {deck}"] = {label: aggregate(runs[label]) for label in labels}
    report(results, labels, args.repeat)
    if not args.no_save and results:
        RESULTS_DIR.mkdir(exist_ok=True)
        out = RESULTS_DIR / f"{datetime.now(timezone.utc):%Y%m%d-%H%M%S}{'-fake' if args.fake else ''}.json"
        out.write_text(json.dumps({"args": vars(args), "results": results}, indent=2), encoding="utf-8")
        print(f"\nsaved {out.relative_to(ROOT)}")
    return results


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    asyncio.run(main())
