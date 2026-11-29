import "./student.css";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { GAMES } from "../games";
import { burst, riseIn } from "../games/motion";
import { ProgressBar } from "../games/parts";
import { StreakBadge, useStreak } from "../games/streak";
import { quietButton } from "../games/ui";
import type { GameType, ItemProgress, PollRecap, StudentGame, StudentLecture } from "../shared/contracts";
import { useSession } from "../shared/session";
import { answer, getGames, getProgress, getRecap, getStatus, isFinished, openGame } from "./data";
import LivePoll from "./LivePoll";
import Missed from "./Missed";
import LoadError from "./LoadError";
import Slips from "./Slips";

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
  const [missedKey, setMissedKey] = useState(0); // bumped when a pop-up closes, so "Catch up" refreshes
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
      className="st-panel"
      aria-label="Lecture games"
    >
      <header className="st-head">
        {!guest && <Link to="/student" className="textlink focus-ring">← Lectures</Link>}
        <div className="st-grow">
          <p className="st-state">
            {status?.live && !ended && <LiveDot />}
            {ended ? "Lecture finished" : status?.live ? "Live lecture" : "Lecture"}
            {guest && <span className="note">· Anonymous</span>}
          </p>
          <h1 className="st-title">{title || "Lecture"}</h1>
        </div>
        {!ended && <button
          type="button"
          onClick={togglePause}
          className="btn-plain focus-ring"
        >
          {paused ? "Resume" : "Pause"}
        </button>}
      </header>

      {ended && (
        <div className="st-block">
          <div className="st-finished">
            <p className="st-strong">Lecture finished. Thanks for taking part!</p>
            <p className="note">Here is what you answered. Only you can see this.</p>
          </div>
          <Recap items={recap} />
        </div>
      )}

      {!ended && paused && (
        <p className="note">Paused. Nothing will change until you resume. Questions from your lecturer still appear.</p>
      )}
      {/* Live questions show even while paused: the lecturer is asking. Only once we know whether
          the server is there, so sample mode gets the sample poll and real mode never does. */}
      {games !== null && !ended && (
        <LivePoll lectureId={lectureId} sample={sample} who={who} onAnswered={loadRecap} onClosed={() => setMissedKey((k) => k + 1)} />
      )}
      {/* Hidden rather than removed while paused, so a half-typed answer is still there on resume. */}
      <div className="st-block" hidden={paused || ended}>
        {sample && (
          <p className="note">Showing sample data.</p>
        )}

        {open && Game ? (
          <div>
            <div className="st-gamehead">
              <div className="st-row">
                <button type="button" onClick={() => setOpen(null)} className={quietButton}>
                  ← Games
                </button>
                <h2 ref={gameHeading} tabIndex={-1} className="st-gametitle">
                  {open.title}
                </h2>
                <StreakBadge streak={streak} />
              </div>
              <ProgressBar done={done} total={open.items.length} label={`${open.title}: finished`} />
            </div>
            {progress === null ? (
              <p className="note">Loading…</p>
            ) : (
              <Game key={open.game_id} game={open} progress={progress} onAnswer={onAnswer} />
            )}
          </div>
        ) : (
          <>
            {error ? <LoadError error={error} /> : games === null && <p className="note">Loading…</p>}
            {newGame && (
              <p role="status" className="st-new">
                {newGame}
                <button type="button" className={`${quietButton} st-end`} onClick={() => setNewGame(null)}>Hide</button>
              </p>
            )}
            {games?.length === 0 && <Waiting title={title} live={!!status?.live} />}
            {allDone && (
              <div
                ref={allDoneRef}
                className="st-alldone"
              >
                <p className="st-strong">
                  <span>All {games!.length} games done.</span>
                  <span> Great work. You can look back over any of them.</span>
                </p>
              </div>
            )}
            <ul ref={listRef} className="st-games">
              {games?.map((g) => (
                <li key={g.game_id}>
                  <button
                    type="button"
                    onClick={() => play(g)}
                    data-game={g.game_id}
                    className="st-game focus-ring"
                  >
                    <span className="st-grow">
                      <span className="st-name">{g.title}</span>
                      <span className="note">
                        {LABELS[g.type]} · {g.items.length} {COUNT_NOUN[g.type]}
                      </span>
                    </span>
                    <RowStatus finished={finishedIn(g)} total={g.items.length} loaded={g.game_id in progressById} />
                  </button>
                </li>
              ))}
            </ul>
            {games !== null && !ended && (
              <Missed lectureId={lectureId} sample={sample} refreshKey={missedKey} onAnswered={loadRecap} />
            )}
            <Slips lectureId={lectureId} sample={sample} />
            {recap.length > 0 && (
              <div className="section">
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
    <span className="st-dot" aria-hidden />
  );
}

/** No game launched (games are optional): what to do while waiting for the lecturer's questions. */
function Waiting({ title, live }: { title: string; live: boolean }) {
  return (
    <div className="st-waiting">
      <p className="st-state">You're in</p>
      <p className="st-strong">{title || "Your lecture"}</p>
      <p className="st-state">
        {live ? <><LiveDot /> Live now</> : <><span className="st-dot st-dot-off" aria-hidden /> Waiting for your lecturer</>}
      </p>
      <p className="st-line">Keep this page open. Questions from your lecturer will pop up here.</p>
      <p className="note">
        <strong>You're anonymous.</strong> Your lecturer only sees class totals.
      </p>
    </div>
  );
}

/** The student's own answered polls: the question, their answer, the right answer and why. */
function Recap({ items }: { items: PollRecap[] }) {
  if (!items.length) {
    return <p className="note">You did not answer any questions this time.</p>;
  }
  const right = items.filter((r) => r.correct).length;
  return (
    <section aria-labelledby="recap-heading">
      <div className="st-row">
        <h2 id="recap-heading" className="st-strong">Your answers</h2>
        <span className="note st-end">{right} of {items.length} right</span>
      </div>
      <ol className="st-recap">
        {items.map((r) => (
          <li key={r.poll_id} className={r.correct ? "st-right" : undefined}>
            <p className="st-strong">{r.prompt}</p>
            <p>
              <span className="note">You said: </span>
              <span className={r.correct ? "st-good" : "st-bad"}>
                {r.your_answer} {r.correct ? "✓" : "✗"}
              </span>
            </p>
            {!r.correct && (
              <p><span className="note">Right answer: </span><span className="st-good">{r.right_answer}</span></p>
            )}
            <p className="note">{r.explanation}</p>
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
      <span className="st-good">
        ✓ Done
      </span>
    );
  }
  return (
    <span className="note">
      {finished}/{total}
      <span className="sr-only"> done</span>
    </span>
  );
}
