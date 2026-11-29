import { useCallback, useEffect, useState } from "react";
import { ResultBox } from "../games/parts";
import { choiceClass, quietButton, secondaryButton } from "../games/ui";
import type { Feedback, PollAnswerOut, StudentPoll } from "../shared/contracts";
import { answerPoll, getMissed, getWhy } from "./poll";

const REFRESH_MS = 5000;

/**
 * Questions from the lecturer that this student did not answer in time (busy listening, or
 * "Not now"). They can answer them at their own pace until the lecturer ends the lecture; after
 * that only the recap remains. Nothing here is timed.
 */
export default function Missed({ lectureId, sample, refreshKey, onAnswered }: {
  lectureId: string; sample: boolean; refreshKey: number; onAnswered: () => void;
}) {
  const [polls, setPolls] = useState<StudentPoll[]>([]);
  const [done, setDone] = useState<Record<string, { poll: StudentPoll; result: PollAnswerOut }>>({});

  const load = useCallback(() => {
    getMissed(lectureId, sample).then(setPolls, () => undefined);
  }, [lectureId, sample]);

  useEffect(() => {
    load();
    const t = window.setInterval(() => document.visibilityState === "visible" && load(), REFRESH_MS);
    return () => window.clearInterval(t);
  }, [load, refreshKey]);

  // Answered ones stay on screen with their result until the student closes them.
  const shown = [...polls.filter((p) => !(p.poll_id in done)), ...Object.values(done).map((d) => d.poll)];
  if (shown.length === 0) return null;

  return (
    <section className="section" aria-labelledby="missed-heading">
      <h2 id="missed-heading" className="st-strong">Catch up</h2>
      <p className="note">Questions you missed. Answer them any time until the lecture ends. Anonymous, like the rest.</p>
      <ol className="st-recap">
        {shown.map((p) => (
          <MissedItem key={p.poll_id} poll={p} sample={sample} result={done[p.poll_id]?.result}
            onResult={(result) => {
              setDone((d) => ({ ...d, [p.poll_id]: { poll: p, result } }));
              onAnswered();
            }}
            onClose={() => {
              setDone((d) => {
                const { [p.poll_id]: _, ...rest } = d;
                return rest;
              });
              load();
            }} />
        ))}
      </ol>
    </section>
  );
}

function MissedItem({ poll, sample, result, onResult, onClose }: {
  poll: StudentPoll; sample: boolean; result?: PollAnswerOut; onResult: (r: PollAnswerOut) => void; onClose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [why, setWhy] = useState<Feedback | null>(null);

  async function answer(optionId: string) {
    setPicked(optionId);
    setSending(true);
    setError("");
    try {
      onResult(await answerPoll(poll.poll_id, optionId, sample));
    } catch {
      setPicked(null);
      setError("Not sent. The lecture may have ended; try again.");
    }
    setSending(false);
  }

  return (
    <li>
      <p className="st-strong">{poll.item.prompt}</p>
      {!open && !result ? (
        <button type="button" className={`${secondaryButton} mt-2`} onClick={() => setOpen(true)}>Answer it</button>
      ) : (
        <div className="mt-2 grid gap-2">
          {poll.item.options.map((o) => {
            const state = !result ? "open" : o.id === result.answer ? "answer" : o.id === picked ? "wrong-pick" : "other";
            return (
              <button key={o.id} type="button" disabled={!!result || sending} onClick={() => answer(o.id)}
                className={`${choiceClass(state, sending && picked === o.id)} min-h-12 w-full text-left`}>
                {o.text}
                {state === "answer" && " ✓"}
                {state === "wrong-pick" && " ✗"}
              </button>
            );
          })}
        </div>
      )}
      {error && <p role="alert" className="note">{error}</p>}
      {result && (
        <>
          <ResultBox tone={result.correct ? "right" : "wrong"} title={result.correct ? "Well done" : `The answer is ${result.answer_text}`}>
            <p>{result.explanation}</p>
            {why && <p><em>{why.slide !== null ? `From slide ${why.slide}: ` : "Your lecturer said: "}</em>{why.quote}</p>}
          </ResultBox>
          <div className="mt-2 flex gap-3">
            {!why && (
              <button type="button" className={quietButton} onClick={() => getWhy(poll.poll_id, sample).then(setWhy, () => undefined)}>Why?</button>
            )}
            <button type="button" className={quietButton} onClick={onClose}>Done</button>
          </div>
        </>
      )}
    </li>
  );
}
