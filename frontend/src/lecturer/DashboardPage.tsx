import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { focusRing, quietButton } from "../games/ui";
import { USE_SAMPLES } from "../login/auth";
import type { Lecture } from "../shared/contracts";
import ClassResults from "./ClassResults";
import { getLecture, withRetry } from "./lectures";
import LiveSection from "./LiveSection";

// One page per lecture, one tab per job. Prepare and Activities arrive in later steps.
const TABS = [
  { id: "live", label: "Live" },
  { id: "results", label: "Results" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export default function DashboardPage() {
  const { lectureId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.some((t) => t.id === params.get("tab")) ? (params.get("tab") as Tab) : "live";
  const [lecture, setLecture] = useState<Lecture | null>(null);

  useEffect(() => {
    let current = true;
    withRetry(() => getLecture(lectureId)).then((l) => current && setLecture(l), () => undefined);
    return () => {
      current = false;
    };
  }, [lectureId]);

  return (
    // The app frame is 48rem wide; this page needs more room, so it widens itself from the middle.
    <div className="relative left-1/2 w-[min(76rem,calc(100vw-2.5rem))] -translate-x-1/2">
      <header className="mb-4 flex flex-wrap items-end gap-x-6 gap-y-2">
        <div className="min-w-0 flex-1">
          <Link to="/lecturer" className={`${quietButton} mb-1`}>← Your lectures</Link>
          <h1 className="truncate text-2xl font-semibold text-slate-900">{lecture?.title ?? "Lecture"}</h1>
        </div>
        <nav aria-label="Lecture sections" className="flex gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
          {TABS.map((t) => (
            <button key={t.id} type="button" aria-current={tab === t.id ? "page" : undefined}
              onClick={() => setParams({ tab: t.id }, { replace: true })}
              className={`rounded-lg px-4 py-1.5 text-sm font-medium ${tab === t.id ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600 hover:text-slate-900"} ${focusRing}`}>
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      {/* Hidden, not removed, on other tabs: looking at results must not end the live session. */}
      <div hidden={tab !== "live"}>
        {USE_SAMPLES ? (
          <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-slate-500">
            Live mode needs the server. Run the app with VITE_USE_SAMPLES=false.
          </p>
        ) : (
          <LiveSection lectureId={lectureId} />
        )}
      </div>
      {tab === "results" && <ClassResults lectureId={lectureId} />}
    </div>
  );
}
