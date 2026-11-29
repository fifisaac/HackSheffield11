import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { focusRing, primaryButton, secondaryButton } from "../games/ui";
import type { CheckInQuestion, Poll, PollAlert, PollMode, PollResult, Slide, TopicSummary } from "../shared/contracts";
import { startMicrophone, startRecording, type AudioSource } from "./audio";
import {
  askNow,
  askSuggestion,
  closeReason,
  connectLive,
  emptyLive,
  liveReducer,
  loadPolls,
  loadQuestions,
  loadSlides,
  rejectSuggestion,
  rememberedMode,
  rememberedPace,
  rememberMode,
  rememberPace,
  saveMode,
  secondsUntil,
  shown,
  statusOf,
  stopPoll,
  type Card,
  type LiveConnection,
  type Pace,
} from "./live";

const MODES: { mode: PollMode; label: string; help: string }[] = [
  { mode: "auto_and_suggestions", label: "Auto + suggestions", help: "Sends a poll by itself at clear moments, and suggests others for you to ask." },
  { mode: "suggestions_only", label: "Suggestions only", help: "Nothing reaches students until you press Ask." },
  { mode: "off", label: "Off", help: "No automatic polls or suggestions. Ask now still works." },
];

const PACES: { pace: Pace; label: string; help: string }[] = [
  { pace: "normal", label: "Normal", help: "First poll after 3 minutes, then at most one every 5 minutes." },
  { pace: "demo", label: "Demo", help: "For rehearsals: first poll after 20 seconds, then at most one a minute." },
];

const REASON: Record<Card["suggestion"]["reason"], string> = {
  moment: "Good moment",
  follow_up: "Follow-up: the last poll went badly",
  spoken: "You said this aloud (not on a slide)",
  borderline: "Check the wording first",
};

const REFRESH_OPEN_MS = 3000; // while a poll is open or just closed
const REFRESH_IDLE_MS = 15000;

type Status = { kind: "idle" } | { kind: "consent" } | { kind: "starting" } | { kind: "live"; source: "mic" | "recording"; fileName?: string };

function useNow(ms = 500) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

