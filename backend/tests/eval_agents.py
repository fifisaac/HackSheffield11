r"""Testing tool, not part of the app (B5). Runs Person A's real agents on known course decks and scores
the result the way our pipeline would, so agent and prompt changes are judged by numbers.

Run from the repo root:
  .venv\Scripts\python backend/tests/eval_agents.py                      current prompt, default decks
  .venv\Scripts\python backend/tests/eval_agents.py --prompt FILE        current prompt vs a trial prompt
  .venv\Scripts\python backend/tests/eval_agents.py --review             also run the reviewer (pass/flag/reject)
  .venv\Scripts\python backend/tests/eval_agents.py --decks 3,8          choose decks by lecture number
  .venv\Scripts\python backend/tests/eval_agents.py --repeat 3          3 runs per deck, averaged
  .venv\Scripts\python backend/tests/eval_agents.py --fake               sample agents: no model calls, free
  .venv\Scripts\python backend/tests/eval_agents.py --decks 3 --review --repeat 3 --targets
                                          one short table: each run against the game quality targets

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
        # games as the app would build them if the lecturer approved everything not rejected
        games = await build_games(lecture_id, [f for f in facts if not (f.review and f.review.verdict == "reject")])
        result = score(slides, facts, bad_quotes, reviewed if review else None, games, time.monotonic() - started)
        return result | {"targets": measure_targets(slides, facts, games),
                         "all_facts": [f.model_dump() for f in facts], "all_games": [g.model_dump() for g in games]}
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


# ---------- Game quality targets ----------
# Deliberately its own code, not the extractor's, so the extractor is not marking its own work.

FILLER = {"a", "an", "and", "the", "of", "in", "on", "to", "for", "vs", "versus", "is", "are", "it", "their", "with"}


def words(text: str) -> list[str]:
    """Lower case, no punctuation, plurals made singular."""
    out = []
    for w in re.findall(r"[a-z0-9]+", text.casefold()):
        if len(w) > 3 and w.endswith("ies"):
            w = w[:-3] + "y"
        elif len(w) > 2 and w.endswith("s") and not w.endswith(("ss", "us", "is")):
            w = w[:-1]
        out.append(w)
    return out


def overlap(a: set, b: set) -> float:
    return len(a & b) / len(a | b) if a | b else 0.0


def same_fact(a: m.Fact, b: m.Fact) -> bool:
    if a.type != b.type:
        return False
    x, y = a.data, b.data
    if a.type == "definition":
        return words(x.term) == words(y.term)
    if a.type == "claim":  # same truth, and at most one word added or left out
        p, q = sorted((words(x.statement), words(y.statement)), key=len)
        extra = Counter(q) - Counter(p)
        return x.is_true == y.is_true and not Counter(p) - Counter(q) and sum(extra.values()) <= 1 and "not" not in extra
    if a.type == "process":
        return overlap({" ".join(words(t)) for t in x.steps}, {" ".join(words(t)) for t in y.steps}) >= 0.8
    return overlap({" ".join(words(t)) for c in x.categories for t in c.members},
                   {" ".join(words(t)) for c in y.categories for t in c.members}) >= 0.8


def gives_away(clue: str, answer: str, term: str) -> bool:
    """The clue holds the answer, or a 4+ letter word of the term, in any form."""
    stems = [w for w in words(term) if len(w) >= 4] + words(answer)
    return any(c.startswith(s) for s in stems for c in words(clue))


def length(text: str) -> int:
    return sum(any(ch.isalnum() for ch in w) for w in text.split())


def asked_text(f: m.Fact) -> str:
    """What a student is asked or shown for this fact."""
    d = f.data
    if f.type == "definition":
        return f"{d.term}: {d.meaning}"
    if f.type == "claim":
        return d.statement
    if f.type == "process":
        return " / ".join(d.steps)
    return " / ".join(t for c in d.categories for t in c.members)


def about_example(slides, text: str) -> bool:
    """Whether a question is about the lecture's example material rather than its ideas: it names a
    function or variable from a code listing, a line of a trace, or an analogy's sticky notes."""
    code = "\n".join(s.text for s in slides)
    functions = set(re.findall(r"\b(?:def|void|int\*?|static|Point)\s+\*?([A-Za-z_]\w*)\s*\(", code))
    variables = set(re.findall(r"\b(?:int|float|char)\*?\s+\*?([b-z])\b", code))
    variables |= set(re.findall(r"(?m)^\s*([b-z])\s*=", code))
    patterns = [r"sticky", r"\bline \d", r"\be\d\b"]
    for name in functions:  # a plain word such as "inner" only counts when written as a call
        compound = re.search(r"_|[a-z][A-Z]", name)
        patterns.append(rf"\b{name}\b" if compound else rf"\b{name}\(\)")
    patterns += [rf"(?<![\w.'’-]){v}(?![\w'’-]|\.\w)" for v in variables]
    return any(re.search(p, text) for p in patterns)


