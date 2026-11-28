"""Crossword word choice and layout (B7). Code, not the model, places the interlocking words.

Rules for a valid grid (checked by grid_problems):
- letters agree wherever two words cross;
- every horizontal or vertical run of 2 or more letters is exactly one placed word (no accidental words);
- every word is connected to the others;
- the grid starts at row 0, column 0 and fits in MAX_SIZE x MAX_SIZE;
- clues are numbered in reading order, and an across and a down word that start together share a number.
"""

import random
import re
import time
from dataclasses import dataclass

import models as m

MAX_SIZE = 15        # squares across and down; wider is too small to use in the student panel
POOL = 18           # terms tried at most; more slows the search without fitting more in 15 x 15
ANCHORS = 3         # of those, the longest terms kept in as the main concepts; the rest are the shortest
MAX_WORDS = POOL    # no cap of its own: the 15 x 15 grid decides how many fit
MIN_WORDS = 5        # CONTRACTS.md: 5+ definitions that can interlock
ATTEMPTS = 2000      # random orders tried within TIME_LIMIT; the best layout wins
TIME_LIMIT = 0.4     # seconds

rng = random.SystemRandom()
Cell = tuple[int, int]


@dataclass(frozen=True)
class Placed:
    word: str
    row: int
    col: int
    down: bool

    def cells(self) -> list[Cell]:
        return [(self.row + i * self.down, self.col + i * (not self.down)) for i in range(len(self.word))]


# ---------- Choosing words ----------

@dataclass(frozen=True)
class Entry:
    word: str   # capitals
    clue: str
    fact: m.DefinitionFact


MAX_PARTS = 3  # "mutual exclusion lock" is fine; longer phrases make poor crossword answers


def term_parts(term: str) -> list[str] | None:
    """The words of a term that fits a crossword, or None. Spaces and hyphens separate words, as in a
    newspaper crossword ("critical section" is entered CRITICALSECTION, clued "(8, 7)"). Letters only."""
    parts = [p for p in re.split(r"[\s\-]+", term.strip()) if p]
    if not 1 <= len(parts) <= MAX_PARTS or not all(p.isalpha() for p in parts):
        return None
    if not 2 <= sum(map(len, parts)) <= MAX_SIZE:
        return None
    return parts


BLANK = "___"
MIN_CLUE_WORDS = 3  # a clue that is mostly blanks once the answer is hidden teaches nothing


def hide_answer(clue: str, parts: list[str]) -> tuple[str, bool]:
    """The clue with the answer hidden: each word of the term (4+ letters, or the whole term if it is one
    word), and forms of it such as "overflows", become ___. Also returns whether anything was hidden."""
    hidden = clue
    for p in parts:
        if len(p) >= 4 or len(parts) == 1:
            hidden = re.sub(rf"\b{re.escape(p)}\w*", BLANK, hidden, flags=re.IGNORECASE)
    hidden = re.sub(rf"{re.escape(BLANK)}(\s+{re.escape(BLANK)})+", BLANK, hidden)  # "___ ___" -> "___"
    return hidden, hidden != clue


def choose_words(facts: list[m.DefinitionFact]) -> tuple[list[Entry], list[str]]:
    """Usable words, and why each other definition was left out. A term of several words is joined up,
    and its word lengths are added to the clue, e.g. "(8, 7)". A clue that contains its answer has the
    answer hidden as ___ rather than the word being left out."""
    entries, notes, seen = [], [], set()
    for f in facts:
        term, clue = " ".join(f.data.term.split()), " ".join(f.data.meaning.split())
        parts = re.split(r"[\s\-]+", term)
        word = "".join(parts).upper()
        if not all(p.isalpha() for p in parts if p):
            notes.append(f"“{term}” has characters other than letters")
        elif len(parts) > MAX_PARTS:
            notes.append(f"“{term}” has more than {MAX_PARTS} words")
        elif term_parts(term) is None:
            notes.append(f"“{term}” is longer than {MAX_SIZE} letters" if len(word) > MAX_SIZE else f"“{term}” is too short")
        elif word in seen:
            notes.append(f"“{term}” appears twice")
        elif (hid := hide_answer(clue, parts))[1] and len(re.findall(r"[A-Za-z]{2,}", hid[0].replace(BLANK, ""))) < MIN_CLUE_WORDS:
            notes.append(f"the clue for “{term}” is too short once the answer is hidden")
        else:
            clue = hid[0]
            seen.add(word)
            if len(parts) > 1:
                clue = f"{clue} ({', '.join(str(len(p)) for p in parts)})"
            entries.append(Entry(word, clue, f))
    return entries, notes


