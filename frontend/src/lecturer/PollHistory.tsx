import { useCallback, useEffect, useState } from "react";
import { MIN_ANSWERS } from "../../../contracts/types";
import type { CheckInQuestion } from "../shared/contracts";
import { loadPolls, loadQuestions, shown, type LivePolls } from "./live";

const REFRESH_MS = 5000;
const WEAK = 60; // under this % right (with at least MIN_ANSWERS answers): worth going over

/**
 * Every finished poll of a lecture (closed by time or stopped), newest first, with its totals,
 * % right and topic summary, so the lecturer can look back during and after the lecture.
 * Class totals only. With `weakTopics`, also lists the polls the class found hard.
 */
export default function PollHistory({ lectureId, weakTopics = false, title = "Previous polls" }: {
  lectureId: string; weakTopics?: boolean; title?: string;
}) {
  const [data, setData] = useState<LivePolls | null>(null);
  const [questions, setQuestions] = useState<Record<string, CheckInQuestion>>({});

  const load = useCallback(() => {
    loadPolls(lectureId).then(setData, () => undefined);
  }, [lectureId]);

  useEffect(() => {
    load();
    loadQuestions(lectureId).then((qs) => setQuestions(Object.fromEntries(qs.map((q) => [q.id, q]))), () => undefined);
    const t = window.setInterval(() => document.visibilityState === "visible" && load(), REFRESH_MS);
    return () => window.clearInterval(t);
  }, [lectureId, load]);

  if (!data) return null;
  const results = Object.fromEntries(data.results.map((r) => [r.poll_id, r]));
  const summaries = Object.fromEntries(data.summaries.map((s) => [s.poll_id, s]));
  const finished = data.polls.filter((p) => p.status !== "open").reverse();
  const weak = finished.filter((p) => {
    const r = results[p.id];
    return r && (r.answered ?? 0) >= MIN_ANSWERS && r.percent_correct != null && r.percent_correct < WEAK;
  });

  return (
    <div className="space-y-4">
      {weakTopics && (
        <section className="space-y-2" aria-labelledby="weak-polls">
          <h2 id="weak-polls" className="text-lg font-semibold">Worth going over (from live polls)</h2>
          {weak.length === 0 ? (
            <p className="text-sm text-slate-500">
              {finished.length ? `No poll under ${WEAK}% right with ${MIN_ANSWERS}+ answers.` : "No polls yet."}
            </p>
          ) : (
            <ul className="space-y-2">
              {weak.map((p) => (
                <li key={p.id} className="rounded-xl border-2 border-amber-300 bg-amber-50 px-4 py-3">
                  <p className="font-medium text-slate-900">{p.prompt}</p>
                  <p className="text-sm text-amber-900">
                    {Math.round(results[p.id].percent_correct!)}% right of {shown(results[p.id].answered)} answers
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="space-y-2" aria-labelledby="poll-history">
        <h2 id="poll-history" className="text-lg font-semibold">{title}</h2>
        {finished.length === 0 ? (
          <p className="text-sm text-slate-500">Finished polls appear here, with their totals and summary.</p>
        ) : (
          <ol className="space-y-3">
            {finished.map((p) => {
              const r = results[p.id];
              const s = summaries[p.id];
              const q = questions[p.question_id];
              const pct = r?.percent_correct ?? null;
              const judged = (r?.answered ?? 0) >= MIN_ANSWERS;
              const right = q?.key.response;
              return (
                <li key={p.id} className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <p className="min-w-0 flex-1 font-medium text-slate-900">{p.prompt}</p>
                    <span className="text-xs text-slate-500">
                      {new Date(p.sent_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      {p.status === "stopped" ? " · stopped early" : ""}
                      {p.kind === "auto" ? " · sent automatically" : p.kind === "ask_now" ? " · Ask now" : " · suggested"}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-700">
                    Answered <strong className="tabular-nums">{r ? shown(r.answered) : "0"}</strong>
                    {pct != null && (
                      <> · <strong className={`tabular-nums ${!judged ? "" : pct < WEAK ? "text-amber-700" : "text-emerald-700"}`}>{Math.round(pct)}% right</strong></>
                    )}
                    {r && r.why ? <> · Why? pressed {shown(r.why)}</> : null}
                  </p>
                  {q && r && (r.answered ?? 0) > 0 && (
                    <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-500">
                      {q.item.options.map((o) => (
                        <li key={o.id}>
                          {o.id === right ? "✓ " : ""}{o.text}: <span className="tabular-nums">{shown(r.options[o.id] ?? 0)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {s ? (
                    <p className="mt-2 rounded-lg bg-indigo-50 px-3 py-2 text-sm text-slate-800">{s.text}</p>
                  ) : (
                    <p className="mt-2 text-xs text-slate-400">
                      {(r?.answered ?? 0) < MIN_ANSWERS ? `Summary after ${MIN_ANSWERS} answers.` : "Summary coming…"}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
