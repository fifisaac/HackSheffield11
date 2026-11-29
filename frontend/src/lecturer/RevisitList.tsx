import { useState } from "react";
import type { Fact, FactResult } from "../shared/contracts";
import { secondaryButton } from "./ui";
import { describeFact, sourceLabel } from "./dashboard";

const WEAK = 0.6; // same line as "Go over again" on this page
const ENOUGH = 3; // fewer first tries than this says nothing

/** The ideas to open next lecture with, as plain text to paste into notes or a slide. */
export default function RevisitList({ facts, results }: { facts: Fact[]; results: FactResult[] }) {
  const [said, setSaid] = useState("");
  const byId = new Map(facts.map((f) => [f.id, f]));
  const weak = results
    .filter((r) => r.attempts >= ENOUGH && r.correct / r.attempts < WEAK && byId.has(r.fact_id))
    .sort((a, b) => a.correct / a.attempts - b.correct / b.attempts)
    .slice(0, 3);
  if (weak.length === 0) return null;

  const lines = weak.map((r, i) => {
    const fact = byId.get(r.fact_id)!;
    const right = Math.round((r.correct / r.attempts) * 100);
    return `${i + 1}. ${describeFact(fact).text} (${sourceLabel(fact)}, ${right}% right first time)`;
  });
  const text = ["Worth five minutes next lecture:", ...lines].join("\n");

  return (
    <section aria-labelledby="revisit">
      <h2 id="revisit" className="text-lg font-semibold">Open next lecture with these</h2>
      <pre className="whitespace-pre-wrap">{text}</pre>
      <button
        type="button"
        className={secondaryButton}
        onClick={() => navigator.clipboard.writeText(text).then(() => setSaid("Copied."), () => setSaid("Select the text and copy it."))}
      >
        Copy
      </button>{" "}
      <span role="status">{said}</span>
    </section>
  );
}