# ---------- Placing words ----------

class Grid:
    def __init__(self) -> None:
        self.letters: dict[Cell, str] = {}
        self.dirs: dict[Cell, set[bool]] = {}  # directions of the words through each square
        self.placed: list[Placed] = []
        self.crossings = 0

    def copy(self) -> "Grid":
        g = Grid()
        g.letters = dict(self.letters)
        g.dirs = {cell: set(d) for cell, d in self.dirs.items()}
        g.placed = list(self.placed)
        g.crossings = self.crossings
        return g

    def bounds(self, extra: list[Cell] = ()) -> tuple[int, int, int, int]:
        cells = list(self.letters) + list(extra)
        rows, cols = [r for r, _ in cells], [c for _, c in cells]
        return min(rows), max(rows), min(cols), max(cols)

    def fit(self, p: Placed) -> int | None:
        """How many words `p` would cross, or None if it cannot go there."""
        dr, dc = (1, 0) if p.down else (0, 1)
        cells = p.cells()
        before, after = (p.row - dr, p.col - dc), (cells[-1][0] + dr, cells[-1][1] + dc)
        if before in self.letters or after in self.letters:
            return None
        crossings = 0
        for cell, letter in zip(cells, p.word):
            here = self.letters.get(cell)
            if here is not None:
                if here != letter or p.down in self.dirs[cell]:
                    return None
                crossings += 1
            else:  # an empty square must not touch letters on either side
                for side in ((cell[0] + dc, cell[1] + dr), (cell[0] - dc, cell[1] - dr)):
                    if side in self.letters:
                        return None
        if self.placed and crossings == 0:
            return None
        top, bottom, left, right = self.bounds(cells)
        if bottom - top + 1 > MAX_SIZE or right - left + 1 > MAX_SIZE:
            return None
        return crossings

    def add(self, p: Placed, crossings: int) -> None:
        for cell, letter in zip(p.cells(), p.word):
            self.letters[cell] = letter
            self.dirs.setdefault(cell, set()).add(p.down)
        self.placed.append(p)
        self.crossings += crossings

    def options(self, word: str) -> list[Placed]:
        out = []
        for (r, c), letter in self.letters.items():
            for i, ch in enumerate(word):
                if ch != letter:
                    continue
                for down in (True, False):
                    if down not in self.dirs[(r, c)]:
                        out.append(Placed(word, r - i * down, c - i * (not down), down))
        return out

    def area(self) -> int:
        top, bottom, left, right = self.bounds()
        return (bottom - top + 1) * (right - left + 1)


def _attempt(words: list[str]) -> Grid:
    """Each step places whichever waiting word has the best spot overall: most crossings first, so a
    word that can cross two placed words goes in while it still can, then the squarest, smallest grid."""
    order = sorted(words, key=lambda w: len(w) + rng.random() * 4, reverse=True)
    grid = Grid()
    grid.add(Placed(order[0], 0, 0, rng.random() < 0.5), 0)
    waiting = order[1:]
    while waiting and len(grid.placed) < MAX_WORDS:
        best = None
        for word in waiting:
            for p in grid.options(word):
                crossings = grid.fit(p)
                if crossings is None:
                    continue
                top, bottom, left, right = grid.bounds(p.cells())
                h, w = bottom - top + 1, right - left + 1
                score = (crossings, -max(h, w), -h * w, rng.random())
                if best is None or score > best[0]:
                    best = (score, p, crossings)
        if best is None:
            break
        grid.add(best[1], best[2])
        waiting.remove(best[1].word)
    return grid


