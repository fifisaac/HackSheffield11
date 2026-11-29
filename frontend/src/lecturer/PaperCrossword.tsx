import type { Game } from "../shared/contracts";
import { secondaryButton } from "./ui";
import "./paper.css";

/** A blank crossword to print, for anyone without a device. Grid, numbers and clues; never the answers. */
export default function PaperCrossword({ game }: { game: Game }) {
  const cells = new Map<string, number | null>(); // "row,col" -> clue number printed there
  let rows = 0;
  let cols = 0;
  for (const { grid } of game.items) {
    if (!grid) continue;
    for (let i = 0; i < grid.length; i++) {
      const row = grid.row + (grid.direction === "down" ? i : 0);
      const col = grid.col + (grid.direction === "across" ? i : 0);
      const key = `${row},${col}`;
      cells.set(key, (i === 0 ? grid.number : cells.get(key)) ?? null);
      rows = Math.max(rows, row + 1);
      cols = Math.max(cols, col + 1);
    }
  }
  if (cells.size === 0) return null;

  const clues = (direction: "across" | "down") =>
    game.items.filter((i) => i.grid?.direction === direction).sort((a, b) => a.grid!.number - b.grid!.number);

  return (
    <div className="paper">
      <button type="button" className={`${secondaryButton} paper-print`} onClick={() => window.print()}>
        Print blank copy
      </button>
      <div className="paper-sheet">
        <h2>{game.title}</h2>
        <div className="paper-grid" style={{ gridTemplateColumns: `repeat(${cols}, 7mm)` }} aria-hidden>
          {Array.from({ length: rows * cols }, (_, n) => {
            const number = cells.get(`${Math.floor(n / cols)},${n % cols}`);
            return <span key={n} className={number === undefined ? undefined : "paper-cell"}>{number}</span>;
          })}
        </div>
        {(["across", "down"] as const).map((direction) => (
          <div key={direction}>
            <h3>{direction === "across" ? "Across" : "Down"}</h3>
            <ul>
              {clues(direction).map((i) => (
                <li key={i.id}>{i.grid!.number}. {i.prompt} ({i.grid!.length})</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
