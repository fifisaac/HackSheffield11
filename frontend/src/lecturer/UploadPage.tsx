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
    <div className="space-y-8 text-slate-700">
      <Card>
        <form onSubmit={submit} className="space-y-4">
          <div>
            <Eyebrow tone="indigo">New lecture</Eyebrow>
            <h1 className="text-2xl font-semibold text-slate-900">Upload your slides</h1>
            <p className="mt-1 text-sm text-slate-500">
              We read them, check every fact against your slides, and get questions and games ready. Nothing reaches students until you launch it.
            </p>
            {USE_SAMPLES && <p className="mt-2 text-xs text-slate-500">Sample mode: your file stays in this browser and the progress is made up.</p>}
          </div>

          <label
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); pick(e.dataTransfer.files?.[0] ?? null); }}
            className={`flex cursor-pointer flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-4 py-10 text-center transition-colors motion-reduce:transition-none
              focus-within:ring-2 focus-within:ring-indigo-500 focus-within:ring-offset-2
              ${dragging ? "border-indigo-500 bg-indigo-50" : file ? "border-emerald-400 bg-emerald-50/60" : "border-slate-300 bg-slate-50 hover:border-indigo-300 hover:bg-indigo-50/40"}`}>
            <input className="sr-only" type="file" accept=".pdf" onChange={(e) => pick(e.target.files?.[0] ?? null)} />
            <span className={`grid h-12 w-12 place-items-center rounded-full ${file ? "bg-emerald-100 text-emerald-700" : "bg-white text-indigo-600 shadow-sm"}`} aria-hidden>
              {file ? (
                <svg viewBox="0 0 20 20" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4.5 10.5l3.5 3.5 7.5-8" /></svg>
              ) : (
                <svg viewBox="0 0 20 20" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13V4M6.5 7.5L10 4l3.5 3.5M4 13v2.5h12V13" /></svg>
              )}
            </span>
            {file ? (
              <>
                <span className="font-semibold text-slate-900">{file.name}</span>
                <span className="text-sm text-slate-500">Click to choose a different file</span>
              </>
            ) : (
              <>
                <span className="font-semibold text-slate-900">Drop your slides here, or click to choose</span>
                <span className="text-sm text-slate-500">A PDF with selectable text. Export PowerPoint slides as PDF first.</span>
              </>
            )}
          </label>

          {file && (
            <label className="block text-sm font-medium text-slate-700">
              Lecture title
              <input className={`mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 ${focusRing}`}
                value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required />
              <span className="mt-1 block text-xs font-normal text-slate-500">Taken from the file name. You can change it now or later.</span>
            </label>
          )}

          {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">{error}</p>}
          <button className={`${primaryButton} px-5 py-2 text-base`} disabled={busy || !file}>
            {busy ? <><Spinner className="h-4 w-4 text-white" /> Uploading…</> : file ? "Upload and prepare" : "Choose a PDF first"}
          </button>
        </form>
      </Card>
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
    <section className="space-y-3" aria-labelledby="your-lectures">
      <h2 id="your-lectures" className="text-lg font-semibold text-slate-900">Your lectures</h2>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {!lectures && !error && <p className="text-sm text-slate-500">Loading your lectures…</p>}
      {lectures?.length === 0 && <p className="text-sm text-slate-500">No lectures yet. Upload your first slides above.</p>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {lectures?.map((l) => {
          const status = STATUS[l.stage];
          const base = `/lecturer/lectures/${l.id}/dashboard`;
          return (
            <li key={l.id} className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition-shadow hover:shadow-md motion-reduce:transition-none">
              <div className="flex items-start gap-2">
                <p className="min-w-0 flex-1 font-semibold text-slate-900">{l.title}</p>
                <Badge tone={status.tone}>{status.text}</Badge>
              </div>
              <div className="mt-auto flex flex-wrap gap-2">
                {l.stage === "ready" ? (
                  <>
                    <Link className={primaryButton} to={`${base}?tab=live`}>Go live</Link>
                    <Link className={secondaryButton} to={`${base}?tab=prepare`}>Open</Link>
                    <Link className={secondaryButton} to={`${base}?tab=results`}>Results</Link>
                  </>
                ) : (
                  <Link className={l.stage === "awaiting_approval" ? primaryButton : secondaryButton} to={`${base}?tab=prepare`}>
                    {l.stage === "awaiting_approval" ? "Finish preparing" : l.stage === "failed" ? "See what happened" : "Watch progress"}
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