export default function LiveSection({ lectureId }: { lectureId: string }) {
  const [live, dispatch] = useReducer(liveReducer, undefined, emptyLive);
  const [bank, setBank] = useState<Record<string, CheckInQuestion>>({});
  const [slides, setSlides] = useState<Slide[]>([]);
  const [slide, setSlide] = useState(1);
  const [mode, setMode] = useState<PollMode>(() => rememberedMode(lectureId));
  const [pace, setPace] = useState<Pace>(rememberedPace);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [recordingEnded, setRecordingEnded] = useState(false);
  const [dismissedAlert, setDismissedAlert] = useState<string | null>(null);
  const conn = useRef<LiveConnection | null>(null);
  const audio = useRef<AudioSource | null>(null);
  const now = useNow();

  const question = (id: string): CheckInQuestion | undefined => bank[id] ?? live.extraQuestions[id];

  const refresh = useCallback(async () => {
    try {
      dispatch({ kind: "polls", polls: await loadPolls(lectureId) });
    } catch {
      // The next refresh tries again; the socket keeps the screen up to date meanwhile.
    }
  }, [lectureId]);

  useEffect(() => {
    let current = true;
    loadQuestions(lectureId).then(
      (qs) => current && setBank(Object.fromEntries(qs.map((q) => [q.id, q]))),
      () => current && setError("Could not load the check-in questions. Reload the page to try again."),
    );
    loadSlides(lectureId).then((s) => current && setSlides(s), () => undefined);
    refresh();
    // The server keeps the mode; make it match what this screen shows.
    saveMode(lectureId, rememberedMode(lectureId)).catch(() => undefined);
    return () => {
      current = false;
    };
  }, [lectureId, refresh]);

  const openPoll = live.polls.find((p) => p.status === "open") ?? null;
  const lastClosed = [...live.polls].reverse().find((p) => p.status !== "open") ?? null;
  const recentlyClosed = lastClosed && now - Date.parse(lastClosed.closes_at) < 30_000 && !live.summaries[lastClosed.id];

  // Totals, alerts and summaries come over the socket while live; this keeps them right otherwise too.
  useEffect(() => {
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, openPoll || recentlyClosed ? REFRESH_OPEN_MS : REFRESH_IDLE_MS);
    return () => window.clearInterval(t);
  }, [openPoll, recentlyClosed, refresh]);

  // ---------- Going live ----------

  const stopAudio = useCallback(() => {
    audio.current?.stop();
    audio.current = null;
  }, []);

  const endLive = useCallback(() => {
    stopAudio();
    conn.current?.close();
    conn.current = null;
    setStatus({ kind: "idle" });
  }, [stopAudio]);

  useEffect(() => endLive, [endLive]); // leaving the page ends the live session

  function start(source: "mic" | "recording", file?: File) {
    setError("");
    setNotice("");
    setRecordingEnded(false);
    setStatus({ kind: "starting" });
    const c = connectLive(lectureId, {
      onOpen: async () => {
        c.send({ type: "slide", number: slide });
        c.send({ type: "pace", pace });
        try {
          const a = source === "mic" ? await startMicrophone(c.sendAudio) : await startRecording(file!, c.sendAudio);
          audio.current = a;
          setStatus({ kind: "live", source, fileName: file?.name });
          if (source === "recording") {
            a.ended.then(() => {
              if (audio.current === a) {
                audio.current = null;
                setRecordingEnded(true);
              }
            });
          }
        } catch (e) {
          c.close();
          conn.current = null;
          setStatus({ kind: "idle" });
          const name = e instanceof DOMException ? e.name : "";
          setError(
            name === "NotAllowedError"
              ? "The browser blocked the microphone. Allow it from the address bar, then press Start again."
              : name === "NotFoundError"
                ? "No microphone was found. Plug one in, or use Demo mode with a recording."
                : source === "recording"
                  ? "That file could not be played. Try an MP3, WAV or M4A recording."
                  : "The microphone could not start. Try again.",
          );
        }
      },
      onMessage: (message) => dispatch({ kind: "socket", message }),
      onClose: (code) => {
        if (conn.current !== c) return; // an old connection, already replaced or ended
        stopAudio();
        conn.current = null;
        setStatus({ kind: "idle" });
        const reason = closeReason(code);
        if (reason) setError(reason);
      },
    });
    conn.current = c;
  }

  function changeSlide(n: number) {
    const max = slides.length || n;
    const next = Math.max(1, Math.min(max, n));
    setSlide(next);
    conn.current?.send({ type: "slide", number: next });
  }

  async function changeMode(next: PollMode) {
    const before = mode;
    setMode(next);
    rememberMode(lectureId, next);
    try {
      await saveMode(lectureId, next);
    } catch {
      setMode(before);
      rememberMode(lectureId, before);
      setError("The poll setting was not changed. Try again.");
    }
  }

  function changePace(next: Pace) {
    setPace(next);
    rememberPace(next);
    conn.current?.send({ type: "pace", pace: next });
  }

  // ---------- Polls ----------

  async function act(name: string, fn: () => Promise<void>) {
    setBusy(name);
    setError("");
    setNotice("");
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  }

  const ask = (card: Card, editedText?: string) =>
    act("ask", async () => {
      try {
        dispatch({ kind: "poll", poll: await askSuggestion(lectureId, card.suggestion.id, editedText) });
      } catch (e) {
        dispatch({ kind: "card_gone", suggestionId: card.suggestion.id });
        setError(statusOf(e) === 409 ? "That suggestion has expired or a poll is already open. Use Ask now instead." : "The poll was not sent. Try again.");
      }
    });

  const reject = (card: Card) =>
    act("reject", async () => {
      dispatch({ kind: "card_gone", suggestionId: card.suggestion.id });
      await rejectSuggestion(lectureId, card.suggestion.id).catch(() => undefined); // gone either way
    });

  const askNowClick = () =>
    act("ask-now", async () => {
      try {
        dispatch({ kind: "poll", poll: await askNow(lectureId) });
      } catch (e) {
        if (statusOf(e) === 409) {
          await refresh();
          setError(openPoll ? "A poll is already open." : "There is no unused question left for this lecture.");
        } else setError("The poll was not sent. Try again.");
      }
    });

  const stop = (poll: Poll) =>
    act("stop", async () => {
      try {
        dispatch({ kind: "poll", poll: await stopPoll(poll.id) });
        setNotice("Poll stopped. That question will not be used again.");
      } catch {
        setError("The poll could not be stopped. It may already have closed.");
      }
      await refresh();
    });

  // ---------- Showing it ----------

  const alertPoll = openPoll ?? lastClosed;
  const alert = alertPoll ? live.alerts[alertPoll.id] : undefined;
  const summaryPoll = [...live.polls].reverse().find((p) => live.summaries[p.id]);
  const isLive = status.kind === "live";
  const currentSlide = slides.find((s) => s.number === slide);

  return (
    <div className="space-y-4 text-slate-700">
      {/* 1. Start, and how polls behave */}
      <Panel>
        <div className="flex flex-wrap items-center gap-3">
          {isLive ? (
            <>
              <span className="inline-flex items-center gap-2 font-semibold text-slate-900">
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-600 motion-reduce:animate-none" aria-hidden />
                Live
              </span>
              <span className="text-sm text-slate-500">
                {status.source === "mic" ? "Listening to your microphone" : recordingEnded ? `Recording finished: ${status.fileName}` : `Playing ${status.fileName}`}
              </span>
              <button type="button" className={`${secondaryButton} ml-auto`} onClick={endLive}>
                End live session
              </button>
            </>
          ) : status.kind === "starting" ? (
            <span className="text-slate-500">Connecting…</span>
          ) : (
            <StartChoices
              consent={status.kind === "consent"}
              onAskConsent={() => setStatus({ kind: "consent" })}
              onCancel={() => setStatus({ kind: "idle" })}
              onMic={() => start("mic")}
              onRecording={(f) => start("recording", f)}
            />
          )}
        </div>

        <div className="mt-4 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
          <Choice label="Polls" value={mode} options={MODES.map((m) => ({ value: m.mode, label: m.label, help: m.help }))} onChange={changeMode} />
          <Choice label="Timing" value={pace} options={PACES.map((p) => ({ value: p.pace, label: p.label, help: p.help }))} onChange={changePace} />
        </div>
      </Panel>

      {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">{error}</p>}
      {notice && <p aria-live="polite" className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">{notice}</p>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-4">
          {alert && dismissedAlert !== alert.poll_id && (
            <AlertBanner alert={alert} onDismiss={() => setDismissedAlert(alert.poll_id)} />
          )}

          {/* 2. Now: the open poll, or a suggestion, and Ask now */}
          <Panel>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold text-slate-900">{openPoll ? "Poll running" : live.card ? "Good time to ask" : "Check-in polls"}</h2>
              <button type="button" className={`${primaryButton} ml-auto`} onClick={askNowClick} disabled={!!openPoll || busy !== null}
                title={openPoll ? "Wait for the current poll to finish" : "Send the best unused question now"}>
                Ask now
              </button>
            </div>
            {openPoll ? (
              <OpenPoll poll={openPoll} question={question(openPoll.question_id)} result={live.results[openPoll.id]} now={now}
                stopping={busy === "stop"} onStop={() => stop(openPoll)} />
            ) : live.card ? (
              <SuggestionCard key={live.card.suggestion.id} card={live.card} now={now} busy={busy !== null}
                onAsk={(text) => ask(live.card!, text)} onReject={() => reject(live.card!)} />
            ) : (
              <p className="text-sm text-slate-500">
                {mode === "off"
                  ? "Automatic polls are off. Press Ask now whenever you want to check understanding."
                  : isLive
                    ? "Listening. A suggestion appears here when there is a good moment to ask."
                    : "Start the live session and suggestions will appear here. Ask now works at any time."}
              </p>
            )}
          </Panel>

          {/* 3. After the poll: the topic summary, prominent */}
          {summaryPoll && (
            <AfterPoll poll={summaryPoll} summary={live.summaries[summaryPoll.id]} result={live.results[summaryPoll.id]} />
          )}
        </div>

        {/* 4. Slide and captions */}
        <div className="space-y-4">
          <Panel>
            <div className="flex items-center gap-2">
              <button type="button" className={secondaryButton} onClick={() => changeSlide(slide - 1)} disabled={slide <= 1} aria-label="Previous slide">
                ‹ Prev
              </button>
              <p className="flex-1 text-center font-semibold text-slate-900" aria-live="polite">
                Slide {slide}{slides.length ? ` of ${slides.length}` : ""}
              </p>
              <button type="button" className={secondaryButton} onClick={() => changeSlide(slide + 1)}
                disabled={slides.length > 0 && slide >= slides.length} aria-label="Next slide">
                Next ›
              </button>
            </div>
            {currentSlide && <p className="mt-2 line-clamp-2 text-sm text-slate-500">{currentSlide.text}</p>}
            <p className="mt-2 text-xs text-slate-400">Move the slide here when you move it in class, so polls match what you are teaching.</p>
          </Panel>
          <Captions captions={live.captions.map((c) => c.text)} partial={live.partial} live={isLive} />
        </div>
      </div>
    </div>
  );
}

// ---------- Pieces ----------

function Panel({ children }: { children: ReactNode }) {
  return <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">{children}</section>;
}

function Choice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string; help: string }[]; onChange: (v: T) => void;
}) {
  const help = options.find((o) => o.value === value)?.help;
  return (
    <fieldset>
      <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</legend>
      <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-slate-50 p-0.5">
        {options.map((o) => (
          <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}
            className={`rounded-md px-3 py-1 text-sm font-medium ${o.value === value ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600 hover:text-slate-900"} ${focusRing}`}>
            {o.label}
          </button>
        ))}
      </div>
      <p className="mt-1 text-xs text-slate-500">{help}</p>
    </fieldset>
  );
}

