import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ResultBox } from "../games/parts";
import { choiceClass, primaryButton, quietButton, secondaryButton } from "../games/ui";
import type { Feedback, PollAnswerOut, StudentPoll } from "../shared/contracts";
import { answerPoll, getPoll, getWhy, PollError, readMemory, sendConfused, serverNow, writeMemory } from "./poll";

// A live question from the lecturer slides up over whatever the student is doing (the game list
// or an open game, which stays as it was underneath). No sound. One tap answers.

const CHECK_MS = 2000; // how often to look for a new poll while the page is visible
const MAX_SECONDS = 120; // a poll never shows more time left than this
const TIME_UP_CLOSE_MS = 3500;

type Phase = "question" | "sending" | "result" | "closed";

const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function LivePoll({ lectureId, sample, who, onAnswered, onClosed }: {
  lectureId: string; sample: boolean; who: string; onAnswered?: () => void; onClosed?: () => void;
}) {
  const [poll, setPoll] = useState<StudentPoll | null>(null);
  const [phase, setPhase] = useState<Phase>("question");
  const [picked, setPicked] = useState<string | null>(null);
  const [result, setResult] = useState<PollAnswerOut | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(serverNow);
  const sheet = useRef<HTMLDivElement>(null);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  const returnFocus = useRef<HTMLElement | null>(null);
  const shownRef = useRef<{ poll: StudentPoll | null; phase: Phase }>({ poll: null, phase: "question" });
  shownRef.current = { poll, phase };

  /** Slides the sheet away, then forgets the poll and puts focus back where the student was. */
  const close = useCallback(() => {
    const el = sheet.current;
    const finish = () => {
      onClosedRef.current?.();
      setPoll(null);
      setResult(null);
      setPicked(null);
      setError("");
      const back = returnFocus.current;
      if (back && document.contains(back)) back.focus();
    };
    if (!el || reduced() || typeof el.animate !== "function") return finish();
    el.animate([{ transform: "translateY(0)", opacity: 1 }, { transform: "translateY(100%)", opacity: 0 }], {
      duration: 220, easing: "ease-in", fill: "forwards",
    }).finished.then(finish, finish);
  }, []);

  const remember = useCallback((change: (m: ReturnType<typeof readMemory>) => void) => {
    const memory = readMemory(who);
    change(memory);
    writeMemory(who, memory);
  }, [who]);

  // Look for a poll every few seconds while the page is visible, and at once when it comes back.
  useEffect(() => {
    let stopped = false;
    async function check() {
      if (document.visibilityState !== "visible") return;
      let current: StudentPoll | null;
      try {
        current = await getPoll(lectureId, sample);
      } catch {
        return; // try again next time
      }
      if (stopped) return;
      const shown = shownRef.current;
      if (shown.poll) {
        // The lecturer stopped it, or it closed, before this student answered: slide it away.
        if (shown.phase === "question" && current?.poll_id !== shown.poll.poll_id) close();
        return; // a result stays until the student closes it
      }
      if (!current) return;
      const memory = readMemory(who);
      if (current.poll_id in memory.answered || memory.dismissed.includes(current.poll_id)) return;
      if (Date.parse(current.closes_at) <= serverNow()) return;
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPhase("question");
      setPicked(null);
      setResult(null);
      setError("");
      setPoll(current);
    }
    check();
    const timer = window.setInterval(check, CHECK_MS);
    const onVisible = () => check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [lectureId, sample, who, close]);

  // The countdown.
  useEffect(() => {
    if (!poll) return;
    const t = window.setInterval(() => setNow(serverNow()), 250);
    return () => window.clearInterval(t);
  }, [poll]);
  const left = poll ? Math.min(MAX_SECONDS, Math.max(0, Math.ceil((Date.parse(poll.closes_at) - now) / 1000))) : 0;
  // The bar drains from the time left when the question first appeared (the lecturer sets the length).
  const [total, setTotal] = useState(MAX_SECONDS);
  useEffect(() => {
    if (poll) setTotal(Math.max(1, Math.min(MAX_SECONDS, Math.ceil((Date.parse(poll.closes_at) - serverNow()) / 1000))));
  }, [poll?.poll_id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Time ran out before answering: say so, then go.
  useEffect(() => {
    if (poll && phase === "question" && left === 0) {
      setPhase("closed");
      const t = window.setTimeout(close, TIME_UP_CLOSE_MS);
      return () => window.clearTimeout(t);
    }
  }, [poll, phase, left, close]);

  // Slide up, and put focus on the first answer.
  useLayoutEffect(() => {
    const el = sheet.current;
    if (!poll || !el) return;
    if (!reduced() && typeof el.animate === "function") {
      el.animate([{ transform: "translateY(100%)", opacity: 0.6 }, { transform: "translateY(0)", opacity: 1 }], {
        duration: 320, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
      });
    }
    el.querySelector<HTMLElement>("[data-option]")?.focus({ preventScroll: true });
  }, [poll?.poll_id]); // eslint-disable-line react-hooks/exhaustive-deps

  function notNow() {
    if (poll) remember((m) => m.dismissed.push(poll.poll_id));
    close();
  }

  async function answer(optionId: string) {
    if (!poll || phase !== "question") return;
    setPicked(optionId);
    setPhase("sending");
    setError("");
    try {
      const out = await answerPoll(poll.poll_id, optionId, sample);
      remember((m) => { m.answered[poll.poll_id] = out; });
      setResult(out);
      onAnswered?.();
      setPhase("result");
    } catch (e) {
      if (e instanceof PollError && e.status === 409 && /already answered/i.test(e.detail)) {
        remember((m) => { m.answered[poll.poll_id] = m.answered[poll.poll_id] ?? null; });
        close();
      } else if (e instanceof PollError && e.status === 409) {
        setPhase("closed");
        window.setTimeout(close, TIME_UP_CLOSE_MS);
      } else {
        setPicked(null);
        setPhase("question");
        setError("Your answer was not sent. Tap it again.");
      }
    }
  }

  useEffect(() => {
    if (!poll) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab" && sheet.current) {
        // Keep keyboard focus inside the question while it is open.
        const items = [...sheet.current.querySelectorAll<HTMLElement>("button:not(:disabled)")];
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        else if (!sheet.current.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
        return;
      }
      if (e.key !== "Escape") return;
      if (shownRef.current.phase === "question") notNow();
      else if (shownRef.current.phase !== "sending") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  if (!poll) return null;
  const share = Math.min(100, (left / total) * 100);
  const low = left <= 5;

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center" role="presentation">
      {/* A light veil, so the question stands out. It does not close the sheet: a stray tap must not lose the question. */}
      <div className="absolute inset-0 bg-slate-900/25" aria-hidden />
      <div ref={sheet} role="dialog" aria-modal="true" aria-labelledby="live-poll-title"
        className="relative max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 shadow-2xl ring-1 ring-slate-200 sm:mb-6 sm:rounded-3xl">
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200" aria-hidden />

        <div className="flex items-center gap-2">
          <p className="text-[0.7rem] font-semibold uppercase tracking-wide text-indigo-600">Quick question from your lecturer</p>
          {phase === "question" || phase === "sending" ? (
            <span className={`ml-auto text-sm font-semibold tabular-nums ${low ? "text-amber-700" : "text-slate-600"}`} aria-live={low ? "polite" : "off"}>
              {left} s
            </span>
          ) : null}
        </div>
        {(phase === "question" || phase === "sending") && (
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
            <div className={`h-full rounded-full ${low ? "bg-amber-500" : "bg-indigo-500"} transition-[width] duration-300 ease-linear motion-reduce:transition-none`}
              style={{ width: `${share}%` }} />
          </div>
        )}

        <h2 id="live-poll-title" className="mt-4 text-lg font-semibold leading-snug text-slate-900">{poll.item.prompt}</h2>

        <div className="mt-4 grid gap-2.5" role="group" aria-label="Answers">
          {poll.item.options.map((o) => {
            const state = !result
              ? "open"
              : o.id === result.answer ? "answer" : o.id === picked ? "wrong-pick" : "other";
            return (
              <button key={o.id} type="button" data-option disabled={phase !== "question"} onClick={() => answer(o.id)}
                className={`${choiceClass(state, phase === "sending" && picked === o.id)} flex min-h-14 w-full items-center gap-3 px-4 py-3.5 text-base`}>
                <span className="flex-1">{o.text}</span>
                {state === "answer" && <span aria-label="right answer" className="font-bold text-emerald-700">✓</span>}
                {state === "wrong-pick" && <span aria-label="your answer" className="font-bold text-rose-700">✗</span>}
              </button>
            );
          })}
        </div>

        {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}

        {phase === "closed" && (
          <ResultBox tone="info" title="Time's up for the class">
            <p>You can still answer it under “Catch up” on this page until the lecture ends.</p>
          </ResultBox>
        )}

        {phase === "result" && result && (
          <AfterAnswer pollId={poll.poll_id} result={result} sample={sample} onDone={close} />
        )}

        {(phase === "question" || phase === "sending") && (
          <div className="mt-4 flex items-center justify-between gap-3 text-xs text-slate-500">
            <span>Anonymous. Your lecturer only sees class totals.</span>
            <button type="button" className={`${quietButton} shrink-0 px-2 py-2`} onClick={notNow} disabled={phase === "sending"}>
              Not now
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** "Well done" or "The answer is X", the reason, Why?, Still confused and the way back. */
function AfterAnswer({ pollId, result, sample, onDone }: { pollId: string; result: PollAnswerOut; sample: boolean; onDone: () => void }) {
  const [why, setWhy] = useState<Feedback | "loading" | "failed" | null>(null);
  const [confused, setConfused] = useState<"idle" | "sending" | "sent">("idle");
  const box = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (el && !reduced() && typeof el.animate === "function") {
      el.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "ease-out" });
    }
  }, []);

  async function showWhy() {
    setWhy("loading");
    try {
      setWhy(await getWhy(pollId, sample));
    } catch {
      setWhy("failed");
    }
  }

  async function stillConfused() {
    setConfused("sending");
    try {
      await sendConfused(pollId, sample);
    } catch {
      // Counted at most once anyway; the student still gets the thanks.
    }
    setConfused("sent");
  }

  return (
    <div ref={box} aria-live="polite">
      {result.correct ? (
        <ResultBox tone="right" title="Well done">
          <p>{result.explanation}</p>
        </ResultBox>
      ) : (
        <ResultBox tone="wrong" title={`The answer is ${result.answer_text}`}>
          <p>{result.explanation}</p>
        </ResultBox>
      )}

      {why && why !== "loading" && why !== "failed" && (
        <figure className="mt-3 rounded-xl border border-indigo-100 bg-indigo-50/60 px-4 py-3 text-sm text-slate-700">
          <figcaption className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
            {why.slide !== null ? `From slide ${why.slide}` : "Your lecturer said this"}
          </figcaption>
          <blockquote className="mt-1.5 whitespace-pre-line border-l-2 border-indigo-300 pl-3 text-slate-800">{why.quote}</blockquote>
          {why.explanation !== result.explanation && <p className="mt-2">{why.explanation}</p>}
        </figure>
      )}
      {why === "failed" && <p className="mt-2 text-sm text-slate-500">Could not load the reason. Try again.</p>}
      {confused === "sent" && (
        <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">Thanks. Your lecturer sees this only as a class total.</p>
      )}

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {(why === null || why === "failed" || why === "loading") && (
          <button type="button" className={`${secondaryButton} min-h-12 justify-center text-base`} onClick={showWhy} disabled={why === "loading"}>
            {why === "loading" ? "Loading…" : "Why?"}
          </button>
        )}
        {confused !== "sent" && (
          <button type="button" className={`${secondaryButton} min-h-12 justify-center text-base`} onClick={stillConfused} disabled={confused === "sending"}>
            Still confused
          </button>
        )}
        <button type="button" className={`${primaryButton} min-h-12 justify-center text-base sm:col-span-2`} onClick={onDone}>
          Back to what I was doing
        </button>
      </div>
    </div>
  );
}
