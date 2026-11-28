// Shared look for every game, so they feel like one product.
// State is never shown by colour alone: pair these with ✓ / ✗ and words.

export const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1";

export const primaryButton = `rounded border border-slate-300 px-3 py-1 text-xs hover:bg-slate-50 disabled:opacity-50 ${focusRing}`;

export const quietButton = `rounded text-xs text-slate-500 hover:text-slate-900 ${focusRing}`;

export type ChoiceState = "open" | "answer" | "wrong-pick" | "other";

/** An option button: before answering, the right answer, the student's wrong pick, or any other option. */
export function choiceClass(state: ChoiceState, sending = false, size: "md" | "sm" = "md"): string {
  const look = {
    open: "border-slate-300 hover:bg-slate-50",
    answer: "border-emerald-600 bg-emerald-50 text-emerald-900",
    "wrong-pick": "border-rose-500 bg-rose-50 text-rose-900",
    other: "border-slate-200 text-slate-400",
  }[state];
  const pad = size === "md" ? "px-2 py-2" : "px-2 py-1 text-xs";
  return `rounded border ${pad} text-left ${look} ${sending ? "opacity-60" : ""} ${focusRing}`;
}

/** Moves focus to the first enabled button inside `root`, or to `root` itself. */
export function focusFirst(root: HTMLElement | null) {
  if (!root) return;
  const target = root.querySelector<HTMLElement>("button:not(:disabled), input") ?? root;
  target.focus();
}
