import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { USE_SAMPLES } from "../login/auth";
import type { Event as PipelineEvent, Lecture, Stage } from "../shared/contracts";
import { isLastStage, listLectures, uploadLecture, watchProgress, withRetry } from "./lectures";
import "./upload.css";

const STEPS: { stage: Stage; label: string }[] = [
  { stage: "uploaded", label: "Reading slides" },
  { stage: "extracting", label: "Finding facts" },
  { stage: "reviewing", label: "Checking facts" },
  { stage: "awaiting_approval", label: "Your approval" },
];

export default function UploadPage() {
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [lecture, setLecture] = useState<Lecture | null>(null);
  const [events, setEvents] = useState<PipelineEvent[]>([]);
  const [connection, setConnection] = useState<"open" | "retrying" | "lost">("open");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  function pick(chosen: File | null) {
    if (!chosen) return;
    if (!chosen.name.toLowerCase().endsWith(".pdf")) {
      setFile(null);
      setError("That is not a PDF. Export your slides as a PDF first.");
      return;
    }
    setError("");
    setFile(chosen);
  }

  const lectureId = lecture?.id;
  useEffect(() => {
    if (!lectureId) return;
    setEvents([]);
    setConnection("open");
    return watchProgress(lectureId, (e) => setEvents((all) => [...all, e]), setConnection);
  }, [lectureId]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!file || !file.name.toLowerCase().endsWith(".pdf")) {
      setError("Choose a PDF file. You can export PowerPoint slides as a PDF.");
      return;
    }
    setBusy(true);
    try {
      setLecture(await uploadLecture(file, title.trim()));
    } catch {
      setError("The upload did not work. Please try again.");
    }
    setBusy(false);
  }

  if (!lecture) {
    return (
      <div className="upload">
        <form onSubmit={submit} className="upload-form">
          <h1 className="page-title">Upload lecture slides</h1>
          {USE_SAMPLES && (
            <p className="note">Sample mode: your file stays in this browser and the progress is made up.</p>
          )}
          <label className="field">
            Lecture title
            <input value={title} onChange={(e) => setTitle(e.target.value)} pattern=".*\S.*" required />
          </label>
          <span>Slides (PDF)</span>
          <label
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); pick(e.dataTransfer.files?.[0] ?? null); }}
            className={`upload-drop${dragging ? " is-dragging" : file ? " has-file" : ""}`}>
            <input className="sr-only" type="file" accept=".pdf" onChange={(e) => pick(e.target.files?.[0] ?? null)} />
            {file ? (
              <>
                <span>Selected: {file.name}</span>
                <span className="textlink">change</span>
              </>
            ) : (
              <>
                <span className="textlink">Choose file</span>
                <span className="note">or drag it here</span>
              </>
            )}
          </label>
          <p className="note upload-help">PDF with selectable text. Export PowerPoint slides as PDF first.</p>
          {error && <p role="alert" className="error">{error}</p>}
          <button className="btn focus-ring" disabled={busy || !file}>
            {busy ? "Uploading..." : "Upload slides"}
          </button>
        </form>
        <YourLectures onWatch={setLecture} />
      </div>
    );
  }

  const stage = events.at(-1)?.stage ?? lecture.stage;
  const failed = stage === "failed";
  // "building" and "ready" come after approval, so every step here is done by then.
  const current = stage === "building" || stage === "ready" ? STEPS.length : STEPS.findIndex((s) => s.stage === stage);

  return (
    <section className="upload">
      <h1 className="page-title">{lecture.title}</h1>
      {!failed && (
        <ol className="upload-steps">
          {STEPS.map((step, i) => (
            <li key={step.stage} aria-current={i === current ? "step" : undefined}
              className={i > current ? "is-later" : undefined}>
              {step.label}
              {i < current && " (done)"}
              {i === current && (step.stage === "awaiting_approval" ? " (needed)" : " (working)")}
            </li>
          ))}
        </ol>
      )}
      <div aria-live="polite" className="section">
        <h2>What the agents are doing</h2>
        <ul className="upload-log">
          {events.map((e, i) => (
            <li key={i}>{e.agent}: {e.message}</li>
          ))}
        </ul>
      </div>
      {failed && <p role="alert" className="error upload-after">Processing failed. Upload the slides again.</p>}
      {connection !== "open" && !isLastStage(stage) && (
        <p role="alert" className="error upload-after">
          {connection === "retrying" ? "Connection lost. Reconnecting..." : "Progress updates stopped. Reload the page."}
        </p>
      )}
      {stage === "awaiting_approval" && (
        <div className="upload-after">
          <p>Nothing reaches students until you approve it.</p>
          <Link className="btn focus-ring" to={`/lecturer/lectures/${lecture.id}/approve`}>
            Review the facts
          </Link>
        </div>
      )}
      {failed && (
        <button className="textlink focus-ring" onClick={() => { setLecture(null); setEvents([]); setFile(null); }}>
          Upload again
        </button>
      )}
    </section>
  );
}

const STAGE_LABEL: Record<Stage, string> = {
  uploaded: "Processing",
  extracting: "Processing",
  reviewing: "Processing",
  awaiting_approval: "Needs your approval",
  building: "Building games",
  ready: "Games built",
  failed: "Processing failed",
};

/** The lecturer's own lectures, newest first, each with the next thing to do. */
function YourLectures({ onWatch }: { onWatch: (lecture: Lecture) => void }) {
  const [lectures, setLectures] = useState<Lecture[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    withRetry(listLectures).then(
      (all) => { if (current) setLectures(all); },
      () => { if (current) setError("Could not load your lectures. Reload the page to try again."); },
    );
    return () => { current = false; };
  }, []);

  return (
    <section className="section" aria-labelledby="your-lectures">
      <h2 id="your-lectures">Your lectures</h2>
      {error && <p role="alert" className="error">{error}</p>}
      {!lectures && !error && <p>Loading your lectures...</p>}
      {lectures?.length === 0 && <p>No lectures yet. Upload your first slides above.</p>}
      {!!lectures?.length && (
        <table className="list">
          <thead>
            <tr>
              <th scope="col">Title</th>
              <th scope="col">Status</th>
              <th scope="col">Links</th>
            </tr>
          </thead>
          <tbody>
            {lectures.map((l) => (
              <tr key={l.id}>
                <td>{l.title}</td>
                <td className={l.stage === "awaiting_approval" ? "status-waiting" : l.stage === "failed" ? "status-failed" : undefined}>
                  {STAGE_LABEL[l.stage]}
                </td>
                <td>
                  <div className="links">
                    {l.stage === "awaiting_approval" && (
                      <Link className="focus-ring" to={`/lecturer/lectures/${l.id}/approve`}>Review the facts</Link>
                    )}
                    {(l.stage === "ready" || l.stage === "building") && (
                      <>
                        <Link className="focus-ring" to={`/lecturer/lectures/${l.id}/release`}>Games</Link>
                        <Link className="focus-ring" to={`/lecturer/lectures/${l.id}/dashboard`}>Class results</Link>
                        <Link className="focus-ring" to={`/lecturer/lectures/${l.id}/approve`}>Facts</Link>
                      </>
                    )}
                    {["uploaded", "extracting", "reviewing"].includes(l.stage) && (
                      <button className="focus-ring" onClick={() => onWatch(l)}>Watch progress</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
