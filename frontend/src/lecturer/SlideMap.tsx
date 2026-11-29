import type { Fact, FactResult } from "../shared/contracts";
import "./slidemap.css";

/** Which slides the class gets wrong, in slide order. Class totals only, from the results already loaded. */
export default function SlideMap({ facts, results }: { facts: Fact[]; results: FactResult[] }) {
  const slideOf = new Map(facts.filter((f) => f.source.kind === "slide").map((f) => [f.id, Number(f.source.ref)]));
  const totals = new Map<number, { tries: number; right: number }>();
  for (const r of results) {
    const slide = slideOf.get(r.fact_id);
    if (slide === undefined || r.attempts === 0) continue;
    const t = totals.get(slide) ?? { tries: 0, right: 0 };
    totals.set(slide, { tries: t.tries + r.attempts, right: t.right + r.correct });
  }
  if (totals.size === 0) return null;
  return (
    <section aria-labelledby="slide-map">
      <h2 id="slide-map" className="text-lg font-semibold">Where the trouble is, slide by slide</h2>
      <ol className="slidemap">
        {[...totals].sort((a, b) => a[0] - b[0]).map(([slide, t]) => {
          const wrong = Math.round(((t.tries - t.right) / t.tries) * 100);
          return (
            <li key={slide}>
              <span>Slide {slide}</span>
              <span className="slidemap-track" aria-hidden>
                <span style={{ width: `${wrong}%` }} />
              </span>
              <span>{wrong}% wrong of {t.tries}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
