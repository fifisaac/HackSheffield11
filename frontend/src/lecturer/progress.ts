/**
 * The preparation log (Event[] from /events) in plain words for the Prepare tab: five steps,
 * each waiting, working, done or failed, with one short detail line.
 */
import type { Event as PipelineEvent, Stage } from "../shared/contracts";

export type StepState = "waiting" | "working" | "done" | "failed" | "skipped";
export type Step = { id: string; label: string; state: StepState; detail: string };

const LABELS = [
  ["read", "Reading your slides"],
  ["facts", "Finding the key facts"],
  ["check", "Checking every fact against your slides"],
  ["questions", "Writing check-in questions"],
  ["games", "Building games"],
] as const;

type StepId = (typeof LABELS)[number][0];

const n = (text: string, re: RegExp) => Number(re.exec(text)?.[1] ?? NaN);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Which step an event finishes, and what to say about it. */
function reading(e: PipelineEvent): { step: StepId; detail: string; failed?: boolean } | null {
  const m = e.message;
  if (e.agent === "parser" && m.startsWith("Read ")) return { step: "read", detail: `Read ${plural(n(m, /Read (\d+)/), "slide")}` };
  if (e.agent === "extractor" && m.startsWith("Found ")) {
    const found = n(m, /Found (\d+)/);
    return { step: "facts", detail: `Found ${plural(found, "possible fact")}` };
  }
  if (e.agent === "system" && m.startsWith("Approved ")) {
    const kept = n(m, /Approved (\d+)/);
    const out = n(m, /left out (\d+)/);
    return { step: "check", detail: `${plural(kept, "fact")} passed${out ? `, ${out} left out` : ""}` };
  }
  if (e.agent === "question_prep" && m.startsWith("Prepared ")) {
    return { step: "questions", detail: `Wrote ${plural(n(m, /Prepared (\d+)/), "question")}` };
  }
  if (e.agent === "question_prep" && m.startsWith("Check-in questions not prepared")) {
    return { step: "questions", detail: "No check-in questions this time", failed: true };
  }
  if (e.agent === "builder" && /new games? ready/.test(m)) {
    return { step: "games", detail: `Built ${plural(n(m, /^(\d+)/), "game")}` };
  }
  if (e.agent === "system" && m.startsWith("No games:")) return { step: "games", detail: "No games: not enough checked facts", failed: true };
  if (m.startsWith("Building failed")) return { step: "games", detail: "Building the games failed", failed: true };
  return null;
}

export function readProgress(events: PipelineEvent[], stage: Stage): Step[] {
  const found = new Map<StepId, { detail: string; failed?: boolean }>();
  for (const e of events) {
    const r = reading(e);
    if (r) found.set(r.step, r);
  }
  // A lecture uploaded before facts were approved automatically: checking finished without the
  // "Approved ..." line, and the games wait for the lecturer.
  if (!found.has("check") && events.some((e) => e.agent === "grounding")) found.set("check", { detail: "Checked" });
  const failed = stage === "failed";
  const finished = stage === "ready";
  let current = LABELS.findIndex(([id]) => !found.has(id));
  if (finished || current === -1) current = LABELS.length;
  return LABELS.map(([id, label], i) => {
    const hit = found.get(id);
    if (hit) return { id, label, state: hit.failed ? "skipped" : "done", detail: hit.detail };
    if (stage === "awaiting_approval" && id === "games") return { id, label, state: "waiting", detail: "Waiting for you: press Finish preparing" };
    if (finished) return { id, label, state: "skipped", detail: "" };
    if (i === current) return { id, label, state: failed ? "failed" : "working", detail: failed ? failureText(events) : "" };
    return { id, label, state: "waiting", detail: "" };
  });
}

function failureText(events: PipelineEvent[]): string {
  const last = [...events].reverse().find((e) => e.stage === "failed");
  if (!last) return "Something went wrong.";
  if (last.message.includes("restart")) return "The server restarted while this was running. Upload the slides again.";
  if (last.message.includes("no slides")) return "No slides with text were found. Export the slides as a PDF with selectable text.";
  if (last.message.includes("timed out")) return "This took too long. Try again in a minute.";
  return "Something went wrong. Upload the slides again.";
}

/** "64 questions and 4 games ready" */
export const readyLine = (questions: number, games: number) => `${plural(questions, "question")} and ${plural(games, "game")} ready`;

/** A PDF's file name as a lecture title: no extension, no "(2)" copies, tidy spaces. */
export function titleFromFile(name: string): string {
  return name
    .replace(/\.pdf$/i, "")
    .replace(/\s*\(\d+\)\s*$/, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
