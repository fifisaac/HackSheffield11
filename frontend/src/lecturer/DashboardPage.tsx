import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { USE_SAMPLES } from "../login/auth";
import type { Fact, FactResult, GameType } from "../shared/contracts";
import { type ClassResults, describeFact, loadClassResults, sourceLabel } from "./dashboard";
import "./lecturer.css";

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

export default function DashboardPage() {
  const { lectureId = "" } = useParams();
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
    <section>
      <header>
        <h1 className="page-title">How the class is doing</h1>
        <p>Class totals only. No individual student is shown. Results count each student's first try.</p>
        <p className="note" aria-live="polite">
          {updated && `Updated ${updated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}. `}
          Refreshes every {REFRESH_MS / 1000} seconds.{" "}
          <button className="textlink focus-ring" onClick={refresh}>Refresh now</button>
        </p>
        {USE_SAMPLES && <p className="note">Sample mode: these are example numbers.</p>}
        {error && <p role="alert" className="error">{error}</p>}
      </header>

      <table className="list section">
        <tbody>
        <Stat label="Students taking part" value={`${dashboard.students_active} of ${dashboard.students_total}`}
          note={`${percent(dashboard.students_active, dashboard.students_total)}% of the class`} />
        <Stat label="Right first time" value={firstTries ? `${percent(firstRight, firstTries)}%` : "No answers yet"}
          note={firstTries ? `${firstRight} of ${firstTries} first tries` : "Release a game to start"} />
        <Stat label="Worth going over again" value={String(struggling)}
          note={`ideas under ${STRUGGLING * 100}% right first time`} />
        </tbody>
      </table>

      <section className="section" aria-labelledby="ideas">
        <h2 id="ideas">Ideas the class finds hardest</h2>
        {ranked.length === 0 ? (
          <p>No answers yet. Once students play a released game, each idea appears here, hardest first.</p>
        ) : (
          <ol className="lec-ruled">
            {ranked.map((r) => <IdeaRow key={r.fact_id} result={r} fact={factById.get(r.fact_id)} />)}
          </ol>
        )}
      </section>

      <section className="section" aria-labelledby="games">
        <h2 id="games">Games</h2>
        {dashboard.games.length === 0 ? (
          <p>No games yet. Build and release games from the approval screen.</p>
        ) : (
          <ul className="lec-ruled">
            {dashboard.games.map((g) => {
              const game = gameById.get(g.game_id);
              return (
                <li key={g.game_id}>
                  <div className="lec-row">
                    <p className="lec-strong lec-main">{game?.title ?? "Game"}</p>
                    <p className="note">
                      {game ? `${LABELS[game.type]} · ${game.items.length} questions · ` : ""}
                      {game?.released === false ? "Hidden from students" : "Released"}
                    </p>
                  </div>
                  <p className="note">
                    Opened by {g.opened} of {dashboard.students_total} · finished by {g.completed}
                  </p>
                  <Bar value={percent(g.completed, dashboard.students_total)} back={percent(g.opened, dashboard.students_total)} />
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Link className="textlink focus-ring lec-foot" to={`/lecturer/lectures/${lectureId}/release`}>Back to preview and release</Link>
    </section>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <tr>
      <th scope="row" className="lec-label">{label}</th>
      <td className="lec-strong lec-num">{value}</td>
      <td className="note">{note}</td>
    </tr>
  );
}

function IdeaRow({ result, fact }: { result: FactResult; fact: Fact | undefined }) {
  const share = result.correct / result.attempts;
  const few = result.attempts < FEW;
  const hard = !few && share < STRUGGLING;
  const what = fact ? describeFact(fact) : { kind: "Idea", text: "A fact that is no longer in this lecture" };
  return (
    <li>
      <div className="lec-row">
        <p className="lec-main">
          <span className="note">{what.kind}{fact ? ` · ${sourceLabel(fact)}` : ""}</span>
          <span className="lec-block">{what.text}</span>
        </p>
        <p className="note lec-num">
          <span className="lec-strong">{percent(result.correct, result.attempts)}% right</span>
          {" "}· {result.correct} of {result.attempts} first tries
          {hard && <span className="lec-warn lec-gap">Go over again</span>}
          {few && <span className="lec-gap">(few answers yet)</span>}
        </p>
      </div>
      <Bar value={percent(result.correct, result.attempts)} />
    </li>
  );
}

/** A plain bar; the numbers beside it carry the meaning, so it is hidden from screen readers. */
function Bar({ value, back }: { value: number; back?: number }) {
  return (
    <div className="lec-bar" aria-hidden="true">
      {back !== undefined && <div className="lec-bar-back" style={{ width: `${back}%` }} />}
      <div className="lec-bar-fill" style={{ width: `${value}%` }} />
    </div>
  );
}
