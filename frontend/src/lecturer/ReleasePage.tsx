import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { GAMES } from "../games";
import { USE_SAMPLES } from "../login/auth";
import type { Game, GameType, ItemProgress, Source, StudentGame } from "../shared/contracts";
import { loadBuildNotes, loadGames, loadSources, markPreview, setReleased } from "./games";
import { withRetry } from "./lectures";
import "./lecturer.css";

const LABELS: Record<GameType, string> = {
  crossword: "Crossword",
  odd_one_out: "Odd one out",
  sequence: "Put in order",
  true_false: "True or false",
};

export default function ReleasePage() {
  const { lectureId = "" } = useParams();
  const [games, setGames] = useState<Game[] | null>(null);
  const [sources, setSources] = useState<Map<string, Source>>(new Map());
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notes, setNotes] = useState<string[]>([]);

  useEffect(() => {
    let current = true;
    withRetry(() => loadGames(lectureId)).then(
      (loaded) => { if (current) { setGames(loaded); setError(""); } },
      () => { if (current) setError("Could not load the games. Reload the page to try again."); },
    );
    withRetry(() => loadSources(lectureId)).then((s) => { if (current) setSources(s); }, () => undefined);
    loadBuildNotes(lectureId).then((n) => { if (current) setNotes(n); });
    return () => { current = false; };
  }, [lectureId]);

  async function toggle(game: Game) {
    setSaving(game.game_id);
    setError("");
    try {
      const saved = await setReleased(game, !game.released);
      setGames((all) => all && all.map((g) => (g.game_id === saved.game_id ? saved : g)));
    } catch {
      setError(`“${game.title}” was not changed. Try again.`);
    }
    setSaving(null);
  }

  if (!games) return <p role={error ? "alert" : undefined}>{error || "Loading games..."}</p>;

  const released = games.filter((g) => g.released).length;

  return (
    <section>
      <header>
        <h1 className="page-title">Preview and release games</h1>
        <p>Students only see a game once you release it. Try each one first; your answers are not counted.</p>
        {USE_SAMPLES && <p className="note">Sample mode: changes are not saved.</p>}
      </header>

      <p className="section" aria-live="polite">{released} of {games.length} released to students</p>
      {error && <p role="alert" className="error">{error}</p>}
      {games.length === 0 && notes.length === 0 && <p>No games were built. Check that you approved enough facts.</p>}
      {notes.length > 0 && (
        <div className="lec-notice">
          <p className="lec-strong">{games.length === 0 ? "No games were built" : "Not every game could be built"}</p>
          <ul className="lec-bulleted">
            {notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
          <p className="note">Approve more facts of that kind, then build again from the approval screen.</p>
        </div>
      )}

      <ul className="lec-ruled">
        {games.map((game) => (
          <li key={game.game_id}>
            <div className="lec-row">
              <div className="lec-main">
                <p className="lec-strong">{game.title}</p>
                <p className="note">{LABELS[game.type]} · {game.items.length} questions</p>
              </div>
              <span className={game.released ? "lec-good" : "note"}>
                {game.released ? "Students can play" : "Hidden from students"}
              </span>
              <span className="links">
              <button className="focus-ring"
                aria-expanded={previewing === game.game_id}
                onClick={() => setPreviewing(previewing === game.game_id ? null : game.game_id)}>
                {previewing === game.game_id ? "Close preview" : "Preview"}
              </button>
              <button className={game.released ? "focus-ring lec-danger" : "focus-ring"}
                disabled={saving === game.game_id} onClick={() => toggle(game)}>
                {game.released ? "Hide" : "Release"}
              </button>
              </span>
            </div>
            {previewing === game.game_id && <Preview game={game} sources={sources} />}
          </li>
        ))}
      </ul>

      <Link className="textlink focus-ring lec-foot" to={`/lecturer/lectures/${lectureId}/dashboard`}>See how the class is doing</Link>
    </section>
  );
}

/** Plays the game exactly as a student would see it, marked in the browser and never stored. */
function Preview({ game, sources }: { game: Game; sources: Map<string, Source> }) {
  const [progress, setProgress] = useState<ItemProgress[]>([]);
  const [round, setRound] = useState(0);
  const tries = useRef(new Map<string, number>());
  const Play = GAMES[game.type];
  // Leave the key out, so the game gets exactly what a student's browser gets.
  const studentView: StudentGame = { game_id: game.game_id, type: game.type, title: game.title, items: game.items };

  async function onAnswer(itemId: string, response: string) {
    const used = tries.current.get(itemId) ?? 0;
    const result = markPreview(game, itemId, response, used, sources);
    tries.current.set(itemId, used + 1);
    setProgress((prev) => [...prev.filter((p) => p.item_id !== itemId), { item_id: itemId, last_response: response, result }]);
    return result;
  }

  function restart() {
    tries.current.clear();
    setProgress([]);
    setRound((r) => r + 1);
  }

  return (
    <div className="lec-preview">
      <div className="lec-row note">
        <span>Preview: not counted</span>
        <button className="textlink focus-ring lec-end" onClick={restart}>Start again</button>
      </div>
      <div className="lec-play">
        <Play key={round} game={studentView} progress={progress} onAnswer={onAnswer} />
      </div>
    </div>
  );
}
