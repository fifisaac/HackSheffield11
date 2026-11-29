import sampleAnswer from "../../../contracts/samples/answer_out.json";
import sampleLecture from "../../../contracts/samples/lecture.json";
import sampleProgress from "../../../contracts/samples/progress.json";
import sampleGames from "../../../contracts/samples/student_games.json";
import { api } from "../shared/api";
import type { AnswerIn, AnswerOut, ItemProgress, Lecture, PollRecap, StudentGame, StudentLecture, Slip } from "../shared/contracts";

// With no backend running (sample mode, or the server is down), fall back to contracts/samples/.
// `sample` tells the screen which one it got, so it can say so.
export type Loaded<T> = { data: T; sample: boolean };

// Only fall back when the backend is not there (network error or 5xx).
// A 4xx is a real answer, e.g. 401 means "log in", so it is passed on.
function backendMissing(error: unknown): boolean {
  const status = /^(\d{3}) /.exec(error instanceof Error ? error.message : "");
  return !status || Number(status[1]) >= 500;
}

export function needsLogin(error: unknown): boolean {
  return error instanceof Error && /^40[13] /.test(error.message);
}

async function withSample<T>(load: () => Promise<T>, sample: T): Promise<Loaded<T>> {
  try {
    return { data: await load(), sample: false };
  } catch (error) {
    if (!backendMissing(error)) throw error;
    return { data: sample, sample: true };
  }
}

export function getLectures(): Promise<Loaded<Lecture[]>> {
  return withSample(() => api<Lecture[]>("/student/lectures"), [sampleLecture as Lecture]);
}

export function getGames(lectureId: string): Promise<Loaded<StudentGame[]>> {
  return withSample(
    () => api<StudentGame[]>(`/student/lectures/${encodeURIComponent(lectureId)}/games`),
    sampleGames as StudentGame[],
  );
}

export function getProgress(gameId: string, sample: boolean): Promise<ItemProgress[]> {
  if (sample) {
    const ids = new Set((sampleGames as StudentGame[]).find((g) => g.game_id === gameId)?.items.map((i) => i.id));
    return Promise.resolve((sampleProgress as ItemProgress[]).filter((p) => ids.has(p.item_id)));
  }
  return api<ItemProgress[]>(`/student/games/${encodeURIComponent(gameId)}/progress`);
}

export async function openGame(gameId: string, sample: boolean): Promise<void> {
  if (sample) return;
  // Engagement only; never block the student on it.
  await api(`/student/games/${encodeURIComponent(gameId)}/open`, { method: "POST" }).catch(() => undefined);
}

// Sample mode has no answer key in the browser. It plays back the sample replies
// for 1st, 2nd and 3rd wrong tries, so the wrong-answer flow can be tried.
const sampleTries = new Map<string, number>();

export function answer(body: AnswerIn, sample: boolean): Promise<AnswerOut> {
  if (sample) {
    const replies = sampleAnswer as AnswerOut[];
    const key = `${body.game_id}/${body.item_id}`;
    const tries = sampleTries.get(key) ?? 0;
    sampleTries.set(key, tries + 1);
    return Promise.resolve(replies[Math.min(tries, replies.length - 1)]);
  }
  return api<AnswerOut>("/answers", { method: "POST", body: JSON.stringify(body) });
}

/** An item is finished when it was answered correctly or the answer was revealed. */
export function isFinished(p: ItemProgress): boolean {
  return p.result.correct || p.result.answer !== null || p.result.tries_left <= 0;
}

/** The lecture's title, and whether it is live or the lecturer has ended it. */
export function getStatus(lectureId: string): Promise<Loaded<StudentLecture>> {
  const sample: StudentLecture = { lecture_id: lectureId, title: (sampleLecture as Lecture).title, live: true, ended: false };
  return withSample(() => api<StudentLecture>(`/student/lectures/${encodeURIComponent(lectureId)}/status`), sample);
}

/** This student's own answered polls, newest first. Nothing about anyone else. */
export function getRecap(lectureId: string, sample: boolean): Promise<PollRecap[]> {
  if (sample) return Promise.resolve([]);
  return api<PollRecap[]>(`/student/lectures/${encodeURIComponent(lectureId)}/recap`);
}

export function getSlips(lectureId: string, sample: boolean): Promise<Slip[]> {
  if (sample) return Promise.resolve([]);
  return api<Slip[]>(`/student/lectures/${encodeURIComponent(lectureId)}/slips`);
}
