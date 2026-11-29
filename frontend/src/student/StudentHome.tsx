import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import type { Lecture } from "../shared/contracts";
import "./student.css";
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

  if (error) return <LoadError error={error} />;

  return (
    <section>
      <h1 className="page-title">Your lectures</h1>
      {sample && <p className="note">Showing sample data.</p>}
      {lectures === null && <p className="note">Loading…</p>}
      {lectures?.length === 0 && <p className="note">No games yet. They appear here once your lecturer releases them.</p>}
      <ul className="st-lectures">
        {lectures?.map((l) => (
          <li key={l.id}>
            <Link to={`/student/lectures/${encodeURIComponent(l.id)}`} className="textlink focus-ring">{l.title}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
