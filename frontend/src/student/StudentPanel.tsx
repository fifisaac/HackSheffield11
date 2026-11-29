import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { GAMES } from "../games";
import { burst, riseIn } from "../games/motion";
import { ProgressBar } from "../games/parts";
import { StreakBadge, useStreak } from "../games/streak";
import type { GameType, ItemProgress, StudentGame } from "../shared/contracts";
import { useSession } from "../shared/session";
import { answer, getGames, getLectures, getProgress, isFinished, openGame } from "./data";
import LoadError from "./LoadError";
import "./student.css";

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
  const key = pauseKey(useSession().check?.user?.id ?? "guest");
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
    <aside className="stu" aria-label="Lecture games">
      <header className="stu-head">
        <Link to="/student" className="btn-link focus-ring" aria-label="All lectures">
          ← Lectures
        </Link>
        <div>
          <h1>{title || "Lecture"}</h1>
        </div>
        <button type="button" onClick={togglePause} className="btn-plain focus-ring">
          {paused ? "Resume" : "Pause"}
        </button>
      </header>

      {paused && <p className="note stu-msg">Paused. Nothing will change until you resume.</p>}
      {/* Hidden rather than removed while paused, so a half-typed answer is still there on resume. */}
      <div className="stu-body" hidden={paused}>
        {sample && <p className="note stu-msg">Showing sample data.</p>}

        {open && Game ? (
          <div>
            <div className="stu-progress">
              <div className="stu-gamebar">
                <button type="button" onClick={() => setOpen(null)} className="btn-link focus-ring">
                  ← Games
                </button>
                <h2 ref={gameHeading} tabIndex={-1}>
                  {open.title}
                </h2>
                <StreakBadge streak={streak} />
              </div>
              <ProgressBar done={done} total={open.items.length} label={`${open.title}: finished`} />
            </div>
            {progress === null ? (
              <p className="note stu-msg">Loading…</p>
            ) : (
              <Game key={open.game_id} game={open} progress={progress} onAnswer={onAnswer} />
            )}
          </div>
        ) : (
          <>
            {error ? <LoadError error={error} /> : games === null && <p className="note stu-msg">Loading…</p>}
            {games?.length === 0 && <p className="note stu-msg">No games yet. They appear here once your lecturer releases them.</p>}
            {allDone && (
              <div ref={allDoneRef} className="stu-alldone">
                <p className="stu-done">All {games!.length} games done.</p>
                <p>Great work. You can look back over any of them.</p>
              </div>
            )}
            <ul ref={listRef} className="stu-list">
              {games?.map((g) => (
                <li key={g.game_id}>
                  <button type="button" onClick={() => play(g)} data-game={g.game_id} className="stu-row focus-ring">
                    <span className="textlink">{g.title}</span>
                    <span className="note">
                      {LABELS[g.type]}, {g.items.length} {COUNT_NOUN[g.type]}
                    </span>
                    <RowStatus finished={finishedIn(g)} total={g.items.length} loaded={g.game_id in progressById} />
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
    return <span className="stu-done">Done</span>;
  }
  return (
    <span className="note">
      {finished}/{total}
      <span className="sr-only"> done</span>
    </span>
  );
}
