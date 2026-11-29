import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { USE_SAMPLES } from "../login/auth";
import type { Lecture } from "../shared/contracts";
import ClassResults from "./ClassResults";
import { getLecture, renameLecture, withRetry } from "./lectures";
import LiveSection from "./LiveSection";
import PrepareSection from "./PrepareSection";
import { Badge, focusRing, primaryButton, quietButton, secondaryButton } from "./ui";

// One page per lecture, one tab per job. Activities arrives in a later step.
const TABS = [
  { id: "prepare", label: "Prepare" },
  { id: "live", label: "Live" },
  { id: "results", label: "Results" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const STAGE_BADGE: Record<Lecture["stage"], { text: string; tone: "indigo" | "green" | "amber" | "red" }> = {
  uploaded: { text: "Preparing", tone: "indigo" },
  extracting: { text: "Preparing", tone: "indigo" },
  reviewing: { text: "Preparing", tone: "indigo" },
  building: { text: "Preparing", tone: "indigo" },
  awaiting_approval: { text: "One click left", tone: "amber" },
  ready: { text: "Ready", tone: "green" },
  failed: { text: "Failed", tone: "red" },
};

export default function DashboardPage() {
  const { lectureId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const [lecture, setLecture] = useState<Lecture | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    withRetry(() => getLecture(lectureId)).then(
      (l) => current && setLecture(l),
      () => current && setError("Could not load this lecture. Reload the page to try again."),
    );
    return () => {
      current = false;
    };
  }, [lectureId]);

  const asked = params.get("tab");
  const tab: Tab = TABS.some((t) => t.id === asked)
    ? (asked as Tab)
    : lecture?.stage === "ready" ? "live" : "prepare"; // a lecture still preparing opens on its progress
  const go = (t: Tab) => setParams({ tab: t }, { replace: true });
  const onStage = useCallback((stage: Lecture["stage"]) => setLecture((l) => (l && l.stage !== stage ? { ...l, stage } : l)), []);

  return (
    // The app frame is 48rem wide; this page needs more room, so it widens itself from the middle.
    <div className="relative left-1/2 w-[min(78rem,calc(100vw-2.5rem))] -translate-x-1/2 rounded-3xl bg-slate-50 p-4 ring-1 ring-slate-200/70 sm:p-6">
      <header className="mb-5 flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1">
          <Link to="/lecturer" className={`${quietButton} mb-1`}>← Your lectures</Link>
          {lecture ? <Title lecture={lecture} onRenamed={setLecture} /> : <h1 className="text-2xl font-semibold text-slate-900">{error || "Loading…"}</h1>}
        </div>
        <nav aria-label="Lecture sections" className="flex gap-1 rounded-xl bg-white p-1 shadow-sm ring-1 ring-slate-200">
          {TABS.map((t) => (
            <button key={t.id} type="button" aria-current={tab === t.id ? "page" : undefined} onClick={() => go(t.id)}
              className={`rounded-lg px-4 py-1.5 text-sm font-medium transition-colors motion-reduce:transition-none ${tab === t.id ? "bg-indigo-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"} ${focusRing}`}>
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      {lecture && tab === "prepare" && <PrepareSection lecture={lecture} onStage={onStage} onGoLive={() => go("live")} />}
      {/* Hidden, not removed, on other tabs: looking at results must not end the live session. */}
      <div hidden={tab !== "live"}>
        {USE_SAMPLES ? (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-slate-500">
            Live mode needs the server. Run the app with VITE_USE_SAMPLES=false.
          </p>
        ) : (
          <LiveSection lectureId={lectureId} />
        )}
      </div>
      {tab === "results" && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <ClassResults lectureId={lectureId} />
        </div>
      )}
    </div>
  );
}

/** The lecture's title, with a pencil to rename it. */
function Title({ lecture, onRenamed }: { lecture: Lecture; onRenamed: (l: Lecture) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(lecture.title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const badge = STAGE_BADGE[lecture.stage];

  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  async function save(e: FormEvent) {
    e.preventDefault();
    const title = text.trim();
    if (!title || title === lecture.title) {
      setEditing(false);
      return;
    }
    setSaving(true);
    setError("");
    try {
      onRenamed(await renameLecture(lecture.id, title));
      setEditing(false);
    } catch {
      setError("The new name was not saved. Try again.");
    }
    setSaving(false);
  }

  if (editing) {
    return (
      <form onSubmit={save} className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="lecture-title">Lecture title</label>
        <input id="lecture-title" ref={input} value={text} onChange={(e) => setText(e.target.value)} maxLength={200} required
          className={`min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xl font-semibold text-slate-900 ${focusRing}`} />
        <button className={primaryButton} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
        <button type="button" className={secondaryButton} onClick={() => { setEditing(false); setText(lecture.title); setError(""); }}>Cancel</button>
        {error && <p role="alert" className="w-full text-sm text-rose-700">{error}</p>}
      </form>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <h1 className="min-w-0 truncate text-2xl font-semibold text-slate-900">{lecture.title}</h1>
      <button type="button" className={`${quietButton} rounded-md p-1`} onClick={() => { setText(lecture.title); setEditing(true); }} aria-label="Rename lecture" title="Rename">
        <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M13.5 3.5l3 3L7 16l-3.5.5L4 13z" />
        </svg>
      </button>
      <Badge tone={badge.tone}>{badge.text}</Badge>
    </div>
  );
}
