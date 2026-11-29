import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { USE_SAMPLES } from "../login/auth";
import type { Approval, Fact } from "../shared/contracts";
import { buildGames, decideFact, loadMaterial, type Material } from "./facts";
import { withRetry } from "./lectures";

const TYPE_LABEL: Record<Fact["type"], string> = {
  definition: "Definition",
  process: "Process",
  category: "Groups",
  claim: "True or false claim",
};
const VERDICT_STYLE = { pass: "bg-green-100 text-green-900", flag: "bg-amber-100 text-amber-900", reject: "bg-red-100 text-red-900" };
const VERDICT_LABEL = { pass: "Reviewer: looks right", flag: "Reviewer: check this", reject: "Reviewer: not supported" };
const field = "mt-1 block w-full rounded border border-gray-400 px-2 py-1";

export default function ApprovalPage() {
  const { lectureId = "" } = useParams();
  const navigate = useNavigate();
  const [material, setMaterial] = useState<Material | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [bulk, setBulk] = useState(false);

  useEffect(() => {
    // Ignore a load that finishes after the page has moved on, and retry a dropped connection.
    let current = true;
    withRetry(() => loadMaterial(lectureId)).then(
      (loaded) => { if (current) { setMaterial(loaded); setError(""); } },
      () => { if (current) setError("Could not load the facts. Reload the page to try again."); },
    );
    return () => { current = false; };
  }, [lectureId]);

  async function decide(fact: Fact, approval: Approval, data?: Fact["data"]) {
    setSaving(fact.id);
    setError("");
    try {
      const saved = await decideFact(fact, approval, data);
      setMaterial((m) => m && { ...m, facts: m.facts.map((f) => (f.id === saved.id ? saved : f)) });
      setEditing(null);
    } catch {
      setError("That decision was not saved. Try again.");
    }
    setSaving(null);
  }

  /** The lecturer's one-click decision for every fact in `targets`. Saved one at a time,
   * so the count goes up as each is stored and one failure does not undo the rest. */
  async function decideAll(targets: Fact[], approval: Approval) {
    setBulk(true);
    setError("");
    let failed = 0;
    for (const fact of targets) {
      try {
        const saved = await decideFact(fact, approval);
        setMaterial((m) => m && { ...m, facts: m.facts.map((f) => (f.id === saved.id ? saved : f)) });
      } catch {
        failed += 1;
      }
    }
    if (failed) setError(`${failed} of ${targets.length} decisions were not saved. Try again.`);
    setBulk(false);
  }

  async function finish() {
    setBuilding(true);
    try {
      await buildGames(lectureId);
      navigate(`/lecturer/lectures/${lectureId}/release`);
    } catch {
      setError("The games could not be built. Try again.");
      setBuilding(false);
    }
  }

  if (!material) return <p role={error ? "alert" : undefined}>{error || "Loading facts..."}</p>;

  const { facts } = material;
  const decided = facts.filter((f) => f.approval !== "pending").length;
  const approved = facts.filter((f) => f.approval === "approved").length;
  const undecided = (verdict: "pass" | "reject") =>
    facts.filter((f) => f.approval === "pending" && f.review?.verdict === verdict);
  const passed = undecided("pass");
  const failedReview = undecided("reject");
  const flagged = facts.filter((f) => f.approval === "pending" && f.review?.verdict !== "pass" && f.review?.verdict !== "reject");

  function sourceText(fact: Fact) {
    const { kind, ref } = fact.source;
    if (kind === "slide") return { label: `Slide ${ref}`, text: material!.slides.find((s) => String(s.number) === ref)?.text ?? "" };
    return { label: "Said aloud in the lecture", text: material!.transcript.find((t) => t.id === ref)?.text ?? "" };
  }

  return (
    <section className="space-y-4">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">Approve the facts</h1>
        <p>Nothing reaches students until you approve it. Check each fact against its source.</p>
        {USE_SAMPLES && <p className="text-sm text-gray-600">Sample mode: decisions are not saved.</p>}
      </header>

      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-gray-300 bg-white py-2">
        <span aria-live="polite">{decided} of {facts.length} decided, {approved} approved</span>
        {passed.length > 0 && (
          <button className="rounded bg-green-800 px-3 py-2 text-white disabled:opacity-40"
            disabled={bulk || building} onClick={() => decideAll(passed, "approved")}>
            Approve the {passed.length} the reviewer passed
          </button>
        )}
        {failedReview.length > 0 && (
          <button className="rounded border border-red-700 px-3 py-2 text-red-800 disabled:opacity-40"
            disabled={bulk || building} onClick={() => decideAll(failedReview, "rejected")}>
            Reject the {failedReview.length} the reviewer rejected
          </button>
        )}
        <button className="rounded bg-gray-900 px-4 py-2 text-white disabled:cursor-not-allowed disabled:opacity-40"
          disabled={decided < facts.length || approved === 0 || building || bulk} onClick={finish}>
          {building ? "Building games..." : decided < facts.length ? "Decide every fact to continue" : "Build games from approved facts"}
        </button>
        {flagged.length > 0 && passed.length === 0 && failedReview.length === 0 && (
          <button className="text-sm text-amber-900 underline"
            onClick={() => document.getElementById(`fact-${flagged[0].id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}>
            {flagged.length === 1 ? "1 fact the reviewer flagged needs" : `${flagged.length} facts the reviewer flagged need`} your decision. Show me
          </button>
        )}
      </div>

      {error && <p role="alert" className="text-red-700">{error}</p>}

      <ul className="space-y-4">
        {facts.map((fact) => {
          const source = sourceText(fact);
          return (
            <li key={fact.id} id={`fact-${fact.id}`} className={`scroll-mt-20 rounded-lg border-2 p-3 ${
              fact.approval === "approved" ? "border-green-700" : fact.approval === "rejected" ? "border-gray-300 opacity-60" : "border-gray-400"}`}>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold">{TYPE_LABEL[fact.type]}</span>
                {fact.review && (
                  <span className={`rounded px-2 py-0.5 ${VERDICT_STYLE[fact.review.verdict]}`} title={fact.review.reason}>
                    {VERDICT_LABEL[fact.review.verdict]}
                  </span>
                )}
                {fact.edited && <span className="rounded bg-gray-100 px-2 py-0.5">Edited by you</span>}
                <span className="ml-auto">
                  {fact.approval === "approved" ? "Approved" : fact.approval === "rejected" ? "Rejected" : "Not decided"}
                </span>
              </div>

              <div className="mt-2 grid gap-3 md:grid-cols-2">
                <div className="min-w-0">
                  {editing === fact.id ? (
                    <FactEditor fact={fact} busy={saving === fact.id} onCancel={() => setEditing(null)}
                      onSave={(data) => decide(fact, "approved", data)} />
                  ) : (
                    <FactView fact={fact} />
                  )}
                  {fact.review && fact.review.verdict !== "pass" && (
                    <p className="mt-2 text-sm">Reviewer's reason: {fact.review.reason}</p>
                  )}
                </div>
                <SourceBox label={source.label} text={source.text} quote={fact.source.quote} />
              </div>

              {editing !== fact.id && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button className="rounded bg-green-800 px-3 py-1 text-white disabled:opacity-40"
                    disabled={bulk || saving === fact.id || fact.approval === "approved"} onClick={() => decide(fact, "approved")}>
                    Approve
                  </button>
                  <button className="rounded border border-gray-500 px-3 py-1 disabled:opacity-40"
                    disabled={bulk || saving === fact.id} onClick={() => setEditing(fact.id)}>
                    Edit
                  </button>
                  <button className="rounded border border-red-700 px-3 py-1 text-red-800 disabled:opacity-40"
                    disabled={bulk || saving === fact.id || fact.approval === "rejected"} onClick={() => decide(fact, "rejected")}>
                    Reject
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Where the quote sits in the source, ignoring differences in whitespace, or null if it is not there. */
function findQuote(text: string, quote: string): { source: string; at: number; length: number } | null {
  if (!text) return null;
  // Prefer an exact match so the slide keeps its line breaks.
  const exact = text.indexOf(quote);
  if (exact >= 0) return { source: text, at: exact, length: quote.length };
  const squash = (s: string) => s.replace(/\s+/g, " ").trim();
  const source = squash(text);
  const at = source.indexOf(squash(quote));
  return at >= 0 ? { source, at, length: squash(quote).length } : null;
}

/** The quoted words, with the whole slide one click away. A quote that is not in its source
 * shows a warning and the whole source straight away, so it is never hidden. */
function SourceBox({ label, text, quote }: { label: string; text: string; quote: string }) {
  const found = findQuote(text, quote);
  const marked = found && found.source.slice(found.at, found.at + found.length);
  return (
    <figure className="min-w-0 rounded bg-gray-50 p-2 text-sm">
      <figcaption className="font-semibold">{label}</figcaption>
      {found ? (
        <p className="mt-1 whitespace-pre-line"><mark className="bg-yellow-200">{marked}</mark></p>
      ) : (
        <p className="mt-1 text-red-800">{text ? "The quoted words are not in this source." : "Source not found."}</p>
      )}
      {text && (
        <details className="mt-1" open={!found}>
          <summary className="cursor-pointer text-gray-700 underline">
            {label.startsWith("Slide") ? "Show the whole slide" : "Show the whole passage"}
          </summary>
          <p className="mt-1 whitespace-pre-line">
            {found ? (
              <>{found.source.slice(0, found.at)}<mark className="bg-yellow-200">{marked}</mark>{found.source.slice(found.at + found.length)}</>
            ) : text}
          </p>
        </details>
      )}
    </figure>
  );
}

function FactView({ fact }: { fact: Fact }) {
  switch (fact.type) {
    case "definition":
      return <p><strong>{fact.data.term}</strong>: {fact.data.meaning}</p>;
    case "claim":
      return (
        <div>
          <p>{fact.data.statement}</p>
          <p className="text-sm">Answer: <strong>{fact.data.is_true ? "True" : "False"}</strong>. {fact.data.explanation}</p>
        </div>
      );
    case "process":
      return (
        <div>
          <p className="font-semibold">{fact.data.title}</p>
          <ol className="list-decimal pl-5">{fact.data.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
        </div>
      );
    case "category":
      return (
        <div>
          <p className="font-semibold">{fact.data.title}</p>
          <ul>{fact.data.categories.map((c) => <li key={c.name}>{c.name}: {c.members.join(", ")}</li>)}</ul>
        </div>
      );
  }
}

/** Edits the fact as plain text, then saves and approves it. */
function FactEditor({ fact, busy, onSave, onCancel }: {
  fact: Fact; busy: boolean; onSave: (data: Fact["data"]) => void; onCancel: () => void;
}) {
  const [draft, setDraft] = useState(() => toDraft(fact));
  const [problem, setProblem] = useState("");
  const set = (key: string) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [key]: e.target.value }));

  function save() {
    const data = fromDraft(fact, draft);
    if (typeof data === "string") setProblem(data);
    else onSave(data);
  }

  return (
    <div className="space-y-2">
      {fact.type === "definition" && (
        <>
          <label className="block">Term<input id={`${fact.id}-term`} className={field} value={draft.term} onChange={set("term")} /></label>
          <label className="block">Meaning<textarea id={`${fact.id}-meaning`} className={field} value={draft.meaning} onChange={set("meaning")} /></label>
        </>
      )}
      {fact.type === "claim" && (
        <>
          <label className="block">Statement<textarea id={`${fact.id}-statement`} className={field} value={draft.statement} onChange={set("statement")} /></label>
          <label className="block">Answer
            <select id={`${fact.id}-answer`} className={field} value={draft.is_true} onChange={set("is_true")}>
              <option value="true">True</option>
              <option value="false">False</option>
            </select>
          </label>
          <label className="block">Explanation<textarea id={`${fact.id}-explanation`} className={field} value={draft.explanation} onChange={set("explanation")} /></label>
        </>
      )}
      {fact.type === "process" && (
        <>
          <label className="block">Title<input id={`${fact.id}-title`} className={field} value={draft.title} onChange={set("title")} /></label>
          <label className="block">Steps, one per line, in order
            <textarea id={`${fact.id}-steps`} className={field} rows={5} value={draft.steps} onChange={set("steps")} />
          </label>
        </>
      )}
      {fact.type === "category" && (
        <>
          <label className="block">Title<input id={`${fact.id}-title`} className={field} value={draft.title} onChange={set("title")} /></label>
          <label className="block">One group per line, written as "Group: member, member"
            <textarea id={`${fact.id}-groups`} className={field} rows={4} value={draft.groups} onChange={set("groups")} />
          </label>
        </>
      )}
      {problem && <p role="alert" className="text-red-700">{problem}</p>}
      <div className="flex gap-2">
        <button className="rounded bg-green-800 px-3 py-1 text-white disabled:opacity-40" disabled={busy} onClick={save}>
          Save and approve
        </button>
        <button className="rounded border border-gray-500 px-3 py-1" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

type Draft = Record<string, string>;

function toDraft(fact: Fact): Draft {
  switch (fact.type) {
    case "definition": return { ...fact.data };
    case "claim": return { statement: fact.data.statement, is_true: String(fact.data.is_true), explanation: fact.data.explanation };
    case "process": return { title: fact.data.title, steps: fact.data.steps.join("\n") };
    case "category": return {
      title: fact.data.title,
      groups: fact.data.categories.map((c) => `${c.name}: ${c.members.join(", ")}`).join("\n"),
    };
  }
}

/** Returns the edited data, or a message saying what to fix. */
function fromDraft(fact: Fact, d: Draft): Fact["data"] | string {
  const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);
  switch (fact.type) {
    case "definition":
      if (!d.term.trim() || !d.meaning.trim()) return "Fill in the term and the meaning.";
      return { term: d.term.trim(), meaning: d.meaning.trim() };
    case "claim":
      if (!d.statement.trim()) return "Fill in the statement.";
      return { statement: d.statement.trim(), is_true: d.is_true === "true", explanation: d.explanation.trim() };
    case "process": {
      const steps = lines(d.steps);
      if (!d.title.trim() || steps.length < 3) return "Give a title and at least 3 steps.";
      return { title: d.title.trim(), steps };
    }
    case "category": {
      const categories = lines(d.groups).map((l) => {
        const [name, rest = ""] = l.split(":");
        return { name: name.trim(), members: rest.split(",").map((m) => m.trim()).filter(Boolean) };
      });
      if (!d.title.trim() || categories.length < 2 || categories.some((c) => !c.name || !c.members.length)) {
        return 'Give a title and at least 2 groups, each written as "Group: member, member".';
      }
      return { title: d.title.trim(), categories };
    }
  }
}
