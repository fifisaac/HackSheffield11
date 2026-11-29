import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { GAMES } from "../games";
import { GameIcon } from "../games/icons";
import { burst, riseIn } from "../games/motion";
import { ProgressBar } from "../games/parts";
import { StreakBadge, useStreak } from "../games/streak";
import { focusRing, quietButton } from "../games/ui";
import type { GameType, ItemProgress, StudentGame } from "../shared/contracts";
import { useSession } from "../shared/session";
import { answer, getGames, getLectures, getProgress, isFinished, openGame } from "./data";
import LivePoll from "./LivePoll";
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
// Kept per student, so someone else logging in on the same computer does not start paused.
const pauseKey = (userId: string) => `student-panel-paused:${userId}`;

function readPaused(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writePaused(key: string, paused: boolean) {
  try {
    localStorage.setItem(key, paused ? "1" : "0");
  } catch {
    // Storage blocked: pausing still works for this visit.
  }
}

export default function StudentPanel() {
  const { lectureId = "" } = useParams();
  const [title, setTitle] = useState("");
  const [games, setGames] = useState<StudentGame[] | null>(null);
  const [sample, setSample] = useState(false);
  const who = useSession().check?.user?.id ?? "guest";
  const key = pauseKey(who);
  const [paused, setPaused] = useState(() => readPaused(key));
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
  // Progress for every game, loaded once per game. A game reads its progress when it first
  // appears, so an open game waits until its entry is here.
  const [progressById, setProgressById] = useState<Record<string, ItemProgress[]>>({});
  const loading = useRef(new Set<string>());
  const [error, setError] = useState<unknown>(null);
  const { streak, record } = useStreak();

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
      writePaused(key, !p);
      return !p;
    });
  }

  const loadProgress = useCallback(
    (gameId: string) => {
      if (loading.current.has(gameId)) return;
      loading.current.add(gameId);
      getProgress(gameId, sample)
        .catch(() => [])
        .then((loaded) => setProgressById((prev) => (gameId in prev ? prev : { ...prev, [gameId]: loaded })));
    },
    [sample],
  );

  // Load progress for each game once, so the list can show what is done.
  useEffect(() => {
    games?.forEach((g) => loadProgress(g.game_id));
  }, [games, loadProgress]);

  function play(game: StudentGame) {
    setOpen(game);
    openGame(game.game_id, sample);
    loadProgress(game.game_id);
  }

  async function onAnswer(itemId: string, response: string) {
    if (!open) throw new Error("No game open");
    const gameId = open.game_id;
    const result = await answer({ game_id: gameId, item_id: itemId, response }, sample);
    record(result);
    setProgressById((prev) => ({
      ...prev,
      [gameId]: [...(prev[gameId] ?? []).filter((p) => p.item_id !== itemId), { item_id: itemId, last_response: response, result }],
    }));
    return result;
  }

  function finishedIn(game: StudentGame): number {
    const ids = new Set(game.items.map((i) => i.id));
    return (progressById[game.game_id] ?? []).filter((p) => ids.has(p.item_id) && isFinished(p)).length;
  }

  const Game = open ? GAMES[open.type] : null;
  const progress = open ? (progressById[open.game_id] ?? null) : null;
  const done = open ? finishedIn(open) : 0;

  // Every released game finished. Celebrate once, when it happens in this visit, not on every load.
  const allLoaded = !!games && games.length > 0 && games.every((g) => g.game_id in progressById);
  const allDone = allLoaded && games!.every((g) => finishedIn(g) === g.items.length);
  const wasAllDone = useRef<boolean | null>(null);
  const [celebrate, setCelebrate] = useState(false);
  const allDoneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!allLoaded) return;
    if (wasAllDone.current === false && allDone) setCelebrate(true);
    wasAllDone.current = allDone;
  }, [allLoaded, allDone]);

  // Before the browser paints, so the card animates in rather than flashing first.
  useLayoutEffect(() => {
    if (!celebrate || open || paused) return;
    setCelebrate(false);
    riseIn(allDoneRef.current);
    burst(allDoneRef.current, 22);
  }, [celebrate, open, paused]);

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
        <p className="px-4 py-4 text-center text-xs text-slate-500">Paused. Nothing will change until you resume. Questions from your lecturer still appear.</p>
      )}
      {/* Live questions show even while paused: the lecturer is asking. Only once we know whether
          the server is there, so sample mode gets the sample poll and real mode never does. */}
      {games !== null && <LivePoll lectureId={lectureId} sample={sample} who={who} />}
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
                <StreakBadge streak={streak} />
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
            {allDone && (
              <div
                ref={allDoneRef}
                className="mb-3 flex items-center gap-3 rounded-xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-indigo-50 px-3 py-3"
              >
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-emerald-600 shadow-sm">
                  <svg aria-hidden viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M6 3.5h8v4a4 4 0 0 1-8 0zM6 5H3.5a2.5 2.5 0 0 0 3 2.9M14 5h2.5a2.5 2.5 0 0 1-3 2.9M10 11.5v3M7 16.5h6" />
                  </svg>
                </span>
                <p className="text-sm">
                  <span className="block font-semibold text-slate-900">All {games!.length} games done.</span>
                  <span className="text-slate-600">Great work. You can look back over any of them.</span>
                </p>
              </div>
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
                    <RowStatus finished={finishedIn(g)} total={g.items.length} loaded={g.game_id in progressById} />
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

/** How far through a game the student is, beside it in the list. */
function RowStatus({ finished, total, loaded }: { finished: number; total: number; loaded: boolean }) {
  if (!loaded || finished === 0) return null;
  if (finished >= total) {
    return (
      <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
        ✓ Done
      </span>
    );
  }
  return (
    <span className="shrink-0 text-xs font-medium text-slate-500">
      {finished}/{total}
      <span className="sr-only"> done</span>
    </span>
  );
}
