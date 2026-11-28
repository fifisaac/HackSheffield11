import sampleFacts from "../../../contracts/samples/facts.json";
import sampleGames from "../../../contracts/samples/games.json";
import { USE_SAMPLES } from "../login/auth";
import { api } from "../shared/api";
import type { AnswerOut, Fact, Game, Source } from "../shared/contracts";

export async function loadGames(lectureId: string): Promise<Game[]> {
  // The sample games start released. Start them hidden so release can be tried.
  if (USE_SAMPLES) return (sampleGames as unknown as Game[]).map((g) => ({ ...g, lecture_id: lectureId, released: false }));
  return api<Game[]>(`/lectures/${lectureId}/games`);
}

export async function loadSources(lectureId: string): Promise<Map<string, Source>> {
  const facts = USE_SAMPLES ? (sampleFacts as Fact[]) : await api<Fact[]>(`/lectures/${lectureId}/facts`);
  return new Map(facts.map((f) => [f.id, f.source]));
}

export async function setReleased(game: Game, released: boolean): Promise<Game> {
  if (USE_SAMPLES) return { ...game, released };
  return api<Game>(`/games/${game.game_id}`, { method: "PATCH", body: JSON.stringify({ released }) });
}

// Same rules as the server (backend/models.py): typed answers get 3 tries, items with options get 1.
const TYPED_TRIES = 3;
const CHOICE_TRIES = 1;

/**
 * Marks a preview answer in the browser. Only the lecturer's screen has the key,
 * and nothing is stored, so previews never count towards the class results.
 */
export function markPreview(
  game: Game,
  itemId: string,
  response: string,
  triesUsed: number,
  sources: Map<string, Source>,
): AnswerOut {
  const item = game.items.find((i) => i.id === itemId);
  const key = game.key[itemId];
  if (!item || !key) throw new Error("Unknown item");
  const allowed = item.options.length ? CHOICE_TRIES : TYPED_TRIES;
  const correct = response.trim().toLowerCase() === key.response.trim().toLowerCase();
  const tries_left = correct ? 0 : Math.max(0, allowed - triesUsed - 1);
  const finished = correct || tries_left === 0;
  const source = sources.get(key.fact_id) ?? null;
  let hint: string | null = null;
  if (!finished && tries_left === 1) {
    const where = source?.kind === "slide" ? `See slide ${source.ref}.` : "The lecturer said this aloud.";
    hint = `Starts with ${key.response.trim().charAt(0).toUpperCase()}. ${where}`;
  }
  return {
    correct,
    tries_left,
    hint,
    answer: finished ? key.response : null,
    explanation: finished ? key.explanation : null,
    source: finished ? source : null,
  };
}
