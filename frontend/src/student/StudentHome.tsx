import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import type { Lecture } from "../shared/contracts";
import { focusRing } from "../games/ui";
import { useSession } from "../shared/session";
import { getLectures } from "./data";
import LoadError from "./LoadError";

export default function StudentHome() {
  const guestOf = useSession().check?.user?.lecture_id;
  if (guestOf) return <Navigate to={`/student/lectures/${encodeURIComponent(guestOf)}`} replace />; // guests have one lecture
  return <LectureList />;
}

function LectureList() {
  const [lectures, setLectures] = useState<Lecture[] | null>(null);
  const [sample, setSample] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    getLectures().then(
      (r) => {
        setLectures(r.data);
        setSample(r.sample);
      },
      setError,
    );
  }, []);

  if (error) {
    return (
      <section className="max-w-sm text-sm">
        <LoadError error={error} />
      </section>
    );
  }

  return (
    <section className="max-w-sm text-sm text-slate-700">
      <p className="text-[0.7rem] font-semibold uppercase tracking-wide text-indigo-600">Lecture games</p>
      <h1 className="mb-3 text-lg font-semibold text-slate-900">Your lectures</h1>
      {sample && <p className="mb-3 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800">Showing sample data.</p>}
      {lectures === null && <p className="py-6 text-center text-slate-400">Loading…</p>}
      {lectures?.length === 0 && (
        <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-slate-500">
          No games yet. They appear here once your lecturer releases them.
        </p>
      )}
      <ul className="space-y-2">
        {lectures?.map((l) => (
          <li key={l.id}>
            <Link
              to={`/student/lectures/${encodeURIComponent(l.id)}`}
              className={`group flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm transition-colors duration-150 hover:border-indigo-300 hover:bg-indigo-50/40 motion-reduce:transition-none ${focusRing}`}
            >
              <span className="min-w-0 flex-1 truncate font-medium text-slate-900">{l.title}</span>
              <svg
                aria-hidden
                viewBox="0 0 16 16"
                className="h-4 w-4 shrink-0 text-slate-300 group-hover:text-indigo-500"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
              >
                <path d="M6 3.5L10.5 8 6 12.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
