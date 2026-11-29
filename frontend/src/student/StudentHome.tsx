import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { Lecture } from "../shared/contracts";
import { getLectures } from "./data";
import LoadError from "./LoadError";
import "./student.css";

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
      <section className="stu">
        <LoadError error={error} />
      </section>
    );
  }

  return (
    <section className="stu">
      <div className="stu-head">
        <h1 className="page-title">Your lectures</h1>
      </div>
      {sample && <p className="note stu-msg">Showing sample data.</p>}
      {lectures === null && <p className="note stu-msg">Loading…</p>}
      {lectures?.length === 0 && <p className="note stu-msg">No games yet. They appear here once your lecturer releases them.</p>}
      <ul className="stu-list">
        {lectures?.map((l) => (
          <li key={l.id}>
            <Link to={`/student/lectures/${encodeURIComponent(l.id)}`} className="textlink focus-ring">
              {l.title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
