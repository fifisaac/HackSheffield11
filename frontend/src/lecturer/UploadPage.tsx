import "./upload.css";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { USE_SAMPLES } from "../login/auth";
import type { Lecture, Stage } from "../shared/contracts";
import { listLectures, uploadLecture, withRetry } from "./lectures";
import { titleFromFile } from "./progress";
import { Badge, Card, Eyebrow, focusRing, primaryButton, secondaryButton, Spinner, type Tone } from "./ui";

export default function UploadPage() {
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const autoTitle = useRef(""); // the title made from the last file, so a typed one is never replaced

  function pick(chosen: File | null) {
    if (!chosen) return;
    if (!chosen.name.toLowerCase().endsWith(".pdf")) {
      setFile(null);
      setError("That is not a PDF. Export your slides as a PDF first.");
      return;
    }
    setError("");
    setFile(chosen);
    const made = titleFromFile(chosen.name);
    if (!title.trim() || title === autoTitle.current) setTitle(made);
    autoTitle.current = made;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!file) {
      setError("Choose a PDF file. You can export PowerPoint slides as a PDF.");
      return;
    }
    if (!title.trim()) {
      setError("Give the lecture a title.");
      return;
    }
    setBusy(true);
    try {
      const lecture = await uploadLecture(file, title.trim());
      navigate(`/lecturer/lectures/${lecture.id}/dashboard?tab=prepare`);
    } catch {
      setError("The upload did not work. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div>
      <form onSubmit={submit}>
        <h1 className="page-title">Upload your slides</h1>
        <p className="note up-intro">
          We read them, check every fact against your slides, and get questions and games ready. Nothing reaches students until you launch it.
        </p>
        {USE_SAMPLES && <p className="note">Sample mode: your file stays in this browser and the progress is made up.</p>}
        <label
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); pick(e.dataTransfer.files?.[0] ?? null); }}
          className={`up-drop${dragging ? " up-over" : ""}`}>
          <input className="sr-only" type="file" accept=".pdf" onChange={(e) => pick(e.target.files?.[0] ?? null)} />
          <span className="textlink">{file ? "Change file" : "Choose file"}</span>
          <span className="note">{file ? file.name : "or drag a PDF here (export PowerPoint slides as PDF first)"}</span>
        </label>
        {file && (
          <label className="field">
            Lecture title
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required />
            <span className="note">Taken from the file name. You can change it now or later.</span>
          </label>
        )}
        {error && <p role="alert" className="error">{error}</p>}
        <button className={primaryButton} disabled={busy || !file}>
          {busy ? "Uploading…" : "Upload and prepare"}
        </button>
      </form>
      <YourLectures />
    </div>
  );
}

const STATUS: Record<Stage, { text: string; tone: Tone }> = {
  uploaded: { text: "Preparing…", tone: "indigo" },
  extracting: { text: "Preparing…", tone: "indigo" },
  reviewing: { text: "Preparing…", tone: "indigo" },
  building: { text: "Preparing…", tone: "indigo" },
  awaiting_approval: { text: "One click left", tone: "amber" },
  ready: { text: "Ready", tone: "green" },
  failed: { text: "Failed", tone: "red" },
};

/** The lecturer's own lectures, newest first. */
function YourLectures() {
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
      {!lectures && !error && <p className="note">Loading your lectures…</p>}
      {lectures?.length === 0 && <p className="note">No lectures yet. Upload your first slides above.</p>}
      <table className="list">
        <tbody>
          {lectures?.map((l) => {
            const status = STATUS[l.stage];
            const base = `/lecturer/lectures/${l.id}/dashboard`;
            return (
              <tr key={l.id}>
                <td>{l.title}</td>
                <td><Badge tone={status.tone}>{status.text}</Badge></td>
                <td>
                  <span className="links">
                    {l.stage === "ready" ? (
                      <>
                        <Link to={`${base}?tab=live`}>Go live</Link>
                        <Link to={`${base}?tab=prepare`}>Open</Link>
                        <Link to={`${base}?tab=results`}>Results</Link>
                      </>
                    ) : (
                      <Link to={`${base}?tab=prepare`}>
                        {l.stage === "awaiting_approval" ? "Finish preparing" : l.stage === "failed" ? "See what happened" : "Watch progress"}
                      </Link>
                    )}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
