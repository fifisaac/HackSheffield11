/**
 * Live check-in polls, student side (C7). Uses only the login cookie, never who the student is,
 * so it works the same for a demo login or a guest who joined by QR code.
 * The answer key never reaches this browser: the server marks the answer.
 */
import sampleAnswer from "../../../contracts/samples/poll_answer_out.json";
import sampleFeedback from "../../../contracts/samples/poll_feedback.json";
import samplePoll from "../../../contracts/samples/student_poll.json";
import type { Feedback, PollAnswerOut, StudentPoll } from "../shared/contracts";

/** A reply the screen can act on: the status matters (409 = closed or already answered). */
export class PollError extends Error {
  constructor(public status: number, public detail: string) {
    super(`${status} ${detail}`);
  }
}

// ---------- The server's clock ----------
// The countdown uses the poll's closing time from the server. A phone whose clock is a few
// seconds out would show the wrong time left, so every reply's Date header corrects for it.
let offsetMs = 0;

/** Now, by the server's clock. */
export const serverNow = () => Date.now() + offsetMs;

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const sent = Date.now();
  const headers = new Headers(init?.headers);
  if (typeof init?.body === "string") headers.set("Content-Type", "application/json");
  const response = await fetch(`/api${path}`, { ...init, headers, credentials: "same-origin" });
  const received = Date.now();
  const date = Date.parse(response.headers.get("Date") ?? "");
  // The header is in whole seconds, so only correct a clear difference.
  if (!Number.isNaN(date) && received - sent < 2000) {
    const measured = date + 500 - (sent + received) / 2;
    if (Math.abs(measured) > 1500) offsetMs = measured;
    else offsetMs = 0;
  }
  const text = await response.text();
  if (!response.ok) {
    let detail = response.statusText;
    try {
      detail = (JSON.parse(text) as { detail?: string }).detail ?? detail;
    } catch {
      // Not JSON.
    }
    throw new PollError(response.status, detail);
  }
  return (text ? JSON.parse(text) : undefined) as T;
}

const id = encodeURIComponent;

// ---------- Sample mode (no backend): one made-up poll a few seconds after the page opens ----------

const SAMPLE_DELAY_MS = 4000;
const SAMPLE_SECONDS = 20;
let sampleOpenedAt: number | null = null;

function samplePollNow(): StudentPoll | null {
  sampleOpenedAt ??= Date.now();
  const opensAt = sampleOpenedAt + SAMPLE_DELAY_MS;
  if (Date.now() < opensAt) return null;
  const closes = new Date(opensAt + SAMPLE_SECONDS * 1000).toISOString();
  return { ...(samplePoll as StudentPoll), closes_at: closes };
}

// ---------- Calls ----------

export async function getPoll(lectureId: string, sample: boolean): Promise<StudentPoll | null> {
  if (sample) return samplePollNow();
  return call<StudentPoll | null>(`/student/lectures/${id(lectureId)}/poll`);
}

export async function answerPoll(pollId: string, response: string, sample: boolean): Promise<PollAnswerOut> {
  if (sample) {
    // Sample data only: the sample reply says which option is right.
    const reply = sampleAnswer as PollAnswerOut;
    return { ...reply, correct: response === reply.answer };
  }
  return call<PollAnswerOut>(`/student/polls/${id(pollId)}/answer`, { method: "POST", body: JSON.stringify({ response }) });
}

export async function getWhy(pollId: string, sample: boolean): Promise<Feedback> {
  if (sample) return sampleFeedback as Feedback;
  return call<Feedback>(`/student/polls/${id(pollId)}/why`);
}

export async function sendConfused(pollId: string, sample: boolean): Promise<void> {
  if (sample) return;
  await call(`/student/polls/${id(pollId)}/confused`, { method: "POST" });
}

// ---------- What this student already did, for this browser tab ----------
// So a reload does not show a poll again that was answered or put aside.

// answered: the reply, or null when the server said "already answered" (for example on another tab).
type Memory = { answered: Record<string, PollAnswerOut | null>; dismissed: string[] };

const memoryKey = (who: string) => `student-polls:${who}`;

export function readMemory(who: string): Memory {
  try {
    const raw = sessionStorage.getItem(memoryKey(who));
    const parsed = raw ? (JSON.parse(raw) as Memory) : null;
    return { answered: parsed?.answered ?? {}, dismissed: parsed?.dismissed ?? [] };
  } catch {
    return { answered: {}, dismissed: [] };
  }
}

export function writeMemory(who: string, memory: Memory) {
  try {
    // Keep it small: the last 50 polls are plenty for one lecture.
    const answered = Object.fromEntries(Object.entries(memory.answered).slice(-50));
    sessionStorage.setItem(memoryKey(who), JSON.stringify({ answered, dismissed: memory.dismissed.slice(-50) }));
  } catch {
    // Storage blocked: still works for this visit.
  }
}

/** Polls whose time ran out before this student answered; answerable until the lecture ends. */
export async function getMissed(lectureId: string, sample: boolean): Promise<StudentPoll[]> {
  if (sample) return [];
  return call<StudentPoll[]>(`/student/lectures/${id(lectureId)}/missed`);
}
