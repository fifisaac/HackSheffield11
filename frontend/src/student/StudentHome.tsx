import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { Lecture } from "../shared/contracts";
import { focusRing } from "../games/ui";
import { getLectures } from "./data";
import LoadError from "./LoadError";

export default function StudentHome() {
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
      <h1 className="mb-2 text-base font-semibold text-slate-900">Your lectures</h1>
      {sample && <p className="mb-2 text-xs text-slate-500">Showing sample data.</p>}
      {lectures === null && <p className="text-slate-500">Loading…</p>}
      {lectures?.length === 0 && <p className="text-slate-500">No games yet. They appear here once your lecturer releases them.</p>}
      <ul className="divide-y divide-slate-200 rounded border border-slate-200">
        {lectures?.map((l) => (
          <li key={l.id}>
            <Link to={`/student/lectures/${encodeURIComponent(l.id)}`} className={`block px-3 py-2 hover:bg-slate-50 ${focusRing}`}>
              {l.title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
