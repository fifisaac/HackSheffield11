import { useEffect, useRef, useState } from "react";
import type { AnswerOut, Item, Option } from "../shared/contracts";
import type { GameProps } from "../shared/game";
import SourceNote from "./SourceNote";
import { choiceClass, focusFirst, primaryButton, quietButton, type ChoiceState } from "./ui";

// One question at a time, one try each, then the answer, explanation and source.
// Used by odd one out and true or false.
// Keyboard: Tab to an option, Enter or Space to answer, focus then moves to Next.

type Props = GameProps & {
  empty: string;
  /** Options to use when an item has none (true or false). */
  fallbackOptions?: Option[];
  /** Words after "Not this time:", given the right option's text. */
  revealText: (answer: string) => string;
  /** Screen-reader words for the right option. */
  answerLabel: string;
};

export default function ChoiceQuiz({ game, progress, onAnswer, empty, fallbackOptions, revealText, answerLabel }: Props) {
  const results = new Map(progress.map((p) => [p.item_id, p]));
  const firstOpen = game.items.findIndex((i) => !results.has(i.id));
  const [index, setIndex] = useState(firstOpen === -1 ? game.items.length : firstOpen);

  // Where focus goes after the student acts, so keyboard play never drops to the top of the page.
  const [focusTarget, setFocusTarget] = useState<"item" | "next" | "summary" | null>(null);
  const itemRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);

  const item = game.items[index];
  const done = item ? results.get(item.id) : undefined;

  useEffect(() => {
    if (focusTarget === "item") focusFirst(itemRef.current);
    if (focusTarget === "next" && done) nextRef.current?.focus();
    if (focusTarget === "summary") summaryRef.current?.focus();
    if (focusTarget !== "next" || done) setFocusTarget(null);
  }, [focusTarget, index, done]);

  if (game.items.length === 0) return <p className="text-slate-500">{empty}</p>;

  const score = game.items.filter((i) => results.get(i.id)?.result.correct).length;

  function go(to: number) {
    setIndex(to);
    setFocusTarget(to >= game.items.length ? "summary" : "item");
  }

  if (!item) {
    return (
      <div className="space-y-2">
        <p ref={summaryRef} tabIndex={-1} className="text-slate-900 outline-none">
          You got {score} of {game.items.length}.
        </p>
        <button type="button" onClick={() => go(0)} className={`${quietButton} underline`}>
          Look back over your answers
        </button>
      </div>
    );
  }

  const last = index === game.items.length - 1;

  return (
    <div>
      <p className="mb-1 text-xs text-slate-500">
        {index + 1} of {game.items.length}
      </p>
      <div ref={itemRef} tabIndex={-1} className="outline-none">
        <Question
          key={item.id}
          item={item}
          options={item.options.length > 0 ? item.options : (fallbackOptions ?? [])}
          chosen={done?.last_response ?? null}
          result={done?.result ?? null}
          revealText={revealText}
          answerLabel={answerLabel}
          onAnswer={async (response) => {
            const result = await onAnswer(item.id, response);
            setFocusTarget("next");
            return result;
          }}
        />
      </div>
      {done && (
        <div className="mt-3 flex justify-between">
          <button type="button" onClick={() => go(index - 1)} disabled={index === 0} className={`${quietButton} disabled:invisible`}>
            ← Back
          </button>
          <button ref={nextRef} type="button" onClick={() => go(index + 1)} className={primaryButton}>
            {last ? "Finish" : "Next →"}
          </button>
        </div>
      )}
    </div>
  );
}

type QuestionProps = {
  item: Item;
  options: Option[];
  chosen: string | null;
  result: AnswerOut | null;
  revealText: (answer: string) => string;
  answerLabel: string;
  onAnswer: (response: string) => Promise<AnswerOut>;
};

function Question({ item, options, chosen, result, revealText, answerLabel, onAnswer }: QuestionProps) {
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const finished = result !== null;
  const answerText = options.find((o) => o.id === result?.answer)?.text;

  async function choose(optionId: string) {
    if (finished || sending) return;
    setSending(optionId);
    setError(false);
    try {
      await onAnswer(optionId);
    } catch {
      setError(true);
    } finally {
      setSending(null);
    }
  }

  return (
    <fieldset>
      <legend className="mb-2 text-slate-900">{item.prompt}</legend>
      <div className="grid grid-cols-2 gap-2">
        {options.map((option) => {
          const state: ChoiceState = !finished
            ? "open"
            : result.answer === option.id
              ? "answer"
              : chosen === option.id && !result.correct
                ? "wrong-pick"
                : "other";
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => choose(option.id)}
              disabled={finished || sending !== null}
              aria-pressed={chosen === option.id}
              className={choiceClass(state, sending === option.id)}
            >
              {state === "answer" && <span aria-hidden>✓ </span>}
              {state === "wrong-pick" && <span aria-hidden>✗ </span>}
              {option.text}
              {state === "answer" && <span className="sr-only"> ({answerLabel})</span>}
              {state === "wrong-pick" && <span className="sr-only"> (your answer)</span>}
            </button>
          );
        })}
      </div>

      {error && <p className="mt-2 text-xs text-rose-700">That answer did not send. Try again.</p>}

      <div role="status">
        {finished && (
          <div className="mt-3">
            <p className="font-medium text-slate-900">
              {result.correct ? "✓ Right." : `✗ Not this time${answerText ? `: ${revealText(answerText)}` : "."}`}
            </p>
            {result.explanation && <p className="mt-1">{result.explanation}</p>}
            {result.source && <SourceNote source={result.source} />}
          </div>
        )}
      </div>
    </fieldset>
  );
}
