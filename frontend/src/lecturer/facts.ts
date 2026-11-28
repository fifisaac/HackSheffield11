import sampleFacts from "../../../contracts/samples/facts.json";
import sampleSlides from "../../../contracts/samples/slides.json";
import sampleTranscript from "../../../contracts/samples/transcript.json";
import { USE_SAMPLES } from "../login/auth";
import { api } from "../shared/api";
import type { Approval, Fact, Slide, TranscriptSegment } from "../shared/contracts";

export type Material = { facts: Fact[]; slides: Slide[]; transcript: TranscriptSegment[] };

export async function loadMaterial(lectureId: string): Promise<Material> {
  if (USE_SAMPLES) {
    // The sample facts are already approved. Reset them so the screen can be tried.
    const facts = (sampleFacts as Fact[]).map((f) => ({ ...f, lecture_id: lectureId, approval: "pending" as const, edited: false }));
    return { facts, slides: sampleSlides as Slide[], transcript: sampleTranscript as TranscriptSegment[] };
  }
  const [facts, slides, transcript] = await Promise.all([
    api<Fact[]>(`/lectures/${lectureId}/facts`),
    api<Slide[]>(`/lectures/${lectureId}/slides`),
    api<TranscriptSegment[]>(`/lectures/${lectureId}/transcript`),
  ]);
  return { facts, slides, transcript };
}

/** Saves the lecturer's decision, and their edit if there is one. */
export async function decideFact(fact: Fact, approval: Approval, data?: Fact["data"]): Promise<Fact> {
  if (USE_SAMPLES) {
    return { ...fact, approval, ...(data ? { data, edited: true } : {}) } as Fact;
  }
  return api<Fact>(`/facts/${fact.id}`, { method: "PATCH", body: JSON.stringify(data ? { approval, data } : { approval }) });
}

export async function buildGames(lectureId: string): Promise<void> {
  if (!USE_SAMPLES) await api(`/lectures/${lectureId}/build`, { method: "POST" });
}
