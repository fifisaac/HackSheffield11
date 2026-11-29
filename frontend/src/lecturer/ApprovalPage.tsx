import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { USE_SAMPLES } from "../login/auth";
import type { Approval, Fact } from "../shared/contracts";
import { buildGames, decideFact, loadMaterial, type Material } from "./facts";
import { withRetry } from "./lectures";
import "./lecturer.css";

const TYPE_LABEL: Record<Fact["type"], string> = {
  definition: "Definition",
  process: "Process",
  category: "Groups",
  claim: "True or false claim",
};
const VERDICT_STYLE = { pass: "lec-good", flag: "lec-warn", reject: "lec-bad" };
const VERDICT_LABEL = { pass: "Reviewer: looks right", flag: "Reviewer: check this", reject: "Reviewer: not supported" };
const field = "lec-input focus-ring";

export default function ApprovalPage() {
  const { lectureId = "" } = useParams();
  const navigate = useNavigate();
  const [material, setMaterial] = useState<Material | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);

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

  function sourceText(fact: Fact) {
    const { kind, ref } = fact.source;
    if (kind === "slide") return { label: `Slide ${ref}`, text: material!.slides.find((s) => String(s.number) === ref)?.text ?? "" };
    return { label: "Said aloud in the lecture", text: material!.transcript.find((t) => t.id === ref)?.text ?? "" };
  }

  return (
    <section>
      <header>
        <h1 className="page-title">Approve the facts</h1>
        <p>Nothing reaches students until you approve it. Check each fact against its source.</p>
        {USE_SAMPLES && <p className="note">Sample mode: decisions are not saved.</p>}
      </header>

      <div className="lec-toolbar">
        <span aria-live="polite">{decided} of {facts.length} decided, {approved} approved</span>
        <button className="btn focus-ring"
          disabled={decided < facts.length || approved === 0 || building} onClick={finish}>
          {building ? "Building games..." : decided < facts.length ? "Decide every fact to continue" : "Build games from approved facts"}
        </button>
      </div>

      {error && <p role="alert" className="error">{error}</p>}

      <ul className="lec-ruled">
        {facts.map((fact) => {
          const source = sourceText(fact);
          return (
            <li key={fact.id} className={fact.approval === "rejected" ? "lec-rejected" : undefined}>
              <div className="lec-meta">
                <span className="lec-strong">{TYPE_LABEL[fact.type]}</span>
                {fact.review && (
                  <span className={VERDICT_STYLE[fact.review.verdict]} title={fact.review.reason}>
                    {VERDICT_LABEL[fact.review.verdict]}
                  </span>
                )}
                {fact.edited && <span className="note">Edited by you</span>}
                <span className={fact.approval === "approved" ? "lec-end lec-good" : "lec-end"}>
                  {fact.approval === "approved" ? "Approved" : fact.approval === "rejected" ? "Rejected" : "Not decided"}
                </span>
              </div>

              <div className="lec-split">
                <div>
                  {editing === fact.id ? (
                    <FactEditor fact={fact} busy={saving === fact.id} onCancel={() => setEditing(null)}
                      onSave={(data) => decide(fact, "approved", data)} />
                  ) : (
                    <FactView fact={fact} />
                  )}
                  {fact.review && fact.review.verdict !== "pass" && (
                    <p className="note">Reviewer's reason: {fact.review.reason}</p>
                  )}
                </div>
                <figure className="lec-source">
                  <figcaption className="lec-strong">{source.label}</figcaption>
                  <p className="lec-pre">
                    <Highlight text={source.text} quote={fact.source.quote} />
                  </p>
                </figure>
              </div>

              {editing !== fact.id && (
                <div className="links lec-actions">
                  <button className="focus-ring"
                    disabled={saving === fact.id || fact.approval === "approved"} onClick={() => decide(fact, "approved")}>
                    Approve
                  </button>
                  <button className="focus-ring"
                    disabled={saving === fact.id} onClick={() => setEditing(fact.id)}>
                    Edit
                  </button>
                  <button className="focus-ring lec-danger"
                    disabled={saving === fact.id || fact.approval === "rejected"} onClick={() => decide(fact, "rejected")}>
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

/** Marks the quoted part of the source, ignoring differences in whitespace. */
function Highlight({ text, quote }: { text: string; quote: string }) {
  if (!text) return <span className="error">Source not found.</span>;
  const squash = (s: string) => s.replace(/\s+/g, " ").trim();
  // Prefer an exact match so the slide keeps its line breaks.
  let source = text;
  let at = text.indexOf(quote);
  let length = quote.length;
  if (at < 0) {
    source = squash(text);
    at = source.indexOf(squash(quote));
    length = squash(quote).length;
  }
  if (at < 0) return <>{text} <span className="error lec-block">The quoted words are not in this source.</span></>;
  return <>{source.slice(0, at)}<mark className="lec-mark">{source.slice(at, at + length)}</mark>{source.slice(at + length)}</>;
}

function FactView({ fact }: { fact: Fact }) {
  switch (fact.type) {
    case "definition":
      return <p><strong>{fact.data.term}</strong>: {fact.data.meaning}</p>;
    case "claim":
      return (
        <div>
          <p>{fact.data.statement}</p>
          <p className="note">Answer: <strong>{fact.data.is_true ? "True" : "False"}</strong>. {fact.data.explanation}</p>
        </div>
      );
    case "process":
      return (
        <div>
          <p className="lec-strong">{fact.data.title}</p>
          <ol className="lec-numbered">{fact.data.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
        </div>
      );
    case "category":
      return (
        <div>
          <p className="lec-strong">{fact.data.title}</p>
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
    <div>
      {fact.type === "definition" && (
        <>
          <label className="field">Term<input id={`${fact.id}-term`} className={field} value={draft.term} onChange={set("term")} /></label>
          <label className="field">Meaning<textarea id={`${fact.id}-meaning`} className={field} value={draft.meaning} onChange={set("meaning")} /></label>
        </>
      )}
      {fact.type === "claim" && (
        <>
          <label className="field">Statement<textarea id={`${fact.id}-statement`} className={field} value={draft.statement} onChange={set("statement")} /></label>
          <label className="field">Answer
            <select id={`${fact.id}-answer`} className={field} value={draft.is_true} onChange={set("is_true")}>
              <option value="true">True</option>
              <option value="false">False</option>
            </select>
          </label>
          <label className="field">Explanation<textarea id={`${fact.id}-explanation`} className={field} value={draft.explanation} onChange={set("explanation")} /></label>
        </>
      )}
      {fact.type === "process" && (
        <>
          <label className="field">Title<input id={`${fact.id}-title`} className={field} value={draft.title} onChange={set("title")} /></label>
          <label className="field">Steps, one per line, in order
            <textarea id={`${fact.id}-steps`} className={field} rows={5} value={draft.steps} onChange={set("steps")} />
          </label>
        </>
      )}
      {fact.type === "category" && (
        <>
          <label className="field">Title<input id={`${fact.id}-title`} className={field} value={draft.title} onChange={set("title")} /></label>
          <label className="field">One group per line, written as "Group: member, member"
            <textarea id={`${fact.id}-groups`} className={field} rows={4} value={draft.groups} onChange={set("groups")} />
          </label>
        </>
      )}
      {problem && <p role="alert" className="error">{problem}</p>}
      <div className="links lec-actions">
        <button className="focus-ring" disabled={busy} onClick={save}>
          Save and approve
        </button>
        <button className="focus-ring" onClick={onCancel}>Cancel</button>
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
