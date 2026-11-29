/**
 * The lecturer screens' look, matching the student side (games/ui.ts): slate text, one indigo
 * accent, white cards on a soft slate ground. Colour always means something:
 * green = good or the right answer, amber = needs attention, red = live or an error.
 * Motion is decoration only, and off for anyone who asks for reduced motion.
 */
import { useLayoutEffect, useRef, type ReactNode } from "react";

export { focusRing, primaryButton, quietButton, secondaryButton } from "../games/ui";

export type Tone = "neutral" | "indigo" | "green" | "amber" | "red";

const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Card({ children, className = "", tone = "neutral" }: { children: ReactNode; className?: string; tone?: Tone }) {
  const look: Record<Tone, string> = {
    neutral: "border-slate-200 bg-white",
    indigo: "border-indigo-200 bg-gradient-to-br from-indigo-50 to-white",
    green: "border-emerald-200 bg-gradient-to-br from-emerald-50 to-white",
    amber: "border-amber-300 bg-amber-50",
    red: "border-rose-200 bg-rose-50",
  };
  return <section className={`rounded-2xl border p-5 shadow-sm ${look[tone]} ${className}`}>{children}</section>;
}

export function Eyebrow({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  const colour = { neutral: "text-slate-500", indigo: "text-indigo-600", green: "text-emerald-700", amber: "text-amber-800", red: "text-rose-700" }[tone];
  return <p className={`text-xs font-semibold uppercase tracking-wider ${colour}`}>{children}</p>;
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  const look = {
    neutral: "bg-slate-100 text-slate-700 ring-slate-200",
    indigo: "bg-indigo-50 text-indigo-700 ring-indigo-200",
    green: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    amber: "bg-amber-50 text-amber-800 ring-amber-200",
    red: "bg-rose-50 text-rose-700 ring-rose-200",
  }[tone];
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${look}`}>{children}</span>;
}

/** The red, gently pulsing LIVE marker. */
export function LiveBadge() {
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-rose-600 px-3 py-1 text-xs font-bold tracking-widest text-white shadow-sm shadow-rose-200">
      <span className="relative flex h-2 w-2" aria-hidden>
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75 motion-reduce:animate-none" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-white" />
      </span>
      LIVE
    </span>
  );
}

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={`animate-spin text-indigo-600 motion-reduce:animate-none ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** A ring that empties as time runs out, with the seconds in the middle. Amber for the last 5 s. */
export function CountdownRing({ seconds, total, size = 64 }: { seconds: number; total: number; size?: number }) {
  const r = 26;
  const circumference = 2 * Math.PI * r;
  const share = total > 0 ? Math.max(0, Math.min(1, seconds / total)) : 0;
  const low = seconds <= 5;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="timer" aria-label={`${seconds} seconds left`}>
      <svg viewBox="0 0 64 64" className="h-full w-full -rotate-90" aria-hidden>
        <circle cx="32" cy="32" r={r} fill="none" strokeWidth="6" className="stroke-slate-100" />
        <circle cx="32" cy="32" r={r} fill="none" strokeWidth="6" strokeLinecap="round"
          className={`${low ? "stroke-amber-500" : "stroke-indigo-500"} transition-[stroke-dashoffset] duration-1000 ease-linear motion-reduce:transition-none`}
          strokeDasharray={circumference} strokeDashoffset={circumference * (1 - share)} />
      </svg>
      <span className={`absolute inset-0 grid place-items-center text-lg font-semibold tabular-nums ${low ? "text-amber-700" : "text-slate-900"}`} aria-hidden>
        {seconds}
      </span>
    </div>
  );
}

/** A bar that grows smoothly to its new value. The numbers beside it carry the meaning. */
export function Bar({ value, tone = "indigo", className = "h-2" }: { value: number; tone?: Tone; className?: string }) {
  const fill = { neutral: "bg-slate-400", indigo: "bg-indigo-500", green: "bg-emerald-500", amber: "bg-amber-500", red: "bg-rose-500" }[tone];
  return (
    <div className={`overflow-hidden rounded-full bg-slate-100 ${className}`} aria-hidden>
      <div className={`h-full rounded-full ${fill} transition-[width] duration-700 ease-out motion-reduce:transition-none`}
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export function StatTile({ label, value, note, tone = "neutral" }: { label: string; value: ReactNode; note?: ReactNode; tone?: Tone }) {
  const colour = { neutral: "text-slate-900", indigo: "text-indigo-700", green: "text-emerald-700", amber: "text-amber-700", red: "text-rose-700" }[tone];
  return (
    <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-inset ring-slate-200">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={`mt-0.5 text-2xl font-semibold tabular-nums ${colour}`}>{value}</p>
      {note && <p className="text-xs text-slate-500">{note}</p>}
    </div>
  );
}

/**
 * Plays a short entrance when it first appears (or when `motionKey` changes):
 * "slide" rises in from below, "fade" just fades.
 */
export function Appear({ children, kind = "slide", motionKey, className = "" }: {
  children: ReactNode; kind?: "slide" | "fade"; motionKey?: string; className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || reduced() || typeof el.animate !== "function") return;
    const frames = kind === "slide"
      ? [{ opacity: 0, transform: "translateY(12px) scale(0.98)" }, { opacity: 1, transform: "none" }]
      : [{ opacity: 0 }, { opacity: 1 }];
    el.animate(frames, { duration: kind === "slide" ? 320 : 600, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  }, [kind, motionKey]);
  return <div ref={ref} className={className}>{children}</div>;
}
