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
      <form onSubmit={submit} className="space-y-4">
        <h1 className="text-xl font-semibold">Upload lecture slides</h1>
        {USE_SAMPLES && (
          <p className="text-sm text-gray-600">Sample mode: your file stays in this browser and the progress is made up.</p>
        )}
        <label className="block">
          Step 1: lecture title
          <input className="mt-1 block w-full rounded border border-gray-400 px-3 py-2" value={title}
            onChange={(e) => setTitle(e.target.value)} pattern=".*\S.*" required />
        </label>
        <div>
          <span className="block">Step 2: choose your slides</span>
          <label
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); pick(e.dataTransfer.files?.[0] ?? null); }}
            className={`mt-1 flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 border-dashed px-4 py-8 text-center
              focus-within:outline focus-within:outline-2 focus-within:outline-gray-900
              ${dragging ? "border-gray-900 bg-gray-100" : file ? "border-green-700 bg-green-50" : "border-gray-400 hover:bg-gray-50"}`}>
            <input className="sr-only" type="file" accept=".pdf" onChange={(e) => pick(e.target.files?.[0] ?? null)} />
            {file ? (
              <>
                <span className="font-semibold">Selected: {file.name}</span>
                <span className="text-sm text-gray-600">Click to choose a different file</span>
              </>
            ) : (
              <>
                <span className="font-semibold">Click to choose a PDF, or drag it here</span>
                <span className="text-sm text-gray-600">PDF with selectable text. Export PowerPoint slides as PDF first.</span>
              </>
            )}
          </label>
        </div>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <button className="rounded bg-gray-900 px-4 py-2 text-white disabled:cursor-not-allowed disabled:opacity-40"
          disabled={busy || !file}>
          {busy ? "Uploading..." : file ? "Step 3: upload slides" : "Choose a PDF first"}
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
