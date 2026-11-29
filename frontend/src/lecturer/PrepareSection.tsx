import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { USE_SAMPLES } from "../login/auth";
import type { Event as PipelineEvent, Fact, Lecture } from "../shared/contracts";
import { buildGames, decideFact, loadMaterial } from "./facts";
import { buildNotes, loadGames } from "./games";
import { watchProgress } from "./lectures";
import { loadQuestions } from "./live";
import { readProgress, readyLine, type Step } from "./progress";
import { Appear, Badge, Card, Eyebrow, primaryButton, quietButton, secondaryButton, Spinner } from "./ui";

type Counts = { questions: number; games: number; leftOut: number; hidden: number };

export default function PrepareSection({ lecture, onStage, onGoLive }: {
  lecture: Lecture; onStage: (stage: Lecture["stage"]) => void; onGoLive: () => void;
}) {
  const lectureId = lecture.id;
  const [events, setEvents] = useState<PipelineEvent[]>([]);
  const [connection, setConnection] = useState<"open" | "retrying" | "lost">("open");
  const [watch, setWatch] = useState(0); // bumped to read the log again after a build
  const [counts, setCounts] = useState<Counts | null>(null);
  const [busy, setBusy] = useState<"finish" | "rebuild" | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setEvents([]);
    setConnection("open");
    return watchProgress(lectureId, (e) => setEvents((all) => [...all, e]), setConnection);
  }, [lectureId, watch]);

  const stage = events.at(-1)?.stage ?? lecture.stage;
  useEffect(() => {
    if (stage !== lecture.stage) onStage(stage);
  }, [stage, lecture.stage, onStage]);

  const loadCounts = useCallback(async () => {
    try {
      const [questions, games, material] = await Promise.all([
        loadQuestions(lectureId).catch(() => []),
        loadGames(lectureId),
        loadMaterial(lectureId),
      ]);
      const facts = material.facts;
      setCounts({
        questions: questions.length,
        games: games.length,
        leftOut: facts.filter((f) => f.approval === "pending").length,
        hidden: facts.filter((f) => f.approval === "rejected").length,
      });
    } catch {
      setCounts(null);
    }
  }, [lectureId]);

  useEffect(() => {
    if (stage === "ready" || stage === "awaiting_approval") loadCounts();
  }, [stage, loadCounts]);

  /** Older lectures, uploaded before facts were approved automatically: one click finishes them. */
  async function finishPreparing() {
    setBusy("finish");
    setError("");
    try {
      const { facts } = await loadMaterial(lectureId);
      const passed = facts.filter((f: Fact) => f.approval === "pending" && f.review?.verdict === "pass");
      await Promise.all(passed.map((f) => decideFact(f, "approved")));
      await buildGames(lectureId);
      onStage("ready");
      setWatch((w) => w + 1);
      await loadCounts();
    } catch {
      setError("That did not finish. Try again, or open Review facts to check them yourself.");
    }
    setBusy(null);
  }

  async function rebuild() {
    setBusy("rebuild");
    setError("");
    try {
      await buildGames(lectureId);
      setWatch((w) => w + 1);
      await loadCounts();
    } catch {
      setError("The games could not be rebuilt. Check that at least one fact is in use, then try again.");
    }
    setBusy(null);
  }

  const steps = readProgress(events, stage);
  const working = !["ready", "failed", "awaiting_approval"].includes(stage);
  const summary = [...events].reverse().find((e) => e.agent === "system" && / ready$/.test(e.message))?.message;
  const notes = buildNotes(events);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="space-y-4">
        {working && (
          <Card tone="indigo">
            <div className="flex items-center gap-3">
              <Spinner className="h-6 w-6" />
              <div>
                <Eyebrow tone="indigo">Preparing your lecture</Eyebrow>
                <p className="text-lg font-semibold text-slate-900" aria-live="polite">
                  {steps.find((s) => s.state === "working")?.label ?? "Working"}…
                </p>
              </div>
            </div>
            <p className="mt-3 text-sm text-slate-600">
              This usually takes a minute or two. You can leave this page; it carries on without you.
            </p>
          </Card>
        )}

        {stage === "ready" && (
          <Appear kind="slide" motionKey={summary ?? "ready"}>
            <Card tone="green">
              <div className="flex items-start gap-4">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-emerald-600 text-white shadow-sm" aria-hidden>
                  <svg viewBox="0 0 20 20" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4.5 10.5l3.5 3.5 7.5-8" />
                  </svg>
                </span>
                <div className="min-w-0 flex-1">
                  <Eyebrow tone="green">Ready</Eyebrow>
                  <p className="text-2xl font-semibold text-slate-900 sm:text-3xl" aria-live="polite">
                    {counts ? readyLine(counts.questions, counts.games) : summary ?? "Ready"}
                  </p>
                  <p className="mt-1 text-sm text-slate-600">
                    Every fact was checked against your slides. Games stay hidden from students until you launch them.
                  </p>
                </div>
              </div>
              <div className="mt-5 flex flex-wrap items-center gap-2">
                <button type="button" className={`${primaryButton} px-5 py-2 text-base`} onClick={onGoLive}>Go live</button>
                <Link className={secondaryButton} to={`/lecturer/lectures/${lectureId}/approve`}>Review facts</Link>
                <Link className={secondaryButton} to={`/lecturer/lectures/${lectureId}/release`}>Preview games</Link>
                <span className="text-xs text-slate-500">Both optional</span>
              </div>
            </Card>
          </Appear>
        )}

        {stage === "awaiting_approval" && (
          <Card tone="amber">
            <Eyebrow tone="amber">One click left</Eyebrow>
            <p className="mt-1 text-lg font-semibold text-slate-900">This lecture was uploaded before facts were checked automatically.</p>
            <p className="mt-1 text-sm text-slate-700">Finish preparing uses every fact that passed both checks and builds the games.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className={primaryButton} disabled={busy !== null} onClick={finishPreparing}>
                {busy === "finish" ? <><Spinner className="h-4 w-4 text-white" /> Finishing…</> : "Finish preparing"}
              </button>
              <Link className={secondaryButton} to={`/lecturer/lectures/${lectureId}/approve`}>Review facts first</Link>
            </div>
          </Card>
        )}

        {stage === "failed" && (
          <Card tone="red">
            <Eyebrow tone="red">Could not prepare this lecture</Eyebrow>
            <p className="mt-1 text-slate-800">{steps.find((s) => s.state === "failed")?.detail ?? "Something went wrong."}</p>
            <Link className={`${primaryButton} mt-4`} to="/lecturer">Upload again</Link>
          </Card>
        )}

        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-900">{error}</p>}
        {connection !== "open" && working && (
          <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
            {connection === "retrying" ? "Connection lost. Reconnecting…" : "Progress updates stopped. Reload the page."}
          </p>
        )}
        {USE_SAMPLES && <p className="text-xs text-slate-500">Sample mode: the progress is made up.</p>}
      </div>

      <div className="space-y-4">
        <Card>
          <Eyebrow>What happened</Eyebrow>
          <ol className="mt-3 space-y-3">
            {steps.map((s) => <StepRow key={s.id} step={s} />)}
          </ol>
        </Card>

        {stage === "ready" && counts && (
          <Card>
            <Eyebrow>Good to know</Eyebrow>
            <ul className="mt-2 space-y-1.5 text-sm text-slate-600">
              {counts.leftOut > 0 && <li>{counts.leftOut} fact{counts.leftOut === 1 ? " was" : "s were"} left out: the checker was unsure, or the quote was not on a slide.</li>}
              {counts.hidden > 0 && <li>You hid {counts.hidden} fact{counts.hidden === 1 ? "" : "s"}.</li>}
              {notes.map((n) => <li key={n}>{n}</li>)}
              {counts.leftOut === 0 && counts.hidden === 0 && notes.length === 0 && <li>Every fact passed, and every game type could be built.</li>}
            </ul>
            <button type="button" className={`${quietButton} mt-3`} disabled={busy !== null} onClick={rebuild}>
              {busy === "rebuild" ? "Rebuilding…" : counts.games === 0 ? "Try building the games again" : "Changed some facts? Rebuild the games"}
            </button>
          </Card>
        )}
      </div>
    </div>
  );
}

