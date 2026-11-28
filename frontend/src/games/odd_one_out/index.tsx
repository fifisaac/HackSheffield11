import { useState } from "react";
import type { AnswerOut, Item } from "../../shared/contracts";
import type { GameProps } from "../../shared/game";
import SourceNote from "../SourceNote";

// One try per item. Right or wrong, the answer, explanation and source are shown straight away.
export default function OddOneOut({ game, progress, onAnswer }: GameProps) {
  const results = new Map(progress.map((p) => [p.item_id, p]));
  const firstOpen = game.items.findIndex((i) => !results.has(i.id));
  const [index, setIndex] = useState(firstOpen === -1 ? game.items.length : firstOpen);

  const score = game.items.filter((i) => results.get(i.id)?.result.correct).length;

  if (game.items.length === 0) return <p className="text-slate-500">This game has no items.</p>;

  if (index >= game.items.length) {
    return (
      <div className="space-y-2">
        <p className="text-slate-900">
          You got {score} of {game.items.length}.
        </p>
        <button type="button" onClick={() => setIndex(0)} className="text-xs text-slate-500 underline hover:text-slate-900">
          Look back over your answers
        </button>
      </div>
    );
  }

  const item = game.items[index];
  const done = results.get(item.id);
  const last = index === game.items.length - 1;

  return (
    <div>
      <p className="mb-1 text-xs text-slate-500">
        {index + 1} of {game.items.length}
      </p>
      <OddOneOutItem
        key={item.id}
        item={item}
        chosen={done?.last_response ?? null}
        result={done?.result ?? null}
        onAnswer={(response) => onAnswer(item.id, response)}
      />
      {done && (
        <div className="mt-3 flex justify-between">
          <button
            type="button"
            onClick={() => setIndex(index - 1)}
            disabled={index === 0}
            className="text-xs text-slate-500 hover:text-slate-900 disabled:invisible"
          >
            ← Back
          </button>
          <button
            type="button"
            onClick={() => setIndex(index + 1)}
            className="rounded border border-slate-300 px-3 py-1 text-xs hover:bg-slate-50"
          >
            {last ? "Finish" : "Next →"}
          </button>
        </div>
      )}
    </div>
  );
}

type ItemProps = {
  item: Item;
  chosen: string | null;
  result: AnswerOut | null;
  onAnswer: (response: string) => Promise<AnswerOut>;
};

function OddOneOutItem({ item, chosen, result, onAnswer }: ItemProps) {
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const finished = result !== null;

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
              className={`rounded border px-2 py-2 text-left ${style} ${sending === option.id ? "opacity-60" : ""}`}
            >
              {isAnswer && <span aria-hidden>✓ </span>}
              {isWrongPick && <span aria-hidden>✗ </span>}
              {option.text}
              {isAnswer && <span className="sr-only"> (the odd one out)</span>}
              {isWrongPick && <span className="sr-only"> (your answer)</span>}
            </button>
          );
        })}
      </div>

      {error && <p className="mt-2 text-xs text-rose-700">That answer did not send. Try again.</p>}

      {finished && (
        <div className="mt-3" role="status">
          <p className="font-medium text-slate-900">{result.correct ? "Right." : "Not this time."}</p>
          {result.explanation && <p className="mt-1">{result.explanation}</p>}
          {result.source && <SourceNote source={result.source} />}
        </div>
      )}
    </fieldset>
  );
}