BEAM = 8  # partial grids kept at each step of the beam search


def _beam(words: list[str], first: str, down: bool) -> Grid:
    """Like _attempt, but keeps the BEAM best partial grids at each step instead of committing to one,
    so a placement that sets up a later double crossing can survive. Partial grids are ranked by
    crossings, then the squarest and smallest."""
    start = Grid()
    start.add(Placed(first, 0, 0, down), 0)
    beam = [start]
    best = start
    while beam:
        children: dict[frozenset, tuple] = {}
        for grid in beam:
            if len(grid.placed) == MAX_WORDS:
                continue
            used = {p.word for p in grid.placed}
            for word in words:
                if word in used:
                    continue
                for p in grid.options(word):
                    crossings = grid.fit(p)
                    if crossings is None:
                        continue
                    top, bottom, left, right = grid.bounds(p.cells())
                    h, w = bottom - top + 1, right - left + 1
                    key = frozenset(grid.placed) | {p}
                    score = (grid.crossings + crossings, -max(h, w), -h * w, rng.random())
                    if key not in children or score > children[key][0]:
                        children[key] = (score, grid, p, crossings)
        if not children:
            break
        beam = []
        for score, grid, p, crossings in sorted(children.values(), key=lambda c: c[0], reverse=True)[:BEAM]:
            child = grid.copy()
            child.add(p, crossings)
            beam.append(child)
        if _score(beam[0]) > _score(best):
            best = beam[0]
    return best


def _spine_attempt(words: list[str], spine: str) -> Grid:
    """The sample's shape: `spine` across, every other word down through it.
    A word that cannot cross the spine may go across through a down word instead."""
    grid = Grid()
    grid.add(Placed(spine, 0, 0, False), 0)
    others = sorted((w for w in words if w != spine), key=lambda w: len(w) + rng.random() * 4, reverse=True)
    leftover = []
    for word in others:
        if len(grid.placed) == MAX_WORDS:
            break
        best = None
        for p in grid.options(word):
            if not p.down or grid.fit(p) is None:
                continue
            top, bottom, _, _ = grid.bounds(p.cells())
            score = (-(bottom - top + 1), rng.random())  # keep the grid short
            if best is None or score > best[0]:
                best = (score, p)
        if best is None:
            leftover.append(word)
        else:
            grid.add(best[1], 1)
    for word in leftover:
        if len(grid.placed) == MAX_WORDS:
            break
        fits = [(c, p) for p in grid.options(word) if not p.down and (c := grid.fit(p)) is not None]
        if fits:
            grid.add(max(fits, key=lambda x: (x[0], rng.random()))[1], max(fits, key=lambda x: x[0])[0])
    return grid


def pick_pool(words: list[str]) -> tuple[list[str], set[str]]:
    """The terms to try, and which of them are anchors. With more than POOL terms, the ANCHORS longest stay
    (often the lecture's main concepts) and the rest are the shortest, which pack best."""
    by_length = sorted(words, key=len, reverse=True)
    anchors = by_length[:ANCHORS]
    if len(words) <= POOL:
        return list(words), set(anchors)
    rest = sorted(by_length[ANCHORS:], key=len)[: POOL - ANCHORS]
    return anchors + rest, set(anchors)


def _score(grid: Grid, anchors: set[str] = frozenset()) -> tuple:
    """Most words, then most anchors, then most crossings, then the most square, then fewest squares."""
    top, bottom, left, right = grid.bounds()
    h, w = bottom - top + 1, right - left + 1
    held = sum(p.word in anchors for p in grid.placed)
    return (len(grid.placed), held, grid.crossings, -max(h, w), -h * w)


