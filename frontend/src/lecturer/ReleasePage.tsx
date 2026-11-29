import PaperCrossword from "./PaperCrossword";
import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { GAMES } from "../games";
import { USE_SAMPLES } from "../login/auth";
import type { Game, GameType, ItemProgress, Source, StudentGame } from "../shared/contracts";
import { loadBuildNotes, loadGames, loadSources, markPreview, setReleased } from "./games";
import { withRetry } from "./lectures";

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
    <section className="space-y-4">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">Preview and release games</h1>
        <p>Students only see a game once you release it. Try each one first; your answers are not counted.</p>
        {USE_SAMPLES && <p className="text-sm text-gray-600">Sample mode: changes are not saved.</p>}
      </header>

      <p aria-live="polite">{released} of {games.length} released to students</p>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {games.length === 0 && notes.length === 0 && <p>No games were built. Check that you approved enough facts.</p>}
      {notes.length > 0 && (
        <div className="rounded-lg border border-amber-600 bg-amber-50 p-3 text-amber-950">
          <p className="font-semibold">{games.length === 0 ? "No games were built" : "Not every game could be built"}</p>
          <ul className="mt-1 list-disc pl-5 text-sm">
            {notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
          <p className="mt-1 text-sm">Approve more facts of that kind, then build again from the approval screen.</p>
        </div>
      )}

      <ul className="space-y-3">
        {games.map((game) => (
          <li key={game.game_id} className={`rounded-lg border-2 p-3 ${game.released ? "border-green-700" : "border-gray-400"}`}>
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{game.title}</p>
                <p className="text-sm text-gray-600">{LABELS[game.type]} · {game.items.length} questions</p>
              </div>
              <span className={`rounded px-2 py-0.5 text-sm ${game.released ? "bg-green-100 text-green-900" : "bg-gray-100"}`}>
                {game.released ? "Students can play" : "Hidden from students"}
              </span>
              <button className="rounded border border-gray-500 px-3 py-1"
                aria-expanded={previewing === game.game_id}
                onClick={() => setPreviewing(previewing === game.game_id ? null : game.game_id)}>
                {previewing === game.game_id ? "Close preview" : "Preview"}
              </button>
              <button className={`rounded px-3 py-1 disabled:opacity-40 ${game.released ? "border border-red-700 text-red-800" : "bg-green-800 text-white"}`}
                disabled={saving === game.game_id} onClick={() => toggle(game)}>
                {game.released ? "Hide" : "Release"}
              </button>
            </div>
            {previewing === game.game_id && <Preview game={game} sources={sources} />}
            {previewing === game.game_id && game.type === "crossword" && <PaperCrossword game={game} />}
          </li>
        ))}
      </ul>

      <Link className="inline-block underline" to={`/lecturer/lectures/${lectureId}/dashboard?tab=results`}>See how the class is doing</Link>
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
    <div className="mt-3 rounded border border-dashed border-gray-400 p-3">
      <div className="mb-2 flex items-center justify-between text-sm text-gray-600">
        <span>Preview: not counted</span>
        <button className="underline" onClick={restart}>Start again</button>
      </div>
      <div className="max-w-sm">
        <Play key={round} game={studentView} progress={progress} onAnswer={onAnswer} />
      </div>
    </div>
  );
}
