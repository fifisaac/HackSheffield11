import sample from "../../../contracts/samples/lecture.json";
import { USE_SAMPLES } from "../login/auth";
import { api } from "../shared/api";
import type { Event as PipelineEvent, Lecture, Stage } from "../shared/contracts";

/**
 * Tries a load again after a short wait. A connection dropped just after leaving the
 * progress page should not show the lecturer an error when a second try would work.
 */
export async function withRetry<T>(load: () => Promise<T>, tries = 3, waitMs = 700): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await load();
    } catch (e) {
      if (attempt >= tries) throw e;
      await new Promise((r) => window.setTimeout(r, waitMs * attempt));
    }
  }
}

/** This lecturer's lectures, newest first. */
export async function listLectures(): Promise<Lecture[]> {
  if (USE_SAMPLES) return [{ id: sample.id, title: sample.title, stage: "ready" }];
  return api<Lecture[]>("/lectures");
}

export async function getLecture(lectureId: string): Promise<Lecture> {
  if (USE_SAMPLES) return { id: lectureId, title: sample.title, stage: "ready" };
  return api<Lecture>(`/lectures/${encodeURIComponent(lectureId)}`);
}

export async function renameLecture(lectureId: string, title: string): Promise<Lecture> {
  if (USE_SAMPLES) return { id: lectureId, title, stage: "ready" };
  return api<Lecture>(`/lectures/${encodeURIComponent(lectureId)}`, { method: "PATCH", body: JSON.stringify({ title }) });
}

export async function uploadLecture(file: File, title: string): Promise<Lecture> {
  if (USE_SAMPLES) return { id: sample.id, title, stage: "uploaded" };
  const body = new FormData();
  body.append("file", file);
  body.append("title", title);
  return api<Lecture>("/lectures", { method: "POST", body });
}

/** The stream is over once the lecture is ready or failed (or, for older lectures, waits for the lecturer). */
export const isLastStage = (stage: Stage) =>
  stage === "awaiting_approval" || stage === "ready" || stage === "failed";

const SAMPLE_STEPS: [Stage, PipelineEvent["agent"], string][] = [
  ["uploaded", "parser", "Read 4 slides"],
  ["extracting", "extractor", "Found 12 candidate facts"],
  ["reviewing", "reviewer", "Reviewed 12 facts: 10 pass, 1 flag, 1 reject"],
  ["reviewing", "grounding", "Checked every quote against its source"],
  ["reviewing", "system", "Approved 10 facts that passed both checks; left out 2"],
  ["reviewing", "question_prep", "Prepared 18 check-in questions: 16 pass, 2 borderline"],
  ["building", "system", "Building games from 10 approved facts"],
  ["ready", "builder", "4 new games ready to preview"],
  ["ready", "system", "18 questions and 4 games ready"],
];

/** Calls onEvent for each progress update. Returns a function that stops watching. */
export function watchProgress(
  lectureId: string,
  onEvent: (event: PipelineEvent) => void,
  onConnection: (state: "open" | "retrying" | "lost") => void,
): () => void {
  if (USE_SAMPLES) {
    const timers = SAMPLE_STEPS.map(([stage, agent, message], i) =>
      window.setTimeout(
        () => onEvent({ lecture_id: lectureId, stage, agent, message, at: new Date().toISOString() }),
        (i + 1) * 800,
      ),
    );
    return () => timers.forEach(window.clearTimeout);
  }

  // Expects one Event as JSON in each unnamed server-sent message.
  const source = new EventSource(`/api/lectures/${lectureId}/events`);
  source.onopen = () => onConnection("open");
  source.onmessage = (message) => {
    const event = JSON.parse(message.data) as PipelineEvent;
    onEvent(event);
    if (isLastStage(event.stage)) source.close();
  };
  source.onerror = () => onConnection(source.readyState === EventSource.CLOSED ? "lost" : "retrying");
  return () => source.close();
}
