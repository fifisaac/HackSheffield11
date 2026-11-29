import { useLayoutEffect, useRef, useState } from "react";
import type { AnswerOut, Item, Source } from "../../shared/contracts";
import type { GameProps } from "../../shared/game";
import { burst, pop, riseIn, shake, useAfterRender } from "../motion";
import { ScoreCard } from "../parts";
import SourceNote from "../SourceNote";
import { choiceClass, focusFirst, type ChoiceState } from "../ui";

// The steps of a process, shown scrambled. The student gives each step a position.
// With three or more positions a miss gives a hint and one more try, then the answer and source.
// Keyboard: Tab to a position, Enter or Space to pick, focus then moves to the next unanswered step.
export default function Sequence({ game, progress, onAnswer }: GameProps) {
  const results = new Map(progress.map((p) => [p.item_id, p]));
  const listRef = useRef<HTMLOListElement>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);
  const [answeredId, setAnsweredId] = useState<string | null>(null);

  const isDone = (id: string) => results.get(id)?.result.tries_left === 0;
  const finished = game.items.filter((i) => isDone(i.id));
  const allDone = game.items.length > 0 && finished.length === game.items.length;

  // After a pick, the step's buttons are disabled, so move focus on rather than losing it.
  // Runs before the browser paints, so the score card animates in without a flash.
  useLayoutEffect(() => {
    if (!answeredId || !results.has(answeredId)) return;
    setAnsweredId(null);
    if (!isDone(answeredId)) {
      focusFirst(listRef.current?.querySelector<HTMLElement>(`[data-step="${CSS.escape(answeredId)}"]`) ?? null);
      return;
    }
    const from = game.items.findIndex((i) => i.id === answeredId);
    const next = [...game.items.slice(from + 1), ...game.items.slice(0, from)].find((i) => !isDone(i.id));
    if (next) {
      focusFirst(listRef.current?.querySelector<HTMLElement>(`[data-step="${CSS.escape(next.id)}"]`) ?? null);
    } else {
      summaryRef.current?.focus();
      riseIn(summaryRef.current?.closest("[data-score]"));
      burst(summaryRef.current);
    }
  });

  if (game.items.length === 0) return <p className="empty-note">This game has no steps.</p>;

  const score = finished.filter((i) => results.get(i.id)!.result.correct).length;

  // Every step usually quotes the same fact, so each source is shown once.
  const sources: Source[] = [];
  for (const item of finished) {
    const source = results.get(item.id)!.result.source;
    if (source && !sources.some((s) => s.kind === source.kind && s.ref === source.ref && s.quote === source.quote)) {
      sources.push(source);
    }
  }

  // The right order, once every step has been answered.
  const order = allDone
    ? [...game.items].sort((a, b) => position(a, results.get(a.id)!.result) - position(b, results.get(b.id)!.result))
    : [];

  return (
    <div className="sequence">
      <p className="sequence-intro">Put the steps in order: pick where each one goes.</p>
      <ol ref={listRef} className="steps">
        {game.items.map((item) => (
          <Step
            key={item.id}
            item={item}
            chosen={results.get(item.id)?.last_response ?? null}
            result={results.get(item.id)?.result ?? null}
            onAnswer={async (response) => {
              const result = await onAnswer(item.id, response);
              setAnsweredId(item.id);
              return result;
            }}
          />
        ))}
      </ol>

      {sources.map((s, i) => (
        <SourceNote key={i} source={s} />
      ))}

      {allDone && (
        <ScoreCard
          score={score}
          total={game.items.length}
          noun="Steps"
          headingRef={summaryRef}
          detail={
            <>
              <p className="order-title">The right order</p>
              <ol className="order">
                {order.map((item, i) => (
                  <li key={item.id} className="order-row">
                    <span className="order-num">
                      {i + 1}
                    </span>
                    {item.prompt}
                  </li>
                ))}
              </ol>
            </>
          }
        />
      )}
    </div>
  );
}

/** Where a finished step really goes, from the answer the server revealed. */
function position(item: Item, result: AnswerOut): number {
  const index = item.options.findIndex((o) => o.id === result.answer);
  return index === -1 ? item.options.length : index;
}

type StepProps = {
  item: Item;
  chosen: string | null;
  result: AnswerOut | null;
  onAnswer: (response: string) => Promise<AnswerOut>;
};

function Step({ item, chosen, result, onAnswer }: StepProps) {
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const stepRef = useRef<HTMLLIElement>(null);
  const afterRender = useAfterRender();
  const finished = result?.tries_left === 0;
  const missed = !!result && !finished; // a try left
  const answerText = item.options.find((o) => o.id === result?.answer)?.text;

  async function choose(optionId: string) {
    if (finished || sending) return;
    setSending(optionId);
    setError(false);
    try {
      const answered = await onAnswer(optionId);
      afterRender(() => {
        const root = stepRef.current;
        const picked = root?.querySelector(`[data-option="${CSS.escape(optionId)}"]`);
        if (answered.correct) {
          pop(picked);
        } else {
          shake(picked);
          if (answered.answer) pop(root?.querySelector(`[data-option="${CSS.escape(answered.answer)}"]`), 180);
        }
      });
    } catch {
      setError(true);
    } finally {
      setSending(null);
    }
  }

  const look = !result || !finished
    ? ""
    : result.correct
      ? "step-right"
      : "step-wrong";

  return (
    <li ref={stepRef} data-step={item.id} tabIndex={-1} className={`step ${look}`}>
      <p className="step-text">{item.prompt}</p>
      <div className="positions" role="group" aria-label={`Position for: ${item.prompt}`}>
        {item.options.map((option) => {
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
              className={choiceClass(state, sending === option.id, "sm")}
            >
              {state === "answer" && <span aria-hidden>✓ </span>}
              {state === "wrong-pick" && <span aria-hidden>✗ </span>}
              {option.text}
              {state === "answer" && <span className="sr-only"> (right)</span>}
              {state === "wrong-pick" && <span className="sr-only"> (your answer)</span>}
            </button>
          );
        })}
      </div>
      {error && <p className="send-error">That answer did not send. Try again.</p>}
      <p className="step-status" role="status">
        {missed && <span className="verdict verdict-wrong">✗ Not quite. {result.hint} One more try.</span>}
        {finished &&
          (result.correct ? (
            <span className="verdict verdict-right">✓ Right.</span>
          ) : (
            <span className="verdict verdict-wrong">✗ Not this time{answerText ? `: this is ${answerText}.` : "."}</span>
          ))}
        {finished && result.explanation && <span className="step-why"> {result.explanation}</span>}
      </p>
    </li>
  );
}
