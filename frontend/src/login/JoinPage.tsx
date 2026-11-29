import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { JoinOut, User } from "../shared/contracts";
import { USE_SAMPLES } from "./auth";

// Scanning the lecture's QR code lands here: the student becomes an anonymous guest of that one
// lecture and goes straight to its page. No name, email or password.

const GO_AFTER_MS = 1600; // long enough to read the anonymity line

type State =
  | { kind: "checking" }
  | { kind: "lecturer" } // this browser is logged in as a lecturer
  | { kind: "joining" }
  | { kind: "joined"; lectureId: string }
  | { kind: "error"; title: string; text: string };

async function post(path: string): Promise<{ status: number; body: unknown }> {
  const r = await fetch(`/api${path}`, { method: "POST", credentials: "same-origin" });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}

function problem(status: number): { title: string; text: string } {
  if (status === 410) return { title: "This lecture has ended", text: "Thanks for taking part. Ask your lecturer if a new session is starting." };
  if (status === 403) return { title: "Joining is closed", text: "Your lecturer has stopped new joins. Ask them to open it again." };
  if (status === 404) return { title: "This code is not valid", text: "Check the code with your lecturer, or scan the QR code again." };
  return { title: "Could not join", text: "Check your connection and try again." };
}

export default function JoinPage() {
  const { code = "" } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState<State>({ kind: "checking" });
  const timer = useRef<number>(undefined);

  const join = useCallback(async () => {
    setState({ kind: "joining" });
    try {
      const r = await post(`/join/${encodeURIComponent(code)}`);
      if (r.status !== 200) return setState({ kind: "error", ...problem(r.status) });
      const { lecture_id } = r.body as JoinOut;
      setState({ kind: "joined", lectureId: lecture_id });
      timer.current = window.setTimeout(() => navigate(`/student/lectures/${encodeURIComponent(lecture_id)}`, { replace: true }), GO_AFTER_MS);
    } catch {
      setState({ kind: "error", ...problem(0) });
    }
  }, [code, navigate]);

  useEffect(() => {
    if (USE_SAMPLES) return;
    let current = true;
    fetch("/api/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<User>) : null))
      .catch(() => null)
      .then((me) => {
        if (!current) return;
        if (me?.role === "lecturer") setState({ kind: "lecturer" });
        else join();
      });
    return () => {
      current = false;
      window.clearTimeout(timer.current);
    };
  }, [join]);

  return (
    <section className="mx-auto mt-6 max-w-sm rounded-3xl border border-slate-200 bg-white p-6 text-center text-slate-700 shadow-sm">
      <p className="text-[0.7rem] font-semibold uppercase tracking-wide text-indigo-600">Joining your lecture</p>

      {USE_SAMPLES ? (
        <p className="mt-3">Joining needs the server. Run the app with VITE_USE_SAMPLES=false.</p>
      ) : state.kind === "lecturer" ? (
        <>
          <h1 className="mt-2 text-xl font-semibold text-slate-900">You are logged in as a lecturer</h1>
          <p className="mt-2 text-sm">Joining as a student logs you out on this browser. Use a phone or a private window instead.</p>
          <div className="mt-5 grid gap-2">
            <button type="button" className="min-h-12 rounded-xl bg-indigo-600 px-4 font-medium text-white hover:bg-indigo-700" onClick={join}>
              Join as a student anyway
            </button>
            <Link to="/lecturer" className="min-h-12 rounded-xl border border-slate-200 px-4 py-3 font-medium text-slate-700 hover:bg-slate-50">Back to my lectures</Link>
          </div>
        </>
      ) : state.kind === "error" ? (
        <>
          <h1 className="mt-2 text-xl font-semibold text-slate-900">{state.title}</h1>
          <p className="mt-2 text-sm">{state.text}</p>
        </>
      ) : (
        <>
          <span className="mx-auto mt-4 grid h-14 w-14 place-items-center rounded-full bg-indigo-50 text-indigo-600" aria-hidden>
            {state.kind === "joined" ? (
              <svg viewBox="0 0 20 20" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M4.5 10.5l3.5 3.5 7.5-8" /></svg>
            ) : (
              <svg className="h-7 w-7 animate-spin motion-reduce:animate-none" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" /><path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>
            )}
          </span>
          <h1 className="mt-3 text-xl font-semibold text-slate-900" aria-live="polite">{state.kind === "joined" ? "You're in" : "Joining…"}</h1>
          <p className="mt-3 rounded-xl bg-slate-50 px-4 py-3 text-sm">
            <strong className="text-slate-900">You're anonymous.</strong> Your lecturer only sees class totals.
          </p>
          {state.kind === "joined" && (
            <button type="button" className="mt-4 min-h-12 w-full rounded-xl bg-indigo-600 px-4 font-medium text-white hover:bg-indigo-700"
              onClick={() => navigate(`/student/lectures/${encodeURIComponent(state.lectureId)}`, { replace: true })}>
              Continue
            </button>
          )}
        </>
      )}
    </section>
  );
}
