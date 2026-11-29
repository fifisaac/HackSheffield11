import { useCallback, useEffect, useState } from "react";
import type { JoinSession } from "../shared/contracts";
import { joinLink, loadSession, prettyCode, startSession, stopJoins } from "./live";
import QrCode from "./QrCode";
import { Appear, Badge, Card, Eyebrow, primaryButton, quietButton, secondaryButton } from "./ui";

const REFRESH_MS = 3000; // the joined count while joins are open

/** "Let students join": the QR code, the code, the link and how many joined (a number, never who). */
export default function JoinCard({ lectureId, session, onSession }: {
  lectureId: string; session: JoinSession | null | undefined; onSession: (s: JoinSession | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async () => {
    try {
      onSession(await loadSession(lectureId));
    } catch {
      // Next time.
    }
  }, [lectureId, onSession]);

  useEffect(() => {
    if (!session || session.ended) return;
    const t = window.setInterval(() => document.visibilityState === "visible" && refresh(), REFRESH_MS);
    return () => window.clearInterval(t);
  }, [session, refresh]);

  async function run(fn: () => Promise<JoinSession>) {
    setBusy(true);
    setError("");
    try {
      onSession(await fn());
    } catch {
      setError("That did not work. Try again.");
    }
    setBusy(false);
  }

  if (session === undefined) return null; // still loading

  if (!session || session.ended) {
    return (
      <Card>
        <Eyebrow tone="indigo">Students</Eyebrow>
        <p className="mt-1 font-semibold text-slate-900">{session?.ended ? "This lecture has ended" : "Let students join"}</p>
        <p className="mt-1 text-sm text-slate-500">
          {session?.ended
            ? `${session.joined} joined. Start a new session to open it again with a new code.`
            : "Shows a QR code. Students scan it and join anonymously: no names, no accounts."}
        </p>
        <button type="button" className={`${primaryButton} mt-3 px-4 py-2`} disabled={busy} onClick={() => run(() => startSession(lectureId))}>
          {session?.ended ? "Start a new session" : "Show the QR code"}
        </button>
        {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
      </Card>
    );
  }

  const { url, phonesCanReach } = joinLink(session);
  return (
    <Card tone={session.joins_open ? "indigo" : "neutral"}>
      <div className="flex items-center gap-2">
        <Eyebrow tone="indigo">Students join here</Eyebrow>
        {session.joins_open ? <Badge tone="green">Open</Badge> : <Badge>New joins stopped</Badge>}
      </div>
      <div className="mt-3 flex flex-col items-center gap-3">
        {session.joins_open && <QrCode url={url} size={196} label={`QR code to join this lecture: ${url}`} />}
        <p className="font-mono text-2xl font-semibold tracking-widest text-slate-900" aria-label={`Code ${session.code.split("").join(" ")}`}>
          {prettyCode(session.code)}
        </p>
        <Appear kind="fade" motionKey={String(session.joined)}>
          <p className="text-center" aria-live="polite">
            <span className="text-3xl font-semibold tabular-nums text-indigo-700">{session.joined}</span>
            <span className="ml-1.5 text-sm text-slate-600">joined</span>
          </p>
        </Appear>
        <p className="break-all text-center text-xs text-slate-500">{url}</p>
        <button type="button" className={`${quietButton} text-xs`} onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          } catch {
            // Clipboard blocked: the link is on screen to copy by hand.
          }
        }}>
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
      {!phonesCanReach && (
        <p role="alert" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Phones cannot open a <strong>localhost</strong> link. Set <code>PUBLIC_URL</code> to this laptop's network address
          (for example <code>http://192.168.1.23:5173</code>), run the app with <code>npm run dev -- --host</code>, and restart the backend.
        </p>
      )}
      <div className="mt-4 flex justify-center">
        {session.joins_open ? (
          <button type="button" className={secondaryButton} disabled={busy} onClick={() => run(() => stopJoins(lectureId))}>Stop new joins</button>
        ) : (
          <button type="button" className={secondaryButton} disabled={busy} onClick={() => run(() => startSession(lectureId))}>Let students join again</button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-center text-sm text-rose-700">{error}</p>}
    </Card>
  );
}
