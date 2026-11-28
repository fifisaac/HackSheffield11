import { useState } from "react";
import type { AnswerOut, Item, Source } from "../../shared/contracts";
import type { GameProps } from "../../shared/game";
import SourceNote from "../SourceNote";

// The steps of a process, shown scrambled. The student gives each step a position.
// One try per step, then the right position and the source are shown.
export default function Sequence({ game, progress, onAnswer }: GameProps) {
  const results = new Map(progress.map((p) => [p.item_id, p]));

  if (game.items.length === 0) return <p className="text-slate-500">This game has no steps.</p>;

  const finished = game.items.filter((i) => results.has(i.id));
  const score = finished.filter((i) => results.get(i.id)!.result.correct).length;
  const allDone = finished.length === game.items.length;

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
      <p className="text-xs text-slate-500">Put the steps in order: pick where each one goes.</p>
      <ol className="space-y-2">
        {game.items.map((item) => (
          <Step
            key={item.id}
            item={item}
            chosen={results.get(item.id)?.last_response ?? null}
            result={results.get(item.id)?.result ?? null}
            onAnswer={(response) => onAnswer(item.id, response)}
          />
        ))}
      </ol>

      {sources.map((s, i) => (
        <SourceNote key={i} source={s} />
      ))}

      {allDone && (
        <div className="rounded border border-slate-200 p-2">
          <p className="font-medium text-slate-900">
            You placed {score} of {game.items.length} correctly. The right order:
          </p>
          <ol className="mt-1 list-decimal pl-5">
            {order.map((item) => (
              <li key={item.id}>{item.prompt}</li>
            ))}
          </ol>
        </div>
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
  const finished = result !== null;
  const answerText = item.options.find((o) => o.id === result?.answer)?.text;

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

  const border = !finished ? "border-slate-200" : result.correct ? "border-emerald-500" : "border-rose-400";

  return (
    <li className={`rounded border p-2 ${border}`}>
      <p className="text-slate-900">{item.prompt}</p>
      <div className="mt-1.5 flex flex-wrap gap-1" role="group" aria-label={`Position for: ${item.prompt}`}>
        {item.options.map((option) => {
          const isAnswer = finished && result.answer === option.id;
          const isWrongPick = finished && chosen === option.id && !result.correct;
          const style = isAnswer
            ? "border-emerald-500 bg-emerald-50 text-emerald-900"
            : isWrongPick
              ? "border-rose-400 bg-rose-50 text-rose-900"
              : finished
                ? "border-slate-200 text-slate-400"
                : "border-slate-300 hover:bg-slate-50";
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => choose(option.id)}
              disabled={finished || sending !== null}
              aria-pressed={chosen === option.id}
              className={`rounded border px-2 py-1 text-xs ${style} ${sending === option.id ? "opacity-60" : ""}`}
            >
              {isAnswer && <span aria-hidden>✓ </span>}
              {isWrongPick && <span aria-hidden>✗ </span>}
              {option.text}
              {isAnswer && <span className="sr-only"> (right)</span>}
              {isWrongPick && <span className="sr-only"> (your answer)</span>}
            </button>
          );
        })}
      </div>
      {error && <p className="mt-1 text-xs text-rose-700">That answer did not send. Try again.</p>}
      {finished && (
        <p className="mt-1 text-xs" role="status">
          {result.correct ? (
            <span className="text-emerald-700">Right.</span>
          ) : (
            <span className="text-rose-700">Not this time{answerText ? `: this is ${answerText}.` : "."}</span>
          )}
          {result.explanation && <span className="text-slate-600"> {result.explanation}</span>}
        </p>
      )}
    </li>
  );
}
