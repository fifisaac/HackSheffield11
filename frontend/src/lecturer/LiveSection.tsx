import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { CheckInQuestion, JoinSession, Poll, PollAlert, PollMode, PollResult, Slide, TopicSummary } from "../shared/contracts";
import { startMicrophone, startRecording, type AudioSource } from "./audio";
import JoinCard from "./JoinCard";
import { Appear, Badge, Bar, Card, CountdownRing, Eyebrow, focusRing, LiveBadge, primaryButton, quietButton, secondaryButton, Spinner, StatTile } from "./ui";
import {
  askNow,
  askSuggestion,
  closeReason,
  connectLive,
  emptyLive,
  endLecture,
  loadSession,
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
  type Card as Suggestion,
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

const REASON: Record<Suggestion["suggestion"]["reason"], string> = {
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
  const [session, setSession] = useState<JoinSession | null | undefined>(undefined);
  const [slideMoves, setSlideMoves] = useState(0); // automatic moves, to replay the highlight
  const [confirmEnd, setConfirmEnd] = useState(false);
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
    loadSession(lectureId).then((s) => current && setSession(s), () => current && setSession(null));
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
      onMessage: (message) => {
        if (message.type === "slide") {
          setSlide(message.number); // the slide followed the talk
          setSlideMoves((n) => n + 1);
        } else dispatch({ kind: "socket", message });
      },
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

  const ask = (card: Suggestion, editedText?: string) =>
    act("ask", async () => {
      try {
        dispatch({ kind: "poll", poll: await askSuggestion(lectureId, card.suggestion.id, editedText) });
      } catch (e) {
        dispatch({ kind: "card_gone", suggestionId: card.suggestion.id });
        setError(statusOf(e) === 409 ? "That suggestion has expired or a poll is already open. Use Ask now instead." : "The poll was not sent. Try again.");
      }
    });

  const reject = (card: Suggestion) =>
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

  const finishLecture = () =>
    act("end", async () => {
      try {
        setSession(await endLecture(lectureId));
        endLive();
        setConfirmEnd(false);
        await refresh();
        setNotice("Lecture ended. Every student page now shows their own recap.");
      } catch {
        setError("The lecture was not ended. Try again.");
      }
    });

  // ---------- Showing it ----------

  const alertPoll = openPoll ?? lastClosed;
  const alert = alertPoll ? live.alerts[alertPoll.id] : undefined;
  const summaryPoll = [...live.polls].reverse().find((p) => live.summaries[p.id]);
  const isLive = status.kind === "live";
  // Only the slide's first line (its title), so the card stays small.
  const slideTitle = slides.find((s) => s.number === slide)?.text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";

  return (
    <div className="space-y-4 text-slate-700">
      {/* 1. Start, and how polls behave */}
      <Card className={isLive ? "ring-2 ring-rose-200" : ""}>
        <div className="flex flex-wrap items-center gap-3">
          {isLive ? (
            <>
              <LiveBadge />
              <span className="text-sm text-slate-600">
                {status.source === "mic" ? "Listening to your microphone" : recordingEnded ? `Recording finished: ${status.fileName}` : `Playing ${status.fileName}`}
              </span>
              <button type="button" className={`${secondaryButton} ml-auto`} onClick={endLive}>
                {status.source === "mic" ? "Stop listening" : "Stop the recording"}
              </button>
            </>
          ) : status.kind === "starting" ? (
            <span className="inline-flex items-center gap-2 text-slate-600"><Spinner /> Connecting…</span>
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

        <div className="mt-4 border-t border-slate-100 pt-4">
          {session?.ended ? (
            <p className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
              <Badge>Lecture ended</Badge> Students see their recap. Start a new session to open it again.
            </p>
          ) : confirmEnd ? (
            <Appear>
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
                <p className="font-semibold text-rose-950">End the lecture for everyone?</p>
                <ul className="mt-1 list-disc pl-5 text-sm text-rose-900">
                  <li>Any open poll closes, and nobody new can join.</li>
                  <li>Every student page shows "Lecture finished" with their own recap.</li>
                  <li>Students who joined by QR code can no longer answer polls or play games.</li>
                </ul>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className="inline-flex items-center rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-rose-700 disabled:opacity-50"
                    disabled={busy !== null} onClick={finishLecture}>
                    {busy === "end" ? "Ending…" : "Yes, end the lecture"}
                  </button>
                  <button type="button" className={secondaryButton} onClick={() => setConfirmEnd(false)}>Keep going</button>
                </div>
              </div>
            </Appear>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex-1 text-xs text-slate-500">Finished teaching? Ending closes polls and shows each student their recap.</p>
              <button type="button" className={`${secondaryButton} text-rose-700 hover:border-rose-300 hover:bg-rose-50`} onClick={() => setConfirmEnd(true)}>
                End lecture
              </button>
            </div>
          )}
        </div>
      </Card>

      {error && <Appear><p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-900">{error}</p></Appear>}
      {notice && <Appear kind="fade"><p aria-live="polite" className="rounded-xl bg-white px-4 py-2 text-sm text-slate-700 ring-1 ring-slate-200">{notice}</p></Appear>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-4">
          {alert && dismissedAlert !== alert.poll_id && (
            <Appear motionKey={alert.poll_id}>
              <AlertBanner alert={alert} onDismiss={() => setDismissedAlert(alert.poll_id)} />
            </Appear>
          )}

          {/* 2. Now: the open poll, or a suggestion, and Ask now */}
          <Card tone={openPoll ? "indigo" : "neutral"}>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <div>
                <Eyebrow tone={openPoll || live.card ? "indigo" : "neutral"}>{openPoll ? "Poll running" : live.card ? "Suggestion" : "Check-in polls"}</Eyebrow>
                <h2 className="text-lg font-semibold text-slate-900">{openPoll ? "Students are answering" : live.card ? "Good time to ask" : "Nothing running"}</h2>
              </div>
              <button type="button" className={`${primaryButton} ml-auto px-4 py-2`} onClick={askNowClick} disabled={!!openPoll || busy !== null || !!session?.ended}
                title={openPoll ? "Wait for the current poll to finish" : "Send the best unused question now"}>
                Ask now
              </button>
            </div>
            {openPoll ? (
              <Appear motionKey={openPoll.id}>
                <OpenPoll poll={openPoll} question={question(openPoll.question_id)} result={live.results[openPoll.id]} now={now}
                  stopping={busy === "stop"} onStop={() => stop(openPoll)} />
              </Appear>
            ) : live.card ? (
              <Appear motionKey={live.card.suggestion.id}>
                <SuggestionCard key={live.card.suggestion.id} card={live.card} now={now} busy={busy !== null}
                  onAsk={(text) => ask(live.card!, text)} onReject={() => reject(live.card!)} />
              </Appear>
            ) : (
              <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
                {mode === "off"
                  ? "Automatic polls are off. Press Ask now whenever you want to check understanding."
                  : isLive
                    ? "Listening. A suggestion appears here when there is a good moment to ask."
                    : "Start the live session and suggestions will appear here. Ask now works at any time."}
              </p>
            )}
          </Card>

          {/* 3. After the poll: the topic summary, prominent */}
          {summaryPoll && (
            <Appear kind="fade" motionKey={summaryPoll.id}>
              <AfterPoll poll={summaryPoll} summary={live.summaries[summaryPoll.id]} result={live.results[summaryPoll.id]} />
            </Appear>
          )}
        </div>

        {/* 4. Joining, slide and captions */}
        <div className="space-y-4">
          <JoinCard lectureId={lectureId} session={session} onSession={setSession} />
          <Card>
            <Eyebrow>{isLive ? "Following your talk" : "Slide"}</Eyebrow>
            <Appear kind="fade" motionKey={String(slideMoves)}>
              <p className="mt-1 font-semibold text-slate-900" aria-live="polite">
                Slide {slide}{slides.length ? <span className="font-normal text-slate-500"> of {slides.length}</span> : ""}
              </p>
              {slideTitle && <p className="truncate text-sm text-slate-500" title={slideTitle}>{slideTitle}</p>}
            </Appear>
            {slides.length > 0 && <Bar value={(slide / slides.length) * 100} className="mt-3 h-1" />}
            <div className="mt-2 flex items-center gap-1 text-xs text-slate-400">
              <span className="flex-1">{isLive ? "Moves by itself as you talk. Wrong slide?" : "Moves by itself once you go live."}</span>
              <button type="button" className={`${quietButton} rounded-md px-2 py-1 text-xs`} onClick={() => changeSlide(slide - 1)} disabled={slide <= 1} aria-label="Previous slide">‹ Prev</button>
              <button type="button" className={`${quietButton} rounded-md px-2 py-1 text-xs`} onClick={() => changeSlide(slide + 1)}
                disabled={slides.length > 0 && slide >= slides.length} aria-label="Next slide">Next ›</button>
            </div>
          </Card>
          <Captions captions={live.captions.map((c) => c.text)} partial={live.partial} live={isLive} />
        </div>
      </div>
    </div>
  );
}

// ---------- Pieces ----------

function Choice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string; help: string }[]; onChange: (v: T) => void;
}) {
  const help = options.find((o) => o.value === value)?.help;
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</legend>
      <div className="inline-flex flex-wrap rounded-xl bg-slate-100 p-1">
        {options.map((o) => (
          <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors motion-reduce:transition-none ${o.value === value ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600 hover:text-slate-900"} ${focusRing}`}>
            {o.label}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-xs text-slate-500">{help}</p>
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
      <Appear className="w-full">
        <div className="space-y-3">
          <h2 className="text-lg font-semibold text-slate-900">Before you start the microphone</h2>
          <ul className="space-y-1.5 text-sm">
            <li className="flex gap-2"><span className="text-indigo-600" aria-hidden>●</span>Tell the room that live captions are on.</li>
            <li className="flex gap-2"><span className="text-indigo-600" aria-hidden>●</span>What you say is turned into text as you talk. The sound itself is never saved; the captions are saved with this lecture.</li>
            <li className="flex gap-2"><span className="text-indigo-600" aria-hidden>●</span>Students stay anonymous. You only ever see class totals.</li>
          </ul>
          <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
            <input type="checkbox" checked={told} onChange={(e) => setTold(e.target.checked)} className="h-4 w-4 accent-indigo-600" />
            I have told the room
          </label>
          <div className="flex gap-2">
            <button type="button" className={primaryButton} disabled={!told} onClick={onMic}>Start microphone</button>
            <button type="button" className={secondaryButton} onClick={onCancel}>Cancel</button>
          </div>
        </div>
      </Appear>
    );
  }
  return (
    <>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <Badge>Not live</Badge>
        </div>
        <p className="mt-1 text-sm text-slate-500">Go live for captions and poll suggestions as you teach.</p>
      </div>
      <button type="button" className={`${primaryButton} px-4 py-2`} onClick={onAskConsent}>
        <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="7" y="2.5" width="6" height="10" rx="3" /><path d="M4.5 10a5.5 5.5 0 0 0 11 0M10 15.5V18" /></svg>
        Start live
      </button>
      <button type="button" className={`${secondaryButton} px-4 py-2`} onClick={() => fileInput.current?.click()}>Demo: play a recording</button>
      <input ref={fileInput} type="file" accept="audio/*" className="sr-only" tabIndex={-1} aria-hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onRecording(f);
        }} />
    </>
  );
}

function Options({ question, result }: { question: CheckInQuestion | undefined; result?: PollResult }) {
  if (!question) return null;
  const answered = result?.answered ?? null;
  return (
    <ul className="space-y-2">
      {question.item.options.map((o) => {
        const right = o.id === question.key.response;
        const n = result ? result.options[o.id] ?? 0 : null;
        const width = answered && n !== null && answered > 0 ? Math.round((n / answered) * 100) : 0;
        return (
          <li key={o.id} className={`relative overflow-hidden rounded-xl border bg-white px-3 py-2.5 text-sm ${right ? "border-emerald-300" : "border-slate-200"}`}>
            <div className={`absolute inset-y-0 left-0 ${right ? "bg-emerald-100/80" : "bg-slate-100"} transition-[width] duration-700 ease-out motion-reduce:transition-none`}
              style={{ width: `${width}%` }} aria-hidden />
            <span className="relative flex items-baseline gap-2">
              <span className="flex-1 text-slate-800">
                {o.text}
                {right && <span className="ml-2 text-xs font-semibold text-emerald-700">✓ right answer</span>}
              </span>
              {result && <span className="font-medium tabular-nums text-slate-700">{shown(n)}{width > 0 && <span className="ml-1 text-xs font-normal text-slate-500">({width}%)</span>}</span>}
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
  const pct = result?.percent_correct ?? null;
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-4">
        <CountdownRing seconds={left} total={total} />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-semibold leading-snug text-slate-900">{poll.prompt}</p>
          <p className="mt-1 text-sm text-slate-500">{left > 0 ? "Answers update every few seconds." : "Time is up. Collecting the last answers…"}</p>
        </div>
      </div>
      <Options question={question} result={result} />
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <StatTile label="Answered" value={result ? shown(result.answered) : "0"} />
        <StatTile label="Right" value={pct != null ? `${Math.round(pct)}%` : "–"}
          note={pct == null ? "shown once 5 have answered" : pct < 60 ? "worth going over" : "the class has it"}
          tone={pct == null ? "neutral" : pct < 60 ? "amber" : "green"} />
        <button type="button" className={`${secondaryButton} justify-center px-4 py-2`} onClick={onStop} disabled={stopping}>
          {stopping ? "Stopping…" : "Stop poll"}
        </button>
      </div>
      <p className="text-xs text-slate-400">Class totals only. Any number from 1 to 4 shows as "fewer than 5".</p>
    </div>
  );
}

function SuggestionCard({ card, now, busy, onAsk, onReject }: {
  card: Suggestion; now: number; busy: boolean; onAsk: (editedText?: string) => void; onReject: () => void;
}) {
  const { suggestion, question } = card;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(question?.item.prompt ?? "");
  const left = secondsUntil(suggestion.expires_at, now);
  const total = Math.max(1, Math.round((Date.parse(suggestion.expires_at) - Date.parse(suggestion.at)) / 1000));
  const tone = suggestion.reason === "follow_up" ? "amber" : suggestion.reason === "moment" ? "indigo" : "neutral";
  return (
    <div className="space-y-4" aria-live="polite">
      <div className="flex items-start gap-4">
        <CountdownRing seconds={left} total={total} size={52} />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium text-slate-700">On {suggestion.topic}</span>
            <Badge tone={tone}>{REASON[suggestion.reason]}</Badge>
          </div>
          {editing ? (
            <label className="block text-sm">
              <span className="sr-only">Question students will see</span>
              <textarea className={`block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 ${focusRing}`} rows={2}
                maxLength={300} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
              <span className="text-xs text-slate-500">The answer options stay the same.</span>
            </label>
          ) : (
            <p className="text-lg font-semibold leading-snug text-slate-900">{question?.item.prompt ?? "Question"}</p>
          )}
        </div>
      </div>
      <Options question={question ?? undefined} />
      <div className="flex flex-wrap items-center gap-2">
        {editing ? (
          <>
            <button type="button" className={`${primaryButton} px-4 py-2`} disabled={busy || !text.trim()} onClick={() => onAsk(text.trim())}>Ask this version</button>
            <button type="button" className={secondaryButton} onClick={() => setEditing(false)}>Cancel edit</button>
          </>
        ) : (
          <>
            <button type="button" className={`${primaryButton} px-5 py-2`} disabled={busy} onClick={() => onAsk()}>Ask</button>
            <button type="button" className={secondaryButton} disabled={busy} onClick={() => setEditing(true)}>Edit</button>
            <button type="button" className={secondaryButton} disabled={busy} onClick={onReject}>Reject</button>
          </>
        )}
        <span className="ml-auto text-xs text-slate-400">Disappears in {left} s if you do nothing</span>
      </div>
    </div>
  );
}

function AlertBanner({ alert, onDismiss }: { alert: PollAlert; onDismiss: () => void }) {
  const parts: string[] = [];
  if (alert.reasons.includes("low_correct") && alert.percent_correct !== null) parts.push(`Only ${Math.round(alert.percent_correct)}% got it right.`);
  if (alert.reasons.includes("confused") && alert.percent_confused !== null) parts.push(`${Math.round(alert.percent_confused)}% pressed "Still confused".`);
  return (
    <div role="alert" className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-gradient-to-r from-amber-50 to-white p-4 shadow-sm">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-amber-500 font-bold text-white" aria-hidden>!</span>
      <div className="flex-1">
        <p className="font-semibold text-amber-950">The class is struggling with this one</p>
        <p className="text-sm text-amber-900">{parts.join(" ")} Worth going over it again.</p>
      </div>
      <button type="button" className={`rounded-md px-2 text-sm text-amber-900 underline ${focusRing}`} onClick={onDismiss}>Dismiss</button>
    </div>
  );
}

function AfterPoll({ poll, summary, result }: { poll: Poll; summary: TopicSummary; result: PollResult | undefined }) {
  const pct = result?.percent_correct ?? null;
  return (
    <section className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50 via-white to-white p-5 shadow-sm" aria-live="polite">
      <Eyebrow tone="indigo">After the poll</Eyebrow>
      <p className="mt-1 text-sm text-slate-500">{poll.prompt}</p>
      <p className="mt-3 text-xl font-semibold leading-snug text-slate-900">{summary.text}</p>
      {pct != null && <Bar value={pct} tone={pct < 60 ? "amber" : "green"} className="mt-4 h-2.5" />}
      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-slate-600">
        {result && <span>Answered <strong className="tabular-nums text-slate-900">{shown(result.answered)}</strong></span>}
        {pct != null && <span>Right <strong className={`tabular-nums ${pct < 60 ? "text-amber-700" : "text-emerald-700"}`}>{Math.round(pct)}%</strong></span>}
        {result && <span>Asked "Why?" <strong className="tabular-nums text-slate-900">{shown(result.why)}</strong></span>}
        {poll.status === "stopped" && <Badge>Stopped early</Badge>}
        {summary.source === "template" && <span className="ml-auto"><Badge>Written from a template</Badge></span>}
      </div>
    </section>
  );
}

function Captions({ captions, partial, live }: { captions: string[]; partial: string; live: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [captions, partial]);
  return (
    <Card>
      <div className="mb-2 flex items-center gap-2">
        <Eyebrow>Live captions</Eyebrow>
        {live && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-500 motion-reduce:animate-none" aria-hidden />}
      </div>
      <div ref={box} className="max-h-96 min-h-40 space-y-2 overflow-y-auto pr-1 text-[0.95rem] leading-relaxed">
        {captions.length === 0 && !partial && (
          <p className="py-6 text-center text-sm text-slate-400">{live ? "Waiting for speech…" : "Captions appear here once you go live."}</p>
        )}
        {captions.map((text, i) => <p key={i} className="text-slate-800">{text}</p>)}
        {partial && <p className="text-slate-400">{partial}</p>}
      </div>
    </Card>
  );
}
