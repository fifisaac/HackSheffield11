import sampleDashboard from "../../../contracts/samples/dashboard.json";
import sampleFacts from "../../../contracts/samples/facts.json";
import sampleGames from "../../../contracts/samples/games.json";
import { USE_SAMPLES } from "../login/auth";
import { api } from "../shared/api";
import type { Dashboard, Fact, Game } from "../shared/contracts";

export type ClassResults = { dashboard: Dashboard; games: Game[]; facts: Fact[] };

/** Class totals, plus the games and facts they refer to so they can be named. No individual students. */
export async function loadClassResults(lectureId: string): Promise<ClassResults> {
  if (USE_SAMPLES) {
    return { dashboard: sampleDashboard as Dashboard, games: sampleGames as unknown as Game[], facts: sampleFacts as Fact[] };
  }
  const [dashboard, games, facts] = await Promise.all([
    api<Dashboard>(`/lectures/${lectureId}/dashboard`),
    api<Game[]>(`/lectures/${lectureId}/games`),
    api<Fact[]>(`/lectures/${lectureId}/facts`),
  ]);
  return { dashboard, games, facts };
}

/** A fact as the lecturer would recognise it in one line. */
export function describeFact(fact: Fact): { kind: string; text: string } {
  switch (fact.type) {
    case "definition":
      return { kind: "Definition", text: `${fact.data.term}: ${fact.data.meaning}` };
    case "claim":
      return { kind: fact.data.is_true ? "True statement" : "False statement", text: fact.data.statement };
    case "process":
      return { kind: "Order", text: fact.data.title };
    case "category":
      return { kind: "Groups", text: fact.data.title };
  }
}

export const sourceLabel = (fact: Fact) =>
  fact.source.kind === "slide" ? `Slide ${fact.source.ref}` : "Said in the lecture";
