import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { GAMES } from "../games";
import { GameIcon } from "../games/icons";
import { burst, riseIn } from "../games/motion";
import { ProgressBar } from "../games/parts";
import { StreakBadge, useStreak } from "../games/streak";
import { focusRing, quietButton } from "../games/ui";
import type { GameType, ItemProgress, PollRecap, StudentGame, StudentLecture } from "../shared/contracts";
import { useSession } from "../shared/session";
import { answer, getGames, getProgress, getRecap, getStatus, isFinished, openGame } from "./data";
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

// Games the lecturer launches appear within a few seconds, with a small "New game" note. No sound.
const REFRESH_MS = 5_000;
// Whether the lecture is live or has been ended.
const STATUS_MS = 5_000;
const NEW_GAME_NOTE_MS = 10_000;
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
  const me = useSession().check?.user;
  const who = me?.id ?? "guest";
  const guest = !!me?.lecture_id; // joined by QR code: this lecture only, anonymous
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

  // The lecture's title, and whether it is live or ended, checked every few seconds.
  const [status, setStatus] = useState<StudentLecture | null>(null);
  const loadStatus = useCallback(() => {
    getStatus(lectureId).then((r) => {
      setStatus(r.data);
      setTitle(r.data.title);
    }, () => undefined);
  }, [lectureId]);
  useEffect(() => {
    loadStatus();
    const timer = setInterval(() => document.visibilityState === "visible" && loadStatus(), STATUS_MS);
    return () => clearInterval(timer);
  }, [loadStatus]);
  const ended = !!status?.ended;

  // This student's own answered polls. Only theirs, never anyone else's.
  const [recap, setRecap] = useState<PollRecap[]>([]);
  const loadRecap = useCallback(() => {
    getRecap(lectureId, sample).then(setRecap, () => undefined);
  }, [lectureId, sample]);
  useEffect(() => {
    loadRecap();
  }, [loadRecap, ended]);

  // Games the lecturer launches during the lecture appear by themselves, with a short note.
  const known = useRef<Set<string> | null>(null);
  const [newGame, setNewGame] = useState<string | null>(null);
  const loadGames = useCallback(() => {
    getGames(lectureId).then(
      (r) => {
        const before = known.current;
        const added = before ? r.data.filter((g) => !before.has(g.game_id)) : [];
        known.current = new Set(r.data.map((g) => g.game_id));
        if (added.length) setNewGame(added.length === 1 ? `New game: ${added[0].title}` : `${added.length} new games`);
        setGames(r.data);
        setSample(r.sample);
        setError(null);
      },
      (e) => {
        setError(e);
        loadStatus(); // a 410 means the lecture just ended
      },
    );
  }, [lectureId, loadStatus]);

  useEffect(() => {
    if (paused || ended) return;
    loadGames();
    const timer = setInterval(() => document.visibilityState === "visible" && loadGames(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [paused, ended, loadGames]);

  useEffect(() => {
    if (!newGame) return;
    const t = setTimeout(() => setNewGame(null), NEW_GAME_NOTE_MS);
    return () => clearTimeout(t);
  }, [newGame]);

  // The lecture ended: close any open game; the page shows the recap instead.
  useEffect(() => {
    if (ended) setOpen(null);
  }, [ended]);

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
        {!guest && <Link
          to="/student"
          className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 ${focusRing}`}
          aria-label="All lectures"
        >
          <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.75">
            <path d="M10 3.5L5.5 8l4.5 4.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Link>}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[0.7rem] font-semibold uppercase tracking-wide text-indigo-600">
            {status?.live && !ended && <LiveDot />}
            {ended ? "Lecture finished" : status?.live ? "Live lecture" : "Lecture"}
            {guest && <span className="font-medium normal-case tracking-normal text-slate-400">· Anonymous</span>}
          </p>
          <h1 className="truncate font-semibold text-slate-900">{title || "Lecture"}</h1>
        </div>
        {!ended && <button
          type="button"
          onClick={togglePause}
          className={`inline-flex items-center gap-1 rounded-full border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 ${focusRing}`}
        >
          <svg aria-hidden viewBox="0 0 12 12" className="h-3 w-3" fill="currentColor">
            {paused ? <path d="M3.5 2.2v7.6L9.8 6z" /> : <path d="M3 2h2v8H3zM7 2h2v8H7z" />}
          </svg>
          {paused ? "Resume" : "Pause"}
        </button>}
      </header>

      {ended && (
        <div className="space-y-4 p-4">
          <div className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white px-4 py-5 text-center">
            <p className="text-lg font-semibold text-slate-900">Lecture finished. Thanks for taking part!</p>
            <p className="mt-1 text-slate-600">Here is what you answered. Only you can see this.</p>
          </div>
          <Recap items={recap} />
        </div>
      )}

      {!ended && paused && (
        <p className="px-4 py-4 text-center text-xs text-slate-500">Paused. Nothing will change until you resume. Questions from your lecturer still appear.</p>
      )}
      {/* Live questions show even while paused: the lecturer is asking. Only once we know whether
          the server is there, so sample mode gets the sample poll and real mode never does. */}
      {games !== null && !ended && <LivePoll lectureId={lectureId} sample={sample} who={who} onAnswered={loadRecap} />}
      {/* Hidden rather than removed while paused, so a half-typed answer is still there on resume. */}
      <div className="p-4" hidden={paused || ended}>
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
            {newGame && (
              <p role="status" className="mb-3 flex items-center gap-2 rounded-xl bg-indigo-50 px-3 py-2 text-sm font-medium text-indigo-800 ring-1 ring-indigo-100">
                <span aria-hidden>✦</span> {newGame}
                <button type="button" className={`${quietButton} ml-auto text-xs`} onClick={() => setNewGame(null)}>Hide</button>
              </p>
            )}
            {games?.length === 0 && <Waiting title={title} live={!!status?.live} />}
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
            {recap.length > 0 && (
              <div className="mt-5">
                <Recap items={recap} />
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

/** A small pulsing green dot: the lecture is live. */
function LiveDot() {
  return (
    <span className="relative flex h-2 w-2" aria-hidden>
      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75 motion-reduce:animate-none" />
      <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
    </span>
  );
}

/** No game launched (games are optional): what to do while waiting for the lecturer's questions. */
function Waiting({ title, live }: { title: string; live: boolean }) {
  return (
    <div className="rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50 to-white px-4 py-6 text-center">
      <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">You're in</p>
      <p className="mt-1 text-lg font-semibold text-slate-900">{title || "Your lecture"}</p>
      <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-xs font-medium text-slate-600 ring-1 ring-slate-200">
        {live ? <><LiveDot /> Live now</> : <><span className="h-2 w-2 rounded-full bg-slate-300" aria-hidden /> Waiting for your lecturer</>}
      </p>
      <p className="mt-4 text-slate-700">Keep this page open. Questions from your lecturer will pop up here.</p>
      <p className="mt-3 text-xs text-slate-500">
        <strong className="font-semibold text-slate-700">You're anonymous.</strong> Your lecturer only sees class totals.
      </p>
    </div>
  );
}

/** The student's own answered polls: the question, their answer, the right answer and why. */
function Recap({ items }: { items: PollRecap[] }) {
  if (!items.length) {
    return <p className="rounded-xl bg-slate-50 px-3 py-4 text-center text-slate-500">You did not answer any questions this time.</p>;
  }
  const right = items.filter((r) => r.correct).length;
  return (
    <section aria-labelledby="recap-heading">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 id="recap-heading" className="font-semibold text-slate-900">Your answers</h2>
        <span className="text-xs text-slate-500">{right} of {items.length} right</span>
      </div>
      <ol className="space-y-2">
        {items.map((r) => (
          <li key={r.poll_id} className={`rounded-xl border px-3 py-3 ${r.correct ? "border-emerald-200 bg-emerald-50/50" : "border-slate-200 bg-white"}`}>
            <p className="font-medium text-slate-900">{r.prompt}</p>
            <p className="mt-1.5">
              <span className="text-slate-500">You said: </span>
              <span className={r.correct ? "font-medium text-emerald-800" : "font-medium text-rose-800"}>
                {r.your_answer} {r.correct ? "✓" : "✗"}
              </span>
            </p>
            {!r.correct && (
              <p><span className="text-slate-500">Right answer: </span><span className="font-medium text-emerald-800">{r.right_answer}</span></p>
            )}
            <p className="mt-1.5 text-slate-600">{r.explanation}</p>
          </li>
        ))}
      </ol>
    </section>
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
