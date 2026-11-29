import { useEffect, useRef, useState } from "react";
import type { AnswerOut, Item, ItemProgress, Option } from "../shared/contracts";
import type { GameProps } from "../shared/game";
import { burst, pop, riseIn, shake, useAfterRender } from "./motion";
import { ResultBox, ScoreCard } from "./parts";
import SourceNote from "./SourceNote";
import { choiceClass, focusFirst, primaryButton, quietButton, type ChoiceState } from "./ui";

// One question at a time. Three or more options give a second try after a hint,
// then the answer, explanation and source.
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
  /** What the score counts, e.g. "Statements". */
  noun: string;
};

export default function ChoiceQuiz({ game, progress, onAnswer, empty, fallbackOptions, revealText, answerLabel, noun }: Props) {
  const results = new Map(progress.map((p) => [p.item_id, p]));
  const firstOpen = game.items.findIndex((i) => results.get(i.id)?.result.tries_left !== 0);
  const [index, setIndex] = useState(firstOpen === -1 ? game.items.length : firstOpen);

  // Where focus goes after the student acts, so keyboard play never drops to the top of the page.
  const [focusTarget, setFocusTarget] = useState<"item" | "next" | "summary" | null>(null);
  const itemRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);
  const afterRender = useAfterRender();

  const item = game.items[index];
  const latest = item ? results.get(item.id) : undefined;
  const done = latest?.result.tries_left === 0 ? latest : undefined;

  useEffect(() => {
    if (focusTarget === "item") focusFirst(itemRef.current);
    if (focusTarget === "next" && done) nextRef.current?.focus();
    if (focusTarget === "summary") summaryRef.current?.focus();
    if (focusTarget !== "next" || done) setFocusTarget(null);
  }, [focusTarget, index, done]);

  if (game.items.length === 0) return <p className="empty-note">{empty}</p>;

  const score = game.items.filter((i) => results.get(i.id)?.result.correct).length;

  function go(to: number) {
    const finishing = to >= game.items.length;
    setIndex(to);
    setFocusTarget(finishing ? "summary" : "item");
    if (finishing) {
      afterRender(() => {
        const card = summaryRef.current?.closest("[data-score]");
        riseIn(card);
        burst(summaryRef.current);
      });
    }
  }

  if (!item) {
    return <ScoreCard score={score} total={game.items.length} noun={noun} headingRef={summaryRef} onReview={() => go(0)} />;
  }

  const last = index === game.items.length - 1;

  return (
    <div>
      <div className="quiz-top">
        <p className="quiz-count">
          {index + 1} of {game.items.length}
        </p>
        <Dots items={game.items} results={results} current={index} />
      </div>
      <div ref={itemRef} tabIndex={-1} className="no-outline">
        <Question
          key={item.id}
          item={item}
          options={item.options.length > 0 ? item.options : (fallbackOptions ?? [])}
          chosen={latest?.last_response ?? null}
          result={latest?.result ?? null}
          revealText={revealText}
          answerLabel={answerLabel}
          onAnswer={async (response) => {
            const result = await onAnswer(item.id, response);
            if (result.tries_left === 0) setFocusTarget("next");
            return result;
          }}
        />
      </div>
      {done && (
        <div className="quiz-nav">
          <button type="button" onClick={() => go(index - 1)} disabled={index === 0} className={`${quietButton} quiz-back`}>
            ← Back
          </button>
          <button ref={nextRef} type="button" onClick={() => go(index + 1)} className={primaryButton}>
            {last ? "See your score" : "Next →"}
          </button>
        </div>
      )}
    </div>
  );
}

/** One dot per question. Decoration only: "2 of 5" beside it says the same in words. */
function Dots({ items, results, current }: { items: Item[]; results: Map<string, ItemProgress>; current: number }) {
  return (
    <ol aria-hidden className="dots">
      {items.map((it, i) => {
        const r = results.get(it.id)?.result;
        // Right is a filled dot, wrong a hollow ring, so the shape differs as well as the colour.
        const look = r && r.tries_left === 0 ? (r.correct ? "dot-right" : "dot-wrong") : "";
        return <li key={it.id} className={`dot ${look} ${i === current ? "dot-here" : ""}`} />;
      })}
    </ol>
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
  const fieldsetRef = useRef<HTMLFieldSetElement>(null);
  const afterRender = useAfterRender();
  const finished = result?.tries_left === 0;
  const missed = !!result && !finished; // a try left
  const answerText = options.find((o) => o.id === result?.answer)?.text;

  async function choose(optionId: string) {
    if (finished || sending) return;
    setSending(optionId);
    setError(false);
    try {
      const answered = await onAnswer(optionId);
      afterRender(() => {
        const root = fieldsetRef.current;
        const picked = root?.querySelector(`[data-option="${CSS.escape(optionId)}"]`);
        if (answered.correct) {
          pop(picked);
        } else {
          shake(picked);
          if (answered.answer) pop(root?.querySelector(`[data-option="${CSS.escape(answered.answer)}"]`), 180);
        }
        riseIn(root?.querySelector("[data-result]"));
      });
    } catch {
      setError(true);
    } finally {
      setSending(null);
    }
  }

  return (
    <fieldset ref={fieldsetRef}>
      <legend className="question">{item.prompt}</legend>
      <div className="options">
        {options.map((option) => {
          const state: ChoiceState = !finished
            ? missed && chosen === option.id ? "wrong-pick" : "open"
            : result.answer === option.id
              ? "answer"
              : chosen === option.id && !result.correct
                ? "wrong-pick"
                : "other";
          return (
            <button
              key={option.id}
              type="button"
              data-option={option.id}
              onClick={() => choose(option.id)}
              disabled={finished || sending !== null || (missed && chosen === option.id)}
              aria-pressed={chosen === option.id}
              className={`${choiceClass(state, sending === option.id)} option`}
            >
              <span>{option.text}</span>
              {state === "answer" && <span aria-hidden>✓</span>}
              {state === "wrong-pick" && <span aria-hidden>✗</span>}
              {state === "answer" && <span className="sr-only"> ({answerLabel})</span>}
              {state === "wrong-pick" && <span className="sr-only"> (your answer)</span>}
            </button>
          );
        })}
      </div>

      {error && <p className="send-error">That answer did not send. Try again.</p>}

      <div role="status">
        {missed && (
          <ResultBox tone="wrong" title="Not quite. One more try.">
            {result.hint && <p>{result.hint}</p>}
          </ResultBox>
        )}
        {finished && (
          <ResultBox
            tone={result.correct ? "right" : "wrong"}
            title={result.correct ? "Right." : `Not this time${answerText ? `: ${revealText(answerText)}` : "."}`}
          >
            {result.explanation && <p>{result.explanation}</p>}
            {result.source && <SourceNote source={result.source} />}
          </ResultBox>
        )}
      </div>
    </fieldset>
  );
}
