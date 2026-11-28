import { useMemo, useRef, useState } from "react";
import type { ItemProgress, StudentGame } from "../../shared/contracts";
import type { GameProps } from "../../shared/game";
import SourceNote from "../SourceNote";
import { burst, flip, pop, riseIn, shake, useAfterRender } from "../motion";
import { ResultBox, ScoreCard } from "../parts";
import { focusRing, primaryButton, secondaryButton } from "../ui";

// Three tries per word: "not quite", then a hint, then the answer and source.
// Whole words are checked. Solved and revealed words look different. No timer, lives or penalty.
// Keyboard: the grid is one Tab stop. Arrows move, Space switches across/down, Enter checks the word (or, once it is done, goes to the next clue).

type Direction = "across" | "down";
type Word = { itemId: string; number: number; direction: Direction; prompt: string; cells: string[] };
type Layout = {
  rows: number;
  cols: number;
  numbers: Map<string, number>; // cell key -> clue number shown in the corner
  wordsAt: Map<string, Word[]>; // cell key -> words through that cell
  words: Word[];
};

const keyOf = (row: number, col: number) => `${row},${col}`;

function buildLayout(game: StudentGame): Layout {
  const numbers = new Map<string, number>();
  const wordsAt = new Map<string, Word[]>();
  const words: Word[] = [];
  let rows = 0;
  let cols = 0;
  for (const item of game.items) {
    const slot = item.grid;
    if (!slot) continue;
    const cells: string[] = [];
    for (let i = 0; i < slot.length; i++) {
      const row = slot.row + (slot.direction === "down" ? i : 0);
      const col = slot.col + (slot.direction === "across" ? i : 0);
      cells.push(keyOf(row, col));
      rows = Math.max(rows, row + 1);
      cols = Math.max(cols, col + 1);
    }
    const word = { itemId: item.id, number: slot.number, direction: slot.direction, prompt: item.prompt, cells };
    words.push(word);
    numbers.set(cells[0], slot.number);
    for (const cell of cells) wordsAt.set(cell, [...(wordsAt.get(cell) ?? []), word]);
  }
  words.sort((a, b) => a.number - b.number);
  return { rows, cols, numbers, wordsAt, words };
}

type Status = "open" | "solved" | "revealed";

function statusOf(p: ItemProgress | undefined): Status {
  if (!p) return "open";
  if (p.result.correct) return "solved";
  if (p.result.answer !== null || p.result.tries_left === 0) return "revealed";
  return "open";
}

