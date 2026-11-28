import type { ReactNode, Ref } from "react";
import { secondaryButton } from "./ui";

// Small pieces every game shares: result box, progress bar and score card.

type Tone = "right" | "wrong" | "shown" | "info";

const TONES: Record<Tone, { box: string; badge: string; mark: string }> = {
  right: { box: "border-emerald-200 bg-emerald-50", badge: "bg-emerald-600 text-white", mark: "✓" },
  wrong: { box: "border-rose-200 bg-rose-50", badge: "bg-rose-600 text-white", mark: "✗" },
  shown: { box: "border-amber-200 bg-amber-50", badge: "bg-amber-500 text-white", mark: "!" },
  info: { box: "border-slate-200 bg-slate-50", badge: "bg-slate-400 text-white", mark: "i" },
};

/** The box under a question once the student has answered. The mark is decoration; the title says it in words. */
export function ResultBox({ tone, title, children }: { tone: Tone; title: ReactNode; children?: ReactNode }) {
  const t = TONES[tone];
  return (
    <div data-result className={`mt-3 rounded-lg border px-3 py-2.5 text-sm text-slate-700 ${t.box}`}>
      <p className="flex items-center gap-2 font-semibold text-slate-900">
        <span aria-hidden className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-xs ${t.badge}`}>
          {t.mark}
        </span>
        {title}
      </p>
      {children && <div className="mt-1.5 space-y-2 pl-7">{children}</div>}
    </div>
  );
}

/** A thin bar showing how far through a game the student is. */
export function ProgressBar({ done, total, label }: { done: number; total: number; label: string }) {
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-valuetext={`${done} of ${total}`}
      className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
    >
      <div className="h-full rounded-full bg-indigo-500" style={{ width: `${percent}%` }} />
    </div>
  );
}

/** The end of a game: a big score and a calm line. */
export function ScoreCard({
  score,
  total,
  noun,
  detail,
  headingRef,
  onReview,
}: {
  score: number;
  total: number;
  noun: string;
  detail?: ReactNode;
  headingRef?: Ref<HTMLParagraphElement>;
  onReview?: () => void;
}) {
  const line = score === total ? "Every one right. Nice work." : score === 0 ? "Worth another look at the slides." : "Good going.";
  return (
    <div data-score className="rounded-xl border border-slate-200 bg-gradient-to-b from-indigo-50/70 to-white px-4 py-5 text-center">
      <p ref={headingRef} tabIndex={-1} className="outline-none">
        <span className="block text-3xl font-semibold tracking-tight text-slate-900">
          {score}
          <span className="text-slate-400">/{total}</span>
        </span>
        <span className="mt-1 block text-sm text-slate-600">
          {noun} right. {line}
        </span>
      </p>
      {detail && <div className="mt-3 text-left text-sm">{detail}</div>}
      {onReview && (
        <button type="button" onClick={onReview} className={`${secondaryButton} mt-4`}>
          Look back over your answers
        </button>
      )}
    </div>
  );
}
