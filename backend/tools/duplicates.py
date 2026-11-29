r"""Read-only report of facts that look like the same point twice. Changes nothing.

    .venv\Scripts\python backend/tools/duplicates.py [LECTURE_ID]
"""

import re
import sys
from itertools import combinations
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app import db  # noqa: E402

db._ready = True  # skip server start-up steps: they would fail a lecture that is still processing

SAME = 0.7  # share of words in common above which two facts are worth a look
_SMALL = {"a", "an", "the", "is", "are", "of", "to", "in", "on", "and", "or", "that", "it", "its", "be", "by", "for"}


def words(fact) -> set[str]:
    d = fact.data.model_dump()
    text = " ".join(str(d.get(k, "")) for k in ("term", "meaning", "statement", "title", "steps"))
    return set(re.findall(r"[a-z0-9]+", text.lower())) - _SMALL


def similar(facts) -> list[tuple[float, object, object]]:
    """Pairs of the same type sharing most of their words, closest first. A true and a false claim
    that differ in one detail also show up, which is worth a look too."""
    out = []
    for a, b in combinations(facts, 2):
        x, y = words(a), words(b)
        if a.type == b.type and x and y and (score := len(x & y) / len(x | y)) >= SAME:
            out.append((score, a, b))
    return sorted(out, key=lambda p: -p[0])


def main() -> None:
    lectures = [db.get_lecture(sys.argv[1])] if len(sys.argv) > 1 else db.list_lectures()
    for lecture in filter(None, lectures):
        facts = [f for f in db.get_facts(lecture.id) if f.approval != "rejected"]
        pairs = similar(facts)
        print(f"{lecture.id}  {lecture.title}: {len(facts)} facts, {len(pairs)} similar pairs")
        for score, a, b in pairs[:10]:
            for f in (a, b):
                print(f"    {score:.0%}  {f.id}  slide {f.source.ref}  {' '.join(sorted(words(f)))[:90]}")
            print()


if __name__ == "__main__":
    main()
