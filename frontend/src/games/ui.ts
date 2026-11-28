// Shared look for every game and the student panel, so they feel like one product.
// Calm by design: one accent (indigo), soft borders, no motion beyond small colour fades.
// State is never shown by colour alone: pair these with ✓ / ✗ and words.

export const focusRing =
  "outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white";

const fade = "transition-colors duration-150 motion-reduce:transition-none";

export const primaryButton = `inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none ${fade} ${focusRing}`;

export const secondaryButton = `inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 ${fade} ${focusRing}`;

export const quietButton = `inline-flex items-center gap-1 rounded-md text-sm text-slate-500 hover:text-slate-900 ${fade} ${focusRing}`;

export type ChoiceState = "open" | "answer" | "wrong-pick" | "other";

/** An option button: before answering, the right answer, the student's wrong pick, or any other option. */
export function choiceClass(state: ChoiceState, sending = false, size: "md" | "sm" = "md"): string {
  const look = {
    open: "border-slate-200 bg-white text-slate-800 shadow-sm hover:border-indigo-300 hover:bg-indigo-50/60",
    answer: "border-emerald-500 bg-emerald-50 text-emerald-900",
    "wrong-pick": "border-rose-400 bg-rose-50 text-rose-900",
    other: "border-slate-100 bg-slate-50 text-slate-400",
  }[state];
  const pad = size === "md" ? "px-3 py-2.5 text-sm" : "px-2.5 py-1 text-xs";
  return `rounded-lg border font-medium text-left disabled:cursor-default ${pad} ${look} ${sending ? "animate-pulse motion-reduce:animate-none" : ""} ${fade} ${focusRing}`;
}

/** Moves focus to the first enabled button inside `root`, or to `root` itself. */
export function focusFirst(root: HTMLElement | null) {
  if (!root) return;
  const target = root.querySelector<HTMLElement>("button:not(:disabled), input") ?? root;
  target.focus();
}
