import type { ReactNode, Ref } from "react";
import { secondaryButton } from "./ui";

// Small pieces every game shares: result box, progress bar and score card.

type Tone = "right" | "wrong" | "shown" | "info";

const MARKS: Record<Tone, string> = { right: "✓", wrong: "✗", shown: "!", info: "i" };

/** The box under a question once the student has answered. The mark is decoration; the title says it in words. */
export function ResultBox({ tone, title, children }: { tone: Tone; title: ReactNode; children?: ReactNode }) {
  return (
    <div data-result className={`result result-${tone}`}>
      <p className="result-title">
        <span aria-hidden className="result-mark">
          {MARKS[tone]}
        </span>
        {title}
      </p>
      {children && <div className="result-body">{children}</div>}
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
      className="progress"
    >
      <div className="progress-fill" style={{ width: `${percent}%` }} />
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
    <div data-score className="score-card">
      <p ref={headingRef} tabIndex={-1} className="no-outline">
        <span className="score-big">
          {score}
          <span className="score-of">/{total}</span>
        </span>
        <span className="score-line">
          {noun} right. {line}
        </span>
      </p>
      {detail && <div className="score-detail">{detail}</div>}
      {onReview && (
        <button type="button" onClick={onReview} className={`${secondaryButton} score-review`}>
          Look back over your answers
        </button>
      )}
    </div>
  );
}