export default function Crossword({ game, progress, onAnswer }: GameProps) {
  const layout = useMemo(() => buildLayout(game), [game]);
  const results = new Map(progress.map((p) => [p.item_id, p]));

  // Letters fixed by finished words. These win over anything typed.
  const fixed = new Map<string, { letter: string; status: Status }>();
  for (const word of layout.words) {
    const p = results.get(word.itemId);
    const status = statusOf(p);
    if (status === "open" || !p) continue;
    const letters = (status === "solved" ? p.last_response : (p.result.answer ?? "")).trim().toUpperCase();
    word.cells.forEach((cell, i) => {
      const already = fixed.get(cell);
      // A cell in both a solved and a revealed word shows as solved.
      if (!already || (already.status === "revealed" && status === "solved")) {
        fixed.set(cell, { letter: letters[i] ?? "", status });
      }
    });
  }

  // What the student has typed, starting from their last try on unfinished words.
  const [typed, setTyped] = useState<Map<string, string>>(() => {
    const start = new Map<string, string>();
    for (const word of layout.words) {
      const p = results.get(word.itemId);
      if (!p || statusOf(p) !== "open") continue;
      const letters = p.last_response.trim().toUpperCase();
      word.cells.forEach((cell, i) => letters[i] && start.set(cell, letters[i]));
    }
    return start;
  });

  const firstOpen = layout.words.find((w) => statusOf(results.get(w.itemId)) === "open") ?? layout.words[0];
  const [active, setActive] = useState<{ itemId: string; index: number } | null>(
    firstOpen ? { itemId: firstOpen.itemId, index: 0 } : null,
  );
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);

  const inputs = useRef(new Map<string, HTMLInputElement>());
  const rootRef = useRef<HTMLDivElement>(null);
  const clueRef = useRef<HTMLDivElement>(null);
  const afterRender = useAfterRender();

  const activeWord = layout.words.find((w) => w.itemId === active?.itemId) ?? null;
  const activeCell = activeWord && active ? activeWord.cells[active.index] : null;

  if (layout.words.length === 0) return <p className="text-slate-500">This game has no words.</p>;

  const letterAt = (cell: string) => fixed.get(cell)?.letter ?? typed.get(cell) ?? "";

  // Focus moves straight away, so fast typing lands in the right square.
  function select(itemId: string, index: number) {
    const cell = layout.words.find((w) => w.itemId === itemId)?.cells[index];
    if (cell) inputs.current.get(cell)?.focus();
    setError(false);
    setActive({ itemId, index });
  }

  function selectCell(cell: string, preferred?: Direction) {
    const words = layout.wordsAt.get(cell) ?? [];
    const word =
      words.find((w) => w.direction === preferred) ??
      words.find((w) => w.itemId === active?.itemId) ??
      words[0];
    if (word) select(word.itemId, word.cells.indexOf(cell));
  }

  function onCellClick(cell: string) {
    const words = layout.wordsAt.get(cell) ?? [];
    // Clicking the active cell again swaps between across and down.
    if (cell === activeCell && words.length > 1 && activeWord) {
      const other = words.find((w) => w.itemId !== activeWord.itemId)!;
      select(other.itemId, other.cells.indexOf(cell));
    } else if (cell !== activeCell) {
      selectCell(cell, activeWord?.direction);
    }
  }

  // Index of a cell in the active word, so steps count from where the student typed.
  function indexIn(cell: string): number {
    const i = activeWord ? activeWord.cells.indexOf(cell) : -1;
    return i === -1 ? (active?.index ?? 0) : i;
  }

  function step(cell: string, by: number) {
    if (!activeWord) return;
    const index = Math.min(activeWord.cells.length - 1, Math.max(0, indexIn(cell) + by));
    select(activeWord.itemId, index);
  }

  // Usually one letter. Several at once (paste, some phone keyboards) fill the following squares.
  function typeLetters(cell: string, letters: string) {
    if (!activeWord) return;
    const start = indexIn(cell);
    const cells = activeWord.cells.slice(start, start + letters.length);
    setTyped((prev) => {
      const next = new Map(prev);
      cells.forEach((c, i) => !fixed.has(c) && next.set(c, letters[i].toUpperCase()));
      return next;
    });
    step(cell, cells.length);
  }

  function erase(cell: string) {
    if (!fixed.has(cell) && typed.get(cell)) {
      setTyped((prev) => {
        const next = new Map(prev);
        next.delete(cell);
        return next;
      });
    } else {
      step(cell, -1);
      const before = activeWord ? activeWord.cells[Math.max(0, indexIn(cell) - 1)] : null;
      if (before && !fixed.has(before)) {
        setTyped((prev) => {
          const next = new Map(prev);
          next.delete(before);
          return next;
        });
      }
    }
  }

  function move(cell: string, dRow: number, dCol: number) {
    const [row, col] = cell.split(",").map(Number);
    for (let r = row + dRow, c = col + dCol; r >= 0 && c >= 0 && r < layout.rows && c < layout.cols; r += dRow, c += dCol) {
      if (layout.wordsAt.has(keyOf(r, c))) return selectCell(keyOf(r, c), dRow === 0 ? "across" : "down");
    }
  }

  function onKeyDown(cell: string, e: React.KeyboardEvent<HTMLInputElement>) {
    const moves: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    if (fixed.has(cell) && /^[a-z]$/i.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // A locked square (from a finished crossing word) cannot be typed in, so typing just moves on.
      e.preventDefault();
      step(cell, 1);
    } else if (moves[e.key]) {
      e.preventDefault();
      move(cell, ...moves[e.key]);
    } else if (e.key === "Backspace") {
      e.preventDefault();
      erase(cell);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (activeStatus === "open") check();
      else goToNext();
    } else if (e.key === " ") {
      e.preventDefault();
      const other = (layout.wordsAt.get(cell) ?? []).find((w) => w.itemId !== activeWord?.itemId);
      if (other) select(other.itemId, other.cells.indexOf(cell));
    }
  }

  const activeStatus = activeWord ? statusOf(results.get(activeWord.itemId)) : "open";
  const activeLetters = activeWord ? activeWord.cells.map(letterAt) : [];
  const complete = activeLetters.every((l) => l !== "");
  // The word just tried and marked wrong: checking it again would only use up a try.
  const lastTry = activeWord ? (results.get(activeWord.itemId)?.last_response ?? "").trim().toUpperCase() : "";
  const repeat = activeStatus === "open" && complete && lastTry !== "" && activeLetters.join("") === lastTry;

  // The next word still to do, after the active one, for the "Next clue" button.
  const activeAt = activeWord ? layout.words.indexOf(activeWord) : -1;
  const nextOpen = [...layout.words.slice(activeAt + 1), ...layout.words.slice(0, Math.max(0, activeAt))].find(
    (w) => statusOf(results.get(w.itemId)) === "open",
  );

  function goToNext() {
    if (!nextOpen) return;
    const empty = nextOpen.cells.findIndex((c) => letterAt(c) === "");
    select(nextOpen.itemId, empty === -1 ? 0 : empty);
  }

  async function check() {
    if (!activeWord || activeStatus !== "open" || !complete || repeat || sending) return;
    setSending(true);
    setError(false);
    const word = activeWord;
    try {
      const answered = await onAnswer(word.itemId, activeLetters.join(""));
      afterRender(() => {
        const cells = word.cells.map((c) => inputs.current.get(c));
        if (answered.correct) {
          cells.forEach((el, i) => pop(el, i * 45));
          burst(clueRef.current, 12);
        } else if (answered.answer !== null || answered.tries_left === 0) {
          cells.forEach((el, i) => flip(el, i * 60));
        } else {
          cells.forEach((el) => shake(el));
        }
        riseIn(clueRef.current?.querySelector("[data-result]"));
        // Last word done: the score card has just appeared.
        const card = rootRef.current?.querySelector("[data-score]");
        if (card) {
          riseIn(card);
          setTimeout(() => burst(card, 18), 250);
        }
      });
    } catch {
      setError(true);
    } finally {
      setSending(false);
      // The Check button may disappear once the word is finished: keep focus in the grid.
      if (activeCell) inputs.current.get(activeCell)?.focus();
    }
  }

  const solved = layout.words.filter((w) => statusOf(results.get(w.itemId)) === "solved").length;
  const revealed = layout.words.filter((w) => statusOf(results.get(w.itemId)) === "revealed").length;
  const allDone = solved + revealed === layout.words.length;

  return (
    <div ref={rootRef} className="space-y-3">
      <div
        className="grid gap-[3px]"
        style={{ gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))` }}
        role="group"
        aria-label="Crossword grid"
        aria-describedby="crossword-help"
      >
        {Array.from({ length: layout.rows * layout.cols }, (_, i) => {
          const row = Math.floor(i / layout.cols);
          const col = i % layout.cols;
          const cell = keyOf(row, col);
          if (!layout.wordsAt.has(cell)) return <div key={cell} aria-hidden />;
          const lock = fixed.get(cell);
          const inActive = activeWord?.cells.includes(cell);
          const isActive = cell === activeCell;
          const words = layout.wordsAt.get(cell)!;
          const look =
            lock?.status === "solved"
              ? "border-2 border-emerald-500 bg-emerald-50 text-emerald-900"
              : lock?.status === "revealed"
                ? "border border-dashed border-amber-500 bg-amber-50 italic text-amber-900"
                : isActive
                  ? "border-2 border-indigo-600 bg-indigo-200 text-slate-900"
                  : inActive
                    ? "border border-indigo-400 bg-indigo-100 text-slate-900"
                    : "border border-slate-300 bg-white text-slate-900";
          const label = words
            .map((w) => `${w.number} ${w.direction}, letter ${w.cells.indexOf(cell) + 1} of ${w.cells.length}`)
            .join("; ");
          return (
            <div key={cell} className="relative aspect-square">
              {layout.numbers.has(cell) && (
                <span className="pointer-events-none absolute left-[3px] top-[2px] z-20 text-[0.5rem] font-medium leading-none text-slate-500">
                  {layout.numbers.get(cell)}
                </span>
              )}
              <input
                ref={(el) => {
                  if (el) inputs.current.set(cell, el);
                  else inputs.current.delete(cell);
                }}
                value={letterAt(cell)}
                tabIndex={isActive || (!activeCell && cell === layout.words[0].cells[0]) ? 0 : -1}
                readOnly={!!lock}
                                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                aria-label={`${label}${lock ? `, ${lock.status}` : ""}`}
                onClick={() => onCellClick(cell)}
                onFocus={(e) => {
                  e.target.select(); // typing replaces the letter
                  if (!inActive) selectCell(cell, activeWord?.direction);
                }}
                onKeyDown={(e) => onKeyDown(cell, e)}
                onChange={(e) => {
                  // The box may already hold a letter: keep what was just typed, not the old one.
                  const old = letterAt(cell);
                  let letters = e.target.value.replace(/[^a-z]/gi, "");
                  if (old && letters.length === 2 && letters.toUpperCase().startsWith(old)) letters = letters.slice(1);
                  if (letters) typeLetters(cell, letters);
                }}
                className={`h-full w-full rounded-[4px] p-0 pt-0.5 text-center text-[0.7rem] font-semibold uppercase caret-transparent shadow-sm outline-none transition-colors duration-100 focus:relative focus:z-10 focus:ring-2 focus:ring-indigo-500 focus:ring-offset-1 motion-reduce:transition-none sm:text-sm ${look}`}
              />
            </div>
          );
        })}
      </div>

      <div className="space-y-1 text-xs text-slate-500">
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-3.5 w-3.5 rounded-[3px] border-2 border-emerald-500 bg-emerald-50" /> Solved ✓
            (thick border)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-3.5 w-3.5 rounded-[3px] border border-dashed border-amber-500 bg-amber-50" /> Shown
            (dashed, slanted)
          </span>
        </p>
        <p id="crossword-help">Type to fill. Arrow keys move, Space switches across and down, Enter checks the word or goes to the next clue.</p>
      </div>

      {activeWord && (
        <div ref={clueRef} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm" aria-live="polite">
          <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">
            {activeWord.number} {activeWord.direction} · {activeWord.cells.length} letters
          </p>
          <p className="mt-0.5 text-base font-medium leading-snug text-slate-900">{activeWord.prompt}</p>
          <Feedback progress={results.get(activeWord.itemId)} />
          {activeStatus === "open" && (
            <div className="mt-3 flex items-center gap-3">
              <button type="button" onClick={check} disabled={!complete || repeat || sending} className={primaryButton}>
                {sending ? "Checking…" : "Check word"}
              </button>
              {!complete && <span className="text-xs text-slate-500">Fill every square first.</span>}
              {repeat && <span className="text-xs text-slate-500">Change a letter to try again.</span>}
            </div>
          )}
          {activeStatus !== "open" && nextOpen && (
            <button type="button" onClick={goToNext} className={`${secondaryButton} mt-3`}>
              Next clue →
            </button>
          )}
          {error && <p className="mt-1 text-xs text-rose-700">That word did not send. Try again.</p>}
        </div>
      )}

      {allDone && (
        <ScoreCard
          score={solved}
          total={layout.words.length}
          noun="Words"
          detail={
            revealed > 0 && <p className="text-center text-slate-500">{revealed} shown after three tries.</p>
          }
        />
      )}

      <div className="grid grid-cols-2 gap-4 text-xs">
        {(["across", "down"] as const).map((direction) => (
          <section key={direction}>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">{direction}</h3>
            <ol className="space-y-0.5">
              {layout.words
                .filter((w) => w.direction === direction)
                .map((w) => {
                  const status = statusOf(results.get(w.itemId));
                  return (
                    <li key={w.itemId}>
                      <button
                        type="button"
                        onClick={() => select(w.itemId, 0)}
                        className={`w-full rounded-md px-1.5 py-1 text-left leading-snug hover:bg-slate-50 hover:text-slate-900 ${focusRing} ${w.itemId === activeWord?.itemId ? "bg-indigo-50 font-medium text-slate-900" : status !== "open" ? "text-slate-400" : "text-slate-600"}`}
                      >
                        <span className="mr-1 font-semibold text-slate-900">{w.number}</span>
                        {w.prompt}
                        {status === "solved" && <span className="text-emerald-700"> ✓</span>}
                        {status === "revealed" && <span className="text-amber-700"> (shown)</span>}
                      </button>
                    </li>
                  );
                })}
            </ol>
          </section>
        ))}
      </div>
    </div>
  );
}

function Feedback({ progress }: { progress: ItemProgress | undefined }) {
  if (!progress) return null;
  const { result } = progress;
  const status = statusOf(progress);
  if (status === "solved") {
    return (
      <ResultBox tone="right" title="Solved.">
        {result.explanation && <p>{result.explanation}</p>}
        {result.source && <SourceNote source={result.source} />}
      </ResultBox>
    );
  }
  if (status === "revealed") {
    return (
      <ResultBox tone="shown" title={<>The answer is {result.answer}.</>}>
        {result.explanation && <p>{result.explanation}</p>}
        {result.source && <SourceNote source={result.source} />}
      </ResultBox>
    );
  }
  if (result.hint) {
    return (
      <ResultBox tone="info" title="Not quite. Here's a hint.">
        <p>{result.hint}</p>
      </ResultBox>
    );
  }
  return <ResultBox tone="wrong" title="Not quite. Try again." />;
}