function StepRow({ step }: { step: Step }) {
  const icon = {
    done: <span className="grid h-6 w-6 place-items-center rounded-full bg-emerald-100 text-emerald-700" aria-hidden>✓</span>,
    working: <span className="grid h-6 w-6 place-items-center" aria-hidden><Spinner className="h-5 w-5" /></span>,
    waiting: <span className="grid h-6 w-6 place-items-center" aria-hidden><span className="h-2 w-2 rounded-full bg-slate-300" /></span>,
    failed: <span className="grid h-6 w-6 place-items-center rounded-full bg-rose-100 font-bold text-rose-700" aria-hidden>!</span>,
    skipped: <span className="grid h-6 w-6 place-items-center rounded-full bg-slate-100 text-slate-400" aria-hidden>–</span>,
  }[step.state];
  const said = { done: "done", working: "in progress", waiting: "not started", failed: "failed", skipped: "skipped" }[step.state];
  return (
    <li className="flex items-start gap-3" aria-current={step.state === "working" ? "step" : undefined}>
      {icon}
      <div className="min-w-0 flex-1">
        <p className={`text-sm ${step.state === "working" ? "font-semibold text-slate-900" : step.state === "waiting" ? "text-slate-400" : "text-slate-700"}`}>
          {step.label}<span className="sr-only"> ({said})</span>
        </p>
        {step.detail && <p className={`text-xs ${step.state === "failed" ? "text-rose-700" : "text-slate-500"}`}>{step.detail}</p>}
      </div>
      {step.state === "done" && <Badge tone="green">Done</Badge>}
    </li>
  );
}