function StartChoices({ consent, onAskConsent, onCancel, onMic, onRecording }: {
  consent: boolean; onAskConsent: () => void; onCancel: () => void; onMic: () => void; onRecording: (f: File) => void;
}) {
  const [told, setTold] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  if (consent) {
    return (
      <div className="w-full space-y-3">
        <h2 className="font-semibold text-slate-900">Before you start the microphone</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>Tell the room that live captions are on.</li>
          <li>What you say is turned into text as you talk. The sound itself is never saved; the captions are saved with this lecture.</li>
          <li>Students stay anonymous. You only ever see class totals.</li>
        </ul>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={told} onChange={(e) => setTold(e.target.checked)} className="h-4 w-4 accent-indigo-600" />
          I have told the room
        </label>
        <div className="flex gap-2">
          <button type="button" className={primaryButton} disabled={!told} onClick={onMic}>Start microphone</button>
          <button type="button" className={secondaryButton} onClick={onCancel}>Cancel</button>
        </div>
      </div>
    );
  }
  return (
    <>
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold text-slate-900">Not live</h2>
        <p className="text-sm text-slate-500">Go live to get captions and poll suggestions as you teach.</p>
      </div>
      <button type="button" className={primaryButton} onClick={onAskConsent}>Start live (microphone)</button>
      <button type="button" className={secondaryButton} onClick={() => fileInput.current?.click()}>Demo: play a recording</button>
      <input ref={fileInput} type="file" accept="audio/*" className="sr-only" tabIndex={-1} aria-hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onRecording(f);
        }} />
    </>
  );
}

