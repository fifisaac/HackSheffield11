import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { USE_SAMPLES } from "../login/auth";
import type { Event as PipelineEvent, Lecture, Stage } from "../shared/contracts";
import { isLastStage, uploadLecture, watchProgress } from "./lectures";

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
      <form onSubmit={submit} className="space-y-4">
        <h1 className="text-xl font-semibold">Upload lecture slides</h1>
        {USE_SAMPLES && (
          <p className="text-sm text-gray-600">Sample mode: your file stays in this browser and the progress is made up.</p>
        )}
        <label className="block">
          Lecture title
          <input className="mt-1 block w-full rounded border border-gray-400 px-3 py-2" value={title}
            onChange={(e) => setTitle(e.target.value)} pattern=".*\S.*" required />
        </label>
        <label className="block">
          Slides (PDF with selectable text)
          <input className="mt-1 block w-full" type="file" accept="application/pdf,.pdf"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)} required />
        </label>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <button className="rounded bg-gray-900 px-4 py-2 text-white disabled:opacity-50" disabled={busy}>
          {busy ? "Uploading..." : "Upload slides"}
        </button>
      </form>
    );
  }

  const stage = events.at(-1)?.stage ?? lecture.stage;
  const failed = stage === "failed";
  // "building" and "ready" come after approval, so every step here is done by then.
  const current = stage === "building" || stage === "ready" ? STEPS.length : STEPS.findIndex((s) => s.stage === stage);

  return (
    <section className="space-y-4">
      <h1 className="text-xl font-semibold">{lecture.title}</h1>
      {!failed && (
        <ol className="space-y-1">
          {STEPS.map((step, i) => (
            <li key={step.stage} aria-current={i === current ? "step" : undefined}
              className={i === current ? "font-semibold" : i > current ? "text-gray-500" : ""}>
              {step.label}
              {i < current && " (done)"}
              {i === current && (step.stage === "awaiting_approval" ? " (needed)" : " (working)")}
            </li>
          ))}
        </ol>
      )}
      <div aria-live="polite">
        <h2 className="font-semibold">What the agents are doing</h2>
        <ul className="text-sm text-gray-700">
          {events.map((e, i) => (
            <li key={i}>{e.agent}: {e.message}</li>
          ))}
        </ul>
      </div>
      {failed && <p role="alert" className="text-red-700">Processing failed. Upload the slides again.</p>}
      {connection !== "open" && !isLastStage(stage) && (
        <p role="alert" className="text-red-700">
          {connection === "retrying" ? "Connection lost. Reconnecting..." : "Progress updates stopped. Reload the page."}
        </p>
      )}
      {stage === "awaiting_approval" && (
        <>
          <p>Nothing reaches students until you approve it.</p>
          <Link className="inline-block rounded bg-gray-900 px-4 py-2 text-white" to={`/lecturer/lectures/${lecture.id}/approve`}>
            Review the facts
          </Link>
        </>
      )}
      {failed && (
        <button className="block underline" onClick={() => { setLecture(null); setEvents([]); setFile(null); }}>
          Upload again
        </button>
      )}
    </section>
  );
}
