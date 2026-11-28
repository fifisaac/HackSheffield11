import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { GAMES } from "../games";
import { focusRing } from "../games/ui";
import type { GameType, ItemProgress, StudentGame } from "../shared/contracts";
import { answer, getGames, getLectures, getProgress, isFinished, openGame } from "./data";
import LoadError from "./LoadError";

const LABELS: Record<GameType, string> = {
  crossword: "Crossword",
  odd_one_out: "Odd one out",
  sequence: "Put in order",
  true_false: "True or false",
};

// New games are picked up quietly in the background. No sound, pop-up or badge.
const REFRESH_MS = 30_000;
const PAUSE_KEY = "student-panel-paused";

function readPaused(): boolean {
  try {
    return localStorage.getItem(PAUSE_KEY) === "1";
  } catch {
    return false;
  }
}

function writePaused(paused: boolean) {
  try {
    localStorage.setItem(PAUSE_KEY, paused ? "1" : "0");
  } catch {
    // Storage blocked: pausing still works for this visit.
  }
}

export default function StudentPanel() {
  const { lectureId = "" } = useParams();
  const [title, setTitle] = useState("");
  const [games, setGames] = useState<StudentGame[] | null>(null);
  const [sample, setSample] = useState(false);
  const [paused, setPaused] = useState(readPaused);
  const [open, setOpen] = useState<StudentGame | null>(null);
  // Keyboard focus follows the student into a game and back to the list.
  const gameHeading = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const lastOpened = useRef<string | null>(null);

  useEffect(() => {
    if (open) {
      lastOpened.current = open.game_id;
      gameHeading.current?.focus();
    } else if (lastOpened.current) {
      listRef.current?.querySelector<HTMLElement>(`[data-game="${CSS.escape(lastOpened.current)}"]`)?.focus();
    }
  }, [open]);
  // null while loading: games read progress when they first appear, so they wait for it.
  const [progress, setProgress] = useState<ItemProgress[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    getLectures().then((r) => setTitle(r.data.find((l) => l.id === lectureId)?.title ?? ""), () => undefined);
  }, [lectureId]);

  const loadGames = useCallback(() => {
    getGames(lectureId).then(
      (r) => {
        setGames(r.data);
        setSample(r.sample);
        setError(null);
      },
      setError,
    );
  }, [lectureId]);

  useEffect(() => {
    if (paused) return;
    loadGames();
    const timer = setInterval(loadGames, REFRESH_MS);
    return () => clearInterval(timer);
  }, [paused, loadGames]);

  function togglePause() {
    setPaused((p) => {
      writePaused(!p);
      return !p;
    });
  }

  const opening = useRef<string | null>(null);

  async function play(game: StudentGame) {
    opening.current = game.game_id;
    setProgress(null);
    setOpen(game);
    openGame(game.game_id, sample);
    const loaded = await getProgress(game.game_id, sample).catch(() => []);
    if (opening.current === game.game_id) setProgress(loaded); // ignore if another game was opened meanwhile
  }

  async function onAnswer(itemId: string, response: string) {
    if (!open) throw new Error("No game open");
    const result = await answer({ game_id: open.game_id, item_id: itemId, response }, sample);
    setProgress((prev) => [
      ...(prev ?? []).filter((p) => p.item_id !== itemId),
      { item_id: itemId, last_response: response, result },
    ]);
    return result;
  }

  const Game = open ? GAMES[open.type] : null;
  const done = (progress ?? []).filter(isFinished).length;

  return (
    <aside className="max-w-sm rounded border border-slate-200 bg-white text-sm text-slate-700" aria-label="Lecture games">
      <header className="flex items-center gap-2 border-b border-slate-200 px-3 py-2">
        <Link to="/student" className={`rounded text-slate-500 hover:text-slate-900 ${focusRing}`} aria-label="All lectures">
          ←
        </Link>
        <h1 className="flex-1 truncate font-semibold text-slate-900">{title || "Lecture"}</h1>
        <button
          type="button"
          onClick={togglePause}
          className={`rounded border border-slate-300 px-2 py-0.5 text-xs hover:bg-slate-50 ${focusRing}`}
        >
          {paused ? "Resume" : "Pause"}
        </button>
      </header>

      {paused && <p className="px-3 py-2 text-xs text-slate-500">Paused. Nothing will change until you resume.</p>}
      {/* Hidden rather than removed while paused, so a half-typed answer is still there on resume. */}
      <div className="p-3" hidden={paused}>
          {sample && <p className="mb-2 text-xs text-slate-500">Showing sample data.</p>}

          {open && Game ? (
            <div>
              <div className="mb-2 flex items-center gap-2">
                <button type="button" onClick={() => setOpen(null)} className={`rounded text-xs text-slate-500 hover:text-slate-900 ${focusRing}`}>
                  ← Games
                </button>
                <h2 ref={gameHeading} tabIndex={-1} className="flex-1 truncate font-medium text-slate-900 outline-none">
                  {open.title}
                </h2>
                <span className="text-xs text-slate-500">
                  {done}/{open.items.length}
                </span>
              </div>
              {progress === null ? (
                <p className="text-slate-500">Loading…</p>
              ) : (
                <Game key={open.game_id} game={open} progress={progress} onAnswer={onAnswer} />
              )}
            </div>
          ) : (
            <>
              {error ? <LoadError error={error} /> : games === null && <p className="text-slate-500">Loading…</p>}
              {games?.length === 0 && <p className="text-slate-500">No games released yet.</p>}
              <ul ref={listRef} className="space-y-1">
                {games?.map((g) => (
                  <li key={g.game_id}>
                    <button
                      type="button"
                      onClick={() => play(g)}
                      data-game={g.game_id}
                      className={`flex w-full items-baseline gap-2 rounded px-2 py-1.5 text-left hover:bg-slate-50 ${focusRing}`}
                    >
                      <span className="flex-1 truncate text-slate-900">{g.title}</span>
                      <span className="text-xs text-slate-500">
                        {LABELS[g.type]} · {g.items.length}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
      </div>
    </aside>
  );
}
