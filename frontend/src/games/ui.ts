// Class names shared by the games and the screens around them. Styles are in styles/base.css.
// State is never shown by colour alone: pair these with ✓ / ✗ and words.
import "./games.css";

export const focusRing = "focus-ring";
export const primaryButton = "btn focus-ring";
export const secondaryButton = "btn-plain focus-ring";
export const quietButton = "btn-link focus-ring";

export type ChoiceState = "open" | "answer" | "wrong-pick" | "other";

/** An option button: before answering, the right answer, the student's wrong pick, or any other option. */
export function choiceClass(state: ChoiceState, sending = false, size: "md" | "sm" = "md"): string {
  return `choice choice-${state}${size === "sm" ? " choice-sm" : ""}${sending ? " sending" : ""} focus-ring`;
}

/** Moves focus to the first enabled button inside `root`, or to `root` itself. */
export function focusFirst(root: HTMLElement | null) {
  if (!root) return;
  const target = root.querySelector<HTMLElement>("button:not(:disabled), input") ?? root;
  target.focus();
}