def measure_targets(slides, facts, games) -> dict:
    by_id = {f.id: f for f in facts}
    text = {str(s.number): set(words(s.text)) for s in slides}

    def of(kind):
        return [g for g in games if g.type == kind]

    placed, leaks = [], []
    for g in of("crossword"):
        for i in g.items:
            answer = g.key[i.id]
            term = by_id[answer.fact_id].data.term
            placed.append(answer.response)
            if gives_away(re.sub(r"\([\d, ]+\)$", "", i.prompt), answer.response, term):
                leaks.append(f"{term}: {i.prompt}")
    odd = [i for g in of("odd_one_out") for i in g.items]
    long_options = sorted({o.text for i in odd for o in i.options if length(o.text) > 4})
    long_steps = [i.prompt for g in of("sequence") for i in g.items if length(i.prompt) > 12]
    tf = [g.key[i.id].response for g in of("true_false") for i in g.items]
    dups = [(a, b) for n, a in enumerate(facts) for b in facts[n + 1:] if same_fact(a, b)]
    wrong = [f"slide {f.source.ref}: {f.data.title}" for f in facts
             if f.type in ("process", "category") and f.source.kind == "slide"
             and not set(words(f.data.title)) - FILLER <= text.get(f.source.ref, set())]
    examples = [f"slide {f.source.ref}: {asked_text(f)}" for f in facts if about_example(slides, asked_text(f))]
    short_groups = sum(
        len({t for t in c.members if length(t) <= 4}) >= 3
        for f in facts if f.type == "category" for c in f.data.categories)
    return {
        "numbers": {
            "cw_words": len(set(placed)), "cw_leaks": len(leaks), "odd_questions": len(odd),
            "odd_long": len(long_options), "short_groups": short_groups,
            "seq_games": len(of("sequence")), "long_steps": len(long_steps),
            "tf_questions": len(tf), "tf_false": tf.count("false"),
            "duplicates": len(dups), "wrong_titles": len(wrong), "example_facts": len(examples),
        },
        "detail": {
            "example_facts": examples, "cw_leaks": leaks, "odd_long": long_options, "long_steps": long_steps, "wrong_titles": wrong,
            "duplicates": [f"{a.type}: slide {a.source.ref} = slide {b.source.ref}: {a.data.model_dump()} | {b.data.model_dump()}"
                           for a, b in dups],
        },
    }


# (key, label, target as printed, test, every run must pass). A test of None is for information only.
TARGETS = [
    ("cw_words", "crossword words", "8+", lambda v: v >= 8, False),
    ("cw_leaks", "clues showing answer", "0", lambda v: v == 0, True),
    ("odd_questions", "odd one out questions", "5+", lambda v: v >= 5, False),
    ("odd_long", "odd options > 4 words", "0", lambda v: v == 0, True),
    ("short_groups", "groups of 3+ short members", "-", None, False),
    ("seq_games", "put in order games", "1+", lambda v: v >= 1, False),
    ("long_steps", "steps > 12 words", "0", lambda v: v == 0, True),
    ("tf_questions", "true/false questions", "8-10", lambda v: 8 <= v <= 10, True),
    ("tf_false", "  of which false", "3+", lambda v: v >= 3, False),
    ("duplicates", "duplicate facts", "0", lambda v: v == 0, True),
    ("wrong_titles", "wrong titles", "0", lambda v: v == 0, True),
    ("example_facts", "facts about example code", "0", lambda v: v == 0, True),
]


def targets_table(results: dict, label: str = "current") -> None:
    for deck, runs in results.items():
        each = runs[label].get("each", [])
        for r in each:
            if "error" in r:
                print(f"failed run: {r['error']}")
        ok = [r["targets"]["numbers"] for r in each if "error" not in r]
        if not ok:
            continue
        print(f"\nLecture {deck} ({label}): {len(ok)} of {len(each)} runs. "
              "Counts to reach are judged on the mean; limits (0, 8-10) on every run.")
        print(f"{'measure':28}{'target':>7}" + "".join(f"{f'run{i}':>6}" for i in range(1, len(ok) + 1)) + f"{'mean':>7}")
        for key, name, shown, test, every in TARGETS:
            values = [r[key] for r in ok]
            mean = sum(values) / len(values)
            verdict = "" if test is None else "ok" if (all(map(test, values)) if every else test(mean)) else "MISS"
            print(f"{name:28}{shown:>7}" + "".join(f"{v:>6}" for v in values) + f"{number(round(mean, 1)):>7}  {verdict}")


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
    ap.add_argument("--targets", action="store_true", help="print only the game quality targets table")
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
    if args.targets:
        for label in labels:
            targets_table(results, label)
    else:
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
