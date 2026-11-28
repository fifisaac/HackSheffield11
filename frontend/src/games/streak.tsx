import { useCallback, useEffect, useRef, useState } from "react";
import type { AnswerOut } from "../shared/contracts";
import { burst, pop } from "./motion";

/** Right answers in a row, across every game in this visit. A wrong try starts it again. Never stored or shown to the lecturer. */
export function useStreak() {
  const [streak, setStreak] = useState(0);
  const record = useCallback((result: AnswerOut) => setStreak((s) => (result.correct ? s + 1 : 0)), []);
  return { streak, record };
}

const MILESTONES = new Set([3, 5, 10, 15, 20]);

/** A small pill once the student has two or more right in a row. */
export function StreakBadge({ streak }: { streak: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const last = useRef(streak);

  useEffect(() => {
    if (streak > last.current && streak >= 2) {
      pop(ref.current);
      if (MILESTONES.has(streak)) burst(ref.current, 10);
    }
    last.current = streak;
  }, [streak]);

  if (streak < 2) return null;
  return (
    <span
      ref={ref}
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700 ring-1 ring-amber-200"
    >
      <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="currentColor">
        <path d="M8.6 1.2c.3 2.2-1 3.3-2.1 4.5C5.4 6.9 4.5 8 4.5 9.8A3.6 3.6 0 0 0 8 13.5a3.6 3.6 0 0 0 3.5-3.7c0-1.3-.5-2.2-1-2.9-.2.9-.7 1.5-1.4 1.7.5-2.2.4-5-.5-7.4z" />
      </svg>
      {streak} in a row
    </span>
  );
}
