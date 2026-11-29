# Run from the repo root: .venv/bin/python backend/app/agents/tests/test_slide_notes.py
import sys
sys.path.insert(0, "backend")
from app.agents.slide_notes import check_by_eye, why_hard
from models import Slide

prose = "Binding time\nThe time at which a name is bound to an object.\nEarly binding is usually faster."
code = "Folding\nsum :: [Int] -> Int\nsum [] = 0\nsum (x:xs) = x + sum xs\nlength :: [a] -> Int"
maths = "Bayes\n∀x ∈ S: x ≤ ∑ μ → σ"
diagram = "States\n" + "\n".join(["q0", "q1", "q2", "a", "b", "a", "start", "q3", "b", "accept"])

assert why_hard(prose) is None
assert why_hard(code) == "code"
assert why_hard(maths) == "maths"
assert why_hard(diagram) == "diagram"
print("OK  code, maths and diagram slides are told apart from prose")

assert check_by_eye([Slide(number=1, text=prose)]) is None
note = check_by_eye([Slide(number=1, text=prose), Slide(number=3, text=code)])
assert note.startswith("Check by eye: code on slide 3; no text on slide 2"), note
many = check_by_eye([Slide(number=n, text=code) for n in range(1, 12)])
assert "and 3 more" in many, many
print("OK  one line for the log, blank pages included, long lists shortened")
print("ALL PASSED")
