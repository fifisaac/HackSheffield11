import { useEffect, useRef, useState } from "react";
import type { AnswerOut, Item, Source } from "../../shared/contracts";
import type { GameProps } from "../../shared/game";
import { afterPaint, burst, pop, riseIn, shake } from "../motion";
import { ProgressBar, ScoreCard } from "../parts";
import SourceNote from "../SourceNote";
import { choiceClass, focusFirst, type ChoiceState } from "../ui";

// The steps of a process, shown scrambled. The student gives each step a position.
// One try per step, then the right position and the source are shown.
// Keyboard: Tab to a position, Enter or Space to pick, focus then moves to the next unanswered step.
export default function Sequence({ game, progress, onAnswer }: GameProps) {
  const results = new Map(progress.map((p) => [p.item_id, p]));
  const listRef = useRef<HTMLOListElement>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);
  const [answeredId, setAnsweredId] = useState<string | null>(null);

  const finished = game.items.filter((i) => results.has(i.id));
  const allDone = game.items.length > 0 && finished.length === game.items.length;

  // After a pick, the step's buttons are disabled, so move focus on rather than losing it.
  useEffect(() => {
    if (!answeredId || !results.has(answeredId)) return;
    setAnsweredId(null);
    const from = game.items.findIndex((i) => i.id === answeredId);
    const next = [...game.items.slice(from + 1), ...game.items.slice(0, from)].find((i) => !results.has(i.id));
    if (next) {
      focusFirst(listRef.current?.querySelector<HTMLElement>(`[data-step="${CSS.escape(next.id)}"]`) ?? null);
    } else {
      summaryRef.current?.focus();
      afterPaint(() => {
        riseIn(summaryRef.current?.closest("[data-score]"));
        burst(summaryRef.current);
      });
    }
  });

  if (game.items.length === 0) return <p className="text-sm text-slate-500">This game has no steps.</p>;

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
    <div className="space-y-3">
      <div className="space-y-1.5">
        <p className="text-sm text-slate-600">Put the steps in order: pick where each one goes.</p>
        <ProgressBar done={finished.length} total={game.items.length} label="Steps placed" />
      </div>
      <ol ref={listRef} className="space-y-2">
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
              <p className="mb-1.5 font-medium text-slate-900">The right order</p>
              <ol className="space-y-1">
                {order.map((item, i) => (
                  <li key={item.id} className="flex items-start gap-2 text-slate-700">
                    <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700">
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
  const finished = result !== null;
  const answerText = item.options.find((o) => o.id === result?.answer)?.text;

  async function choose(optionId: string) {
    if (finished || sending) return;
    setSending(optionId);
    setError(false);
    try {
      const answered = await onAnswer(optionId);
      afterPaint(() => {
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

  const look = !finished
    ? "border-slate-200 bg-white shadow-sm"
    : result.correct
      ? "border-emerald-200 bg-emerald-50/60"
      : "border-rose-200 bg-rose-50/60";

  return (
    <li ref={stepRef} data-step={item.id} tabIndex={-1} className={`rounded-lg border px-3 py-2.5 outline-none ${look}`}>
      <p className="text-sm font-medium text-slate-900">{item.prompt}</p>
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={`Position for: ${item.prompt}`}>
        {item.options.map((option) => {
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
              data-option={option.id}
              onClick={() => choose(option.id)}
              disabled={finished || sending !== null}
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
      {error && <p className="mt-1.5 text-xs text-rose-700">That answer did not send. Try again.</p>}
      <p className="text-xs font-medium" role="status">
        {finished &&
          (result.correct ? (
            <span className="mt-1.5 inline-block text-emerald-700">✓ Right.</span>
          ) : (
            <span className="mt-1.5 inline-block text-rose-700">✗ Not this time{answerText ? `: this is ${answerText}.` : "."}</span>
          ))}
        {finished && result.explanation && <span className="text-slate-600"> {result.explanation}</span>}
      </p>
    </li>
  );
}
