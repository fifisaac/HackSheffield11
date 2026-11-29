import sampleFacts from "../../../contracts/samples/facts.json";
import sampleGames from "../../../contracts/samples/games.json";
import { USE_SAMPLES } from "../login/auth";
import { api } from "../shared/api";
import type { AnswerOut, Event as PipelineEvent, Fact, Game, Source } from "../shared/contracts";

export async function loadGames(lectureId: string): Promise<Game[]> {
  // The sample games start released. Start them hidden so release can be tried.
  if (USE_SAMPLES) return (sampleGames as unknown as Game[]).map((g) => ({ ...g, lecture_id: lectureId, released: false }));
  return api<Game[]>(`/lectures/${lectureId}/games`);
}

export async function loadSources(lectureId: string): Promise<Map<string, Source>> {
  const facts = USE_SAMPLES ? (sampleFacts as Fact[]) : await api<Fact[]>(`/lectures/${lectureId}/facts`);
  return new Map(facts.map((f) => [f.id, f.source]));
}

/**
 * Why games were left out of the latest build, from the lecture's log: the router's
 * "Skipped crossword: needs 5 definitions ..." and any builder failures. The log stream
 * closes by itself once a lecture is ready; a timeout stops it waiting otherwise.
 */
export function loadBuildNotes(lectureId: string): Promise<string[]> {
  if (USE_SAMPLES) return Promise.resolve([]);
  return new Promise((resolve) => {
    const events: PipelineEvent[] = [];
    const source = new EventSource(`/api/lectures/${lectureId}/events`);
    const finish = () => {
      source.close();
      window.clearTimeout(timer);
      resolve(buildNotes(events));
    };
    const timer = window.setTimeout(finish, 4000);
    source.onmessage = (message) => events.push(JSON.parse(message.data) as PipelineEvent);
    source.onerror = finish; // the stream ends after the last event
  });
}

/** Why games were left out of the latest build, in the lecturer's words. */
export function buildNotes(events: PipelineEvent[]): string[] {
  let start = -1; // the latest build only: a rebuild logs its own skips
  events.forEach((e, i) => { if (e.agent === "system" && e.message.startsWith("Building games")) start = i; });
  const byEye = events.filter((e) => e.agent === "parser" && e.message.startsWith("Check by eye:")).slice(-1).map((e) => e.message);
  if (start < 0) return byEye;
  return byEye.concat(events
    .slice(start + 1)
    .filter((e) =>
      (e.agent === "router" && e.message.startsWith("Skipped ")) ||
      (e.agent === "builder" && /^(Could not build|Dropped) /.test(e.message)))
    .map((e) => e.message.replace(/^Skipped ([^:]+): /, (_, game: string) => `No ${game}: `)));
}

export async function setReleased(game: Game, released: boolean): Promise<Game> {
  if (USE_SAMPLES) return { ...game, released };
  return api<Game>(`/games/${game.game_id}`, { method: "PATCH", body: JSON.stringify({ released }) });
}

// Same rules as the server (backend/models.py): typed answers get 3 tries, items with options get 1.
const TYPED_TRIES = 3;
const CHOICE_TRIES = 2;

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
  const allowed = item.options.length === 0 ? TYPED_TRIES : item.options.length > 2 ? CHOICE_TRIES : 1;
  const correct = response.trim().toLowerCase() === key.response.trim().toLowerCase();
  const tries_left = correct ? 0 : Math.max(0, allowed - triesUsed - 1);
  const finished = correct || tries_left === 0;
  const source = sources.get(key.fact_id) ?? null;
  let hint: string | null = null;
  if (!finished && (item.options.length > 0 || tries_left === 1)) {
    const where = source?.kind === "slide" ? `See slide ${source.ref}.` : "The lecturer said this aloud.";
    hint = item.options.length > 0 ? where : `Starts with ${key.response.trim().charAt(0).toUpperCase()}. ${where}`;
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
