"""Slides whose meaning may not survive text extraction: code, maths and diagrams.

Code only, no model. It never drops anything; it tells the lecturer where to look.
"""

import re

from models import Slide

_CODE = re.compile(r"::|=>|^\s*(def|class|import|return|data|let|for|while|if)\b.*[:(={]|[;{}]\s*$|\w\s*<-\s*\w|\w\([^)]*\)\s*="
                   r"|^\s*[a-z]\w*(\s+(\w+|\[\]|\([^)]*\)))+\s*=\s")  # a Haskell clause
_MATHS = set("∑∏∫√∀∃∈∉⊂⊆∪∩∅≤≥≠≈∞∂λμσθΣΠΔ→↔⇒⇔¬∧∨⊢⊨ε")
MAX_LISTED = 8  # a longer list of slide numbers stops being useful


def why_hard(text: str) -> str | None:
    lines = [line for line in text.split("\n") if line.strip()]
    if sum(1 for line in lines if _CODE.search(line)) >= 3:
        return "code"
    if sum(1 for ch in text if ch in _MATHS) >= 6:
        return "maths"
    # many tiny lines and hardly a sentence: labels pulled off a diagram or table
    if len(lines) >= 10 and sum(1 for line in lines if len(line.split()) <= 2) >= 0.7 * len(lines):
        return "diagram"
    return None


def check_by_eye(slides: list[Slide]) -> str | None:
    """One line for the preparation log, or None when every slide reads as ordinary text."""
    found: dict[str, list[int]] = {}
    for s in slides:
        if kind := why_hard(s.text):
            found.setdefault(kind, []).append(s.number)
    numbers = {s.number for s in slides}
    if numbers and (blank := [n for n in range(1, max(numbers) + 1) if n not in numbers]):
        found["no text"] = blank
    if not found:
        return None
    parts = [
        f"{kind} on slide{'s' if len(ns) > 1 else ''} {', '.join(map(str, ns[:MAX_LISTED]))}"
        + (f" and {len(ns) - MAX_LISTED} more" if len(ns) > MAX_LISTED else "")
        for kind, ns in found.items()
    ]
    return "Check by eye: " + "; ".join(parts) + ". Text may not capture these well."
