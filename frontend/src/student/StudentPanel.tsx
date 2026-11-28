import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { GAMES } from "../games";
import { GameIcon } from "../games/icons";
import { ProgressBar } from "../games/parts";
import { focusRing, quietButton } from "../games/ui";
import type { GameType, ItemProgress, StudentGame } from "../shared/contracts";
import { answer, getGames, getLectures, getProgress, isFinished, openGame } from "./data";
import LoadError from "./LoadError";

const LABELS: Record<GameType, string> = {
  crossword: "Crossword",
  odd_one_out: "Odd one out",
  sequence: "Put in order",
  true_false: "True or false",
};

const COUNT_NOUN: Record<GameType, string> = {
  crossword: "clues",
  odd_one_out: "questions",
  sequence: "steps",
  true_false: "statements",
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
    <aside
      className="max-w-sm overflow-hidden rounded-2xl border border-slate-200 bg-white text-sm text-slate-700 shadow-sm"
      aria-label="Lecture games"
    >
      <header className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
        <Link
          to="/student"
          className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 ${focusRing}`}
          aria-label="All lectures"
        >
          <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.75">
            <path d="M10 3.5L5.5 8l4.5 4.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Link>
        <div className="min-w-0 flex-1">
          <p className="text-[0.7rem] font-semibold uppercase tracking-wide text-indigo-600">Lecture games</p>
          <h1 className="truncate font-semibold text-slate-900">{title || "Lecture"}</h1>
        </div>
        <button
          type="button"
          onClick={togglePause}
          className={`inline-flex items-center gap-1 rounded-full border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 ${focusRing}`}
        >
          <svg aria-hidden viewBox="0 0 12 12" className="h-3 w-3" fill="currentColor">
            {paused ? <path d="M3.5 2.2v7.6L9.8 6z" /> : <path d="M3 2h2v8H3zM7 2h2v8H7z" />}
          </svg>
          {paused ? "Resume" : "Pause"}
        </button>
      </header>

      {paused && (
        <p className="px-4 py-4 text-center text-xs text-slate-500">Paused. Nothing will change until you resume.</p>
      )}
      {/* Hidden rather than removed while paused, so a half-typed answer is still there on resume. */}
      <div className="p-4" hidden={paused}>
        {sample && (
          <p className="mb-3 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800">Showing sample data.</p>
        )}

        {open && Game ? (
          <div>
            <div className="mb-4 space-y-2">
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setOpen(null)} className={`${quietButton} shrink-0`}>
                  ← Games
                </button>
                <h2 ref={gameHeading} tabIndex={-1} className="min-w-0 flex-1 truncate text-right font-semibold text-slate-900 outline-none">
                  {open.title}
                </h2>
              </div>
              <ProgressBar done={done} total={open.items.length} label={`${open.title}: finished`} />
            </div>
            {progress === null ? (
              <p className="py-6 text-center text-slate-400">Loading…</p>
            ) : (
              <Game key={open.game_id} game={open} progress={progress} onAnswer={onAnswer} />
            )}
          </div>
        ) : (
          <>
            {error ? <LoadError error={error} /> : games === null && <p className="py-6 text-center text-slate-400">Loading…</p>}
            {games?.length === 0 && (
              <p className="py-6 text-center text-slate-500">No games yet. They appear here once your lecturer releases them.</p>
            )}
            <ul ref={listRef} className="space-y-2">
              {games?.map((g) => (
                <li key={g.game_id}>
                  <button
                    type="button"
                    onClick={() => play(g)}
                    data-game={g.game_id}
                    className={`group flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left shadow-sm transition-colors duration-150 hover:border-indigo-300 hover:bg-indigo-50/40 motion-reduce:transition-none ${focusRing}`}
                  >
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-indigo-50 text-indigo-600">
                      <GameIcon type={g.type} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-slate-900">{g.title}</span>
                      <span className="block text-xs text-slate-500">
                        {LABELS[g.type]} · {g.items.length} {COUNT_NOUN[g.type]}
                      </span>
                    </span>
                    <svg
                      aria-hidden
                      viewBox="0 0 16 16"
                      className="h-4 w-4 shrink-0 text-slate-300 group-hover:text-indigo-500"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                    >
                      <path d="M6 3.5L10.5 8 6 12.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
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