def lay_out(words: list[str]) -> list[Placed]:
    """The best grid found for these words (at most POOL of them are tried; see pick_pool). Three kinds of attempt compete on _score until TIME_LIMIT:
    a beam search and a greedy search (both place whichever word crosses the most, growing towards a
    square) and a spine (the longest word across, the others down through it, like the sample).
    The longest word always ends up across: if it is down, the grid is flipped on its diagonal.
    Starts at (0, 0). Words that cannot cross any other are left out."""
    if not words:
        return []
    words, anchors = pick_pool(words)
    spines = sorted(words, key=len, reverse=True)[:3]
    starts = sorted(words, key=len, reverse=True)
    best, best_score = None, None
    deadline = time.monotonic() + TIME_LIMIT
    for n in range(ATTEMPTS):
        kind = n % 3
        if kind == 0:  # beam search from a different starting word each time
            grid = _beam(words, starts[(n // 3) % len(starts)], rng.random() < 0.5)
        elif kind == 1:
            grid = _attempt(words)
        else:
            grid = _spine_attempt(words, spines[(n // 3) % len(spines)])
        score = _score(grid, anchors)
        if (best_score is None or score > best_score) and not _runs_problems(grid.placed):
            best, best_score = grid, score
        if time.monotonic() > deadline:
            break
    if best is None:
        return []
    placed = best.placed
    longest = max(len(p.word) for p in placed)
    if not any(not p.down and len(p.word) == longest for p in placed):
        placed = [Placed(p.word, p.col, p.row, not p.down) for p in placed]  # flip: rows become columns
    top, left = min(p.row for p in placed), min(p.col for p in placed)
    return [Placed(p.word, p.row - top, p.col - left, p.down) for p in placed]


# ---------- Numbering and checking ----------

def numbered(placed: list[Placed]) -> list[tuple[int, Placed]]:
    """Reading-order clue numbers; an across and a down word starting on one square share it.
    Sorted by number, across before down."""
    starts = sorted({(p.row, p.col) for p in placed})
    number = {cell: n for n, cell in enumerate(starts, 1)}
    return sorted(((number[(p.row, p.col)], p) for p in placed), key=lambda x: (x[0], x[1].down))


def _runs(letters: dict[Cell, str]) -> list[tuple[Cell, bool, str]]:
    """Every horizontal and vertical run of 2 or more letters: (start, down, text)."""
    runs = []
    for down in (False, True):
        for cell in letters:
            prev = (cell[0] - down, cell[1] - (not down))
            if prev in letters:
                continue
            text, here = "", cell
            while here in letters:
                text += letters[here]
                here = (here[0] + down, here[1] + (not down))
            if len(text) >= 2:
                runs.append((cell, down, text))
    return runs


def _runs_problems(placed: list[Placed]) -> list[str]:
    letters: dict[Cell, str] = {}
    problems = []
    for p in placed:
        for cell, letter in zip(p.cells(), p.word):
            if letters.setdefault(cell, letter) != letter:
                problems.append(f"letters clash at {cell}")
    words = {((p.row, p.col), p.down, p.word) for p in placed}
    for run in _runs(letters):
        if run not in words:
            problems.append(f"accidental word “{run[2]}” at {run[0]}")
    return problems


def grid_problems(slots: list[tuple[m.GridSlot, str]]) -> list[str]:
    """Everything wrong with a finished grid, given each slot and its answer word."""
    placed = [Placed(word.upper(), s.row, s.col, s.direction == "down") for s, word in slots]
    if not placed:
        return ["has no words"]
    problems = _runs_problems(placed)
    cells = [c for p in placed for c in p.cells()]
    if min(r for r, _ in cells) != 0 or min(c for _, c in cells) != 0:
        problems.append("grid does not start at row 0, column 0")
    if max(r for r, _ in cells) >= MAX_SIZE or max(c for _, c in cells) >= MAX_SIZE:
        problems.append(f"grid is larger than {MAX_SIZE} x {MAX_SIZE}")
    expected = {(p.row, p.col, p.down): n for n, p in numbered(placed)}
    for s, _ in slots:
        if expected.get((s.row, s.col, s.direction == "down")) != s.number:
            problems.append(f"clue {s.number} is numbered wrongly")
    # connected: walk from one word through shared squares
    reach, todo = {0}, [0]
    while todo:
        a = todo.pop()
        for b, other in enumerate(placed):
            if b not in reach and set(placed[a].cells()) & set(other.cells()):
                reach.add(b)
                todo.append(b)
    if len(reach) != len(placed):
        problems.append("not every word is connected")
    return problems
