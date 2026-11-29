import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { USE_SAMPLES } from "../login/auth";
import type { Fact, FactResult, GameType } from "../shared/contracts";
import { type ClassResults, describeFact, loadClassResults, sourceLabel } from "./dashboard";
import PollHistory from "./PollHistory";

const REFRESH_MS = 10_000; // results update while the lecture goes on
const STRUGGLING = 0.6; // under 60% right first time: worth going over again
const FEW = 3; // fewer first tries than this is too few to judge

const LABELS: Record<GameType, string> = {
  crossword: "Crossword",
  odd_one_out: "Odd one out",
  sequence: "Put in order",
  true_false: "True or false",
};

const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

/** How the class is doing across the released games (the Results tab). Class totals only. */
export default function ClassResults({ lectureId }: { lectureId: string }) {
  const [results, setResults] = useState<ClassResults | null>(null);
  const [updated, setUpdated] = useState<Date | null>(null);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      setResults(await loadClassResults(lectureId));
      setUpdated(new Date());
      setError("");
    } catch {
      setError("Could not load the class results. They will try again in a few seconds.");
    }
  }, [lectureId]);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  if (!results) return <p role={error ? "alert" : undefined}>{error || "Loading class results..."}</p>;

  const { dashboard, games, facts } = results;
  const factById = new Map(facts.map((f) => [f.id, f]));
  const gameById = new Map(games.map((g) => [g.game_id, g]));
  const ranked = [...dashboard.facts]
    .filter((r) => r.attempts > 0)
    .sort((a, b) => a.correct / a.attempts - b.correct / b.attempts || b.attempts - a.attempts);
  const struggling = ranked.filter((r) => r.attempts >= FEW && r.correct / r.attempts < STRUGGLING).length;
  const firstTries = ranked.reduce((n, r) => n + r.attempts, 0);
  const firstRight = ranked.reduce((n, r) => n + r.correct, 0);

  return (
    <section className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">How the class is doing</h1>
        <p>Class totals only. No individual student is shown. Results count each student's first try.</p>
        <p className="text-sm text-gray-600" aria-live="polite">
          {updated && `Updated ${updated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}. `}
          Refreshes every {REFRESH_MS / 1000} seconds.{" "}
          <button className="underline" onClick={refresh}>Refresh now</button>
        </p>
        {USE_SAMPLES && <p className="text-sm text-gray-600">Sample mode: these are example numbers.</p>}
        {error && <p role="alert" className="text-red-700">{error}</p>}
      </header>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat label="Students taking part" value={`${dashboard.students_active} of ${dashboard.students_total} joined`}
          note="people in this lecture (joined by QR code, or took part)" />
        <Stat label="Right first time" value={firstTries ? `${percent(firstRight, firstTries)}%` : "No answers yet"}
          note={firstTries ? `${firstRight} of ${firstTries} first answers, in live polls and games` : "Answers from live polls and games appear here"} />
        <Stat label="Worth going over again" value={String(struggling)}
          note={`ideas under ${STRUGGLING * 100}% right first time`} />
      </dl>

      <section className="space-y-2" aria-labelledby="ideas">
        <h2 id="ideas" className="text-lg font-semibold">Worth going over (live polls and games)</h2>
        <p className="text-sm text-gray-600">Each idea, hardest first, from students' first answers in live polls and games.</p>
        {ranked.length === 0 ? (
          <p>No answers yet. Each idea appears here once students answer a live poll or play a game.</p>
        ) : (
          <ol className="space-y-2">
            {ranked.map((r) => <IdeaRow key={r.fact_id} result={r} fact={factById.get(r.fact_id)} />)}
          </ol>
        )}
      </section>

      <PollHistory lectureId={lectureId} title="Live polls in this lecture" />

      <section className="space-y-2" aria-labelledby="games">
        <h2 id="games" className="text-lg font-semibold">Games</h2>
        {dashboard.games.length === 0 ? (
          <p>No games yet. Build and release games from the approval screen.</p>
        ) : (
          <ul className="space-y-2">
            {dashboard.games.map((g) => {
              const game = gameById.get(g.game_id);
              return (
                <li key={g.game_id} className="rounded-lg border border-gray-300 p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-semibold">{game?.title ?? "Game"}</p>
                    <p className="text-sm text-gray-600">
                      {game ? `${LABELS[game.type]} · ${game.items.length} questions · ` : ""}
                      {game?.released === false ? "Hidden from students" : "Released"}
                    </p>
                  </div>
                  <p className="mt-1 text-sm">
                    Opened by {g.opened} of {dashboard.students_total} · finished by {g.completed}
                  </p>
                  <Bar value={percent(g.completed, dashboard.students_total)} back={percent(g.opened, dashboard.students_total)} />
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Link className="inline-block underline" to={`/lecturer/lectures/${lectureId}/release`}>Back to preview and release</Link>
    </section>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-lg border border-gray-300 p-3">
      <dt className="text-sm text-gray-600">{label}</dt>
      <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
      <dd className="text-sm text-gray-600">{note}</dd>
    </div>
  );
}

function IdeaRow({ result, fact }: { result: FactResult; fact: Fact | undefined }) {
  const share = result.correct / result.attempts;
  const few = result.attempts < FEW;
  const hard = !few && share < STRUGGLING;
  const what = fact ? describeFact(fact) : { kind: "Idea", text: "A fact that is no longer in this lecture" };
  return (
    <li className={`rounded-lg border-2 p-3 ${hard ? "border-amber-600" : "border-gray-300"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="min-w-0 flex-1">
          <span className="text-sm text-gray-600">{what.kind}{fact ? ` · ${sourceLabel(fact)}` : ""}</span>
          <span className="block">{what.text}</span>
        </p>
        <p className="text-sm tabular-nums">
          <span className="font-semibold">{percent(result.correct, result.attempts)}% right</span>
          {" "}· {result.correct} of {result.attempts} first tries
          {hard && <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-amber-900">Go over again</span>}
          {few && <span className="ml-2 text-gray-600">(few answers yet)</span>}
        </p>
      </div>
      <Bar value={percent(result.correct, result.attempts)} />
    </li>
  );
}

/** A plain bar; the numbers beside it carry the meaning, so it is hidden from screen readers. */
function Bar({ value, back }: { value: number; back?: number }) {
  return (
    <div className="relative mt-2 h-2 overflow-hidden rounded bg-gray-200" aria-hidden="true">
      {back !== undefined && <div className="absolute inset-y-0 left-0 bg-gray-400" style={{ width: `${back}%` }} />}
      <div className="absolute inset-y-0 left-0 bg-green-700" style={{ width: `${value}%` }} />
    </div>
  );
}