function Countdown({ seconds, total }: { seconds: number; total: number }) {
  const share = total > 0 ? Math.min(100, (seconds / total) * 100) : 0;
  return (
    <div className="flex items-center gap-2" aria-label={`${seconds} seconds left`}>
      <div className="h-1.5 flex-1 overflow-hidden rounded bg-slate-100" aria-hidden>
        <div className="h-full bg-indigo-500 transition-[width] duration-500 ease-linear motion-reduce:transition-none" style={{ width: `${share}%` }} />
      </div>
      <span className="w-10 text-right text-sm tabular-nums text-slate-600">{seconds} s</span>
    </div>
  );
}

function Options({ question, result }: { question: CheckInQuestion | undefined; result?: PollResult }) {
  if (!question) return null;
  const answered = result?.answered ?? null;
  return (
    <ul className="space-y-1.5">
      {question.item.options.map((o) => {
        const right = o.id === question.key.response;
        const n = result ? result.options[o.id] ?? 0 : null;
        const width = answered && n !== null && answered > 0 ? Math.round((n / answered) * 100) : 0;
        return (
          <li key={o.id} className={`relative overflow-hidden rounded-lg border px-3 py-2 text-sm ${right ? "border-emerald-300" : "border-slate-200"}`}>
            {width > 0 && <div className={`absolute inset-y-0 left-0 ${right ? "bg-emerald-50" : "bg-slate-100"}`} style={{ width: `${width}%` }} aria-hidden />}
            <span className="relative flex items-baseline gap-2">
              <span className="flex-1">
                {o.text}
                {right && <span className="ml-2 text-xs font-semibold text-emerald-700">✓ right answer</span>}
              </span>
              {result && <span className="tabular-nums text-slate-600">{shown(n)}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function OpenPoll({ poll, question, result, now, stopping, onStop }: {
  poll: Poll; question: CheckInQuestion | undefined; result: PollResult | undefined; now: number; stopping: boolean; onStop: () => void;
}) {
  const left = secondsUntil(poll.closes_at, now);
  const total = Math.max(1, Math.round((Date.parse(poll.closes_at) - Date.parse(poll.sent_at)) / 1000));
  return (
    <div className="space-y-3">
      <p className="text-base font-medium text-slate-900">{poll.prompt}</p>
      {left > 0 ? <Countdown seconds={left} total={total} /> : <p className="text-sm text-slate-500">Time is up. Collecting the last answers…</p>}
      <Options question={question} result={result} />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
        <span>Answered: <strong className="tabular-nums">{result ? shown(result.answered) : "0"}</strong></span>
        <span>Right: <strong className="tabular-nums">{result?.percent_correct != null ? `${Math.round(result.percent_correct)}%` : "shown once 5 have answered"}</strong></span>
        <button type="button" className={`${secondaryButton} ml-auto`} onClick={onStop} disabled={stopping}>
          {stopping ? "Stopping…" : "Stop poll"}
        </button>
      </div>
      <p className="text-xs text-slate-400">Class totals only. Any number from 1 to 4 shows as "fewer than 5".</p>
    </div>
  );
}

function SuggestionCard({ card, now, busy, onAsk, onReject }: {
  card: Card; now: number; busy: boolean; onAsk: (editedText?: string) => void; onReject: () => void;
}) {
  const { suggestion, question } = card;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(question?.item.prompt ?? "");
  const left = secondsUntil(suggestion.expires_at, now);
  const total = Math.max(1, Math.round((Date.parse(suggestion.expires_at) - Date.parse(suggestion.at)) / 1000));
  const label = REASON[suggestion.reason];
  return (
    <div className="space-y-3" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium text-slate-900">On: {suggestion.topic}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${suggestion.reason === "follow_up" ? "bg-amber-100 text-amber-900" : suggestion.reason === "moment" ? "bg-indigo-50 text-indigo-700" : "bg-slate-100 text-slate-700"}`}>
          {label}
        </span>
      </div>
      {editing ? (
        <label className="block text-sm">
          Question students will see
          <textarea className={`mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base text-slate-900 ${focusRing}`} rows={2}
            maxLength={300} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          <span className="text-xs text-slate-500">The answer options stay the same.</span>
        </label>
      ) : (
        <p className="text-base font-medium text-slate-900">{question?.item.prompt ?? "Question"}</p>
      )}
      <Options question={question ?? undefined} />
      <Countdown seconds={left} total={total} />
      <div className="flex flex-wrap gap-2">
        {editing ? (
          <>
            <button type="button" className={primaryButton} disabled={busy || !text.trim()} onClick={() => onAsk(text.trim())}>Ask this version</button>
            <button type="button" className={secondaryButton} onClick={() => setEditing(false)}>Cancel edit</button>
          </>
        ) : (
          <>
            <button type="button" className={primaryButton} disabled={busy} onClick={() => onAsk()}>Ask</button>
            <button type="button" className={secondaryButton} disabled={busy} onClick={() => setEditing(true)}>Edit</button>
            <button type="button" className={secondaryButton} disabled={busy} onClick={onReject}>Reject</button>
          </>
        )}
      </div>
      <p className="text-xs text-slate-400">Disappears after {total} seconds if you do nothing.</p>
    </div>
  );
}

function AlertBanner({ alert, onDismiss }: { alert: PollAlert; onDismiss: () => void }) {
  const parts: string[] = [];
  if (alert.reasons.includes("low_correct") && alert.percent_correct !== null) parts.push(`Only ${Math.round(alert.percent_correct)}% got it right.`);
  if (alert.reasons.includes("confused") && alert.percent_confused !== null) parts.push(`${Math.round(alert.percent_confused)}% pressed "Still confused".`);
  return (
    <div role="alert" className="flex items-start gap-3 rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 text-amber-950">
      <span aria-hidden className="text-xl leading-none">!</span>
      <div className="flex-1">
        <p className="font-semibold">The class is struggling with this one</p>
        <p className="text-sm">{parts.join(" ")} Worth going over it again.</p>
      </div>
      <button type="button" className={`rounded-md px-2 text-sm underline ${focusRing}`} onClick={onDismiss}>Dismiss</button>
    </div>
  );
}

function AfterPoll({ poll, summary, result }: { poll: Poll; summary: TopicSummary; result: PollResult | undefined }) {
  return (
    <section className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-5" aria-live="polite">
      <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">After the poll</p>
      <p className="mt-1 text-sm text-slate-500">{poll.prompt}</p>
      <p className="mt-2 text-lg font-medium leading-snug text-slate-900">{summary.text}</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-slate-600">
        {result && <span>Answered: <strong className="tabular-nums">{shown(result.answered)}</strong></span>}
        {result?.percent_correct != null && <span>Right: <strong className="tabular-nums">{Math.round(result.percent_correct)}%</strong></span>}
        {result && <span>Asked "Why?": <strong className="tabular-nums">{shown(result.why)}</strong></span>}
        {poll.status === "stopped" && <span>Stopped early</span>}
        {summary.source === "template" && (
          <span className="ml-auto rounded-full bg-white px-2 py-0.5 text-xs text-slate-500 ring-1 ring-slate-200">Written from a template</span>
        )}
      </div>
    </section>
  );
}

function Captions({ captions, partial, live }: { captions: string[]; partial: string; live: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [captions, partial]);
  return (
    <Panel>
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">Live captions</h2>
      <div ref={box} className="max-h-80 min-h-32 space-y-1.5 overflow-y-auto text-[0.95rem] leading-relaxed">
        {captions.length === 0 && !partial && (
          <p className="text-sm text-slate-400">{live ? "Waiting for speech…" : "Captions appear here once you go live."}</p>
        )}
        {captions.map((text, i) => <p key={i} className="text-slate-800">{text}</p>)}
        {partial && <p className="text-slate-400">{partial}</p>}
      </div>
    </Panel>
  );
}
