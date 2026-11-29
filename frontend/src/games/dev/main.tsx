// DEV ONLY: plays any game from contracts/samples/ without a backend.
// Open http://localhost:5173/src/games/dev/index.html?type=odd_one_out
// It reads the sample answer key, which the real app never sends to the browser.
// Not part of the build: vite only builds frontend/index.html.
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import facts from "../../../../contracts/samples/facts.json";
import games from "../../../../contracts/samples/games.json";
import type { AnswerOut, Fact, Game, GameType, ItemProgress } from "../../shared/contracts";
import { GAMES } from "..";
import { StreakBadge, useStreak } from "../streak";
import "../../index.css";

const TYPED_TRIES = 3;
const CHOICE_TRIES = 2;

function useSampleServer(game: Game) {
  const [progress, setProgress] = useState<ItemProgress[]>([]);

  async function onAnswer(itemId: string, response: string): Promise<AnswerOut> {
    const item = game.items.find((i) => i.id === itemId);
    const key = game.key[itemId];
    if (!item || !key) throw new Error("404 Item not found");
    const previous = progress.find((p) => p.item_id === itemId);
    if (previous && previous.result.tries_left === 0) throw new Error("409 Already finished");

    const allowed = item.options.length === 0 ? TYPED_TRIES : item.options.length > 2 ? CHOICE_TRIES : 1;
    const used = (previous ? allowed - previous.result.tries_left : 0) + 1;
    const correct = response.trim().toLowerCase() === key.response.trim().toLowerCase();
    const finished = correct || used >= allowed;
    const fact = (facts as unknown as Fact[]).find((f) => f.id === key.fact_id);
    const where = fact?.source.kind === "slide" ? `See slide ${fact.source.ref}.` : "The lecturer said this.";

    const result: AnswerOut = {
      correct,
      tries_left: finished ? 0 : allowed - used,
      hint: !finished && used === 2 ? `Starts with ${key.response[0].toUpperCase()}. ${where}` : null,
      answer: finished ? key.response : null,
      explanation: finished ? key.explanation : null,
      source: finished ? (fact?.source ?? null) : null,
    };
    await new Promise((r) => setTimeout(r, 250)); // feel a little like a network call
    setProgress((prev) => [...prev.filter((p) => p.item_id !== itemId), { item_id: itemId, last_response: response, result }]);
    return result;
  }

  return { progress, onAnswer, reset: () => setProgress([]) };
}

function Preview() {
  const type = (new URLSearchParams(location.search).get("type") ?? "odd_one_out") as GameType;
  const game = (games as unknown as Game[]).find((g) => g.type === type);
  if (!game) return <p>No sample game of type “{type}”.</p>;
  return <Play game={game} />;
}

function Play({ game }: { game: Game }) {
  const { progress, onAnswer: answer, reset } = useSampleServer(game);
  const { streak, record } = useStreak();
  const onAnswer = async (itemId: string, response: string) => {
    const result = await answer(itemId, response);
    record(result);
    return result;
  };
  const [round, setRound] = useState(0);
  const Game = GAMES[game.type];
  // Hand the game only the student fields, as the server would.
  const studentGame = { game_id: game.game_id, type: game.type, title: game.title, items: game.items };
  return (
    <main className="mx-auto max-w-sm p-4 text-sm text-slate-700">
      <nav className="mb-3 flex gap-3 text-xs text-slate-500">
        {(Object.keys(GAMES) as GameType[]).map((t) => (
          <a key={t} href={`?type=${t}`} className={t === game.type ? "font-semibold text-slate-900" : "underline"}>
            {t}
          </a>
        ))}
        <button
          type="button"
          className="ml-auto underline"
          onClick={() => {
            reset();
            setRound(round + 1);
          }}
        >
          Reset
        </button>
      </nav>
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-4 flex items-center justify-between gap-2">
          <h1 className="font-semibold text-slate-900">{game.title}</h1>
          <StreakBadge streak={streak} />
        </div>
        <Game key={round} game={studentGame} progress={progress} onAnswer={onAnswer} />
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
);
