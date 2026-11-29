import { useEffect, useState } from "react";
import SourceNote from "../games/SourceNote";
import type { Slip } from "../shared/contracts";
import { getSlips } from "./data";

/** Questions you missed first time. Think of the answer, then open it to check. Nothing is marked or recorded. */
export default function Slips({ lectureId, sample }: { lectureId: string; sample: boolean }) {
  const [slips, setSlips] = useState<Slip[]>([]);

  // Loaded each time the game list appears, so a game just finished is included.
  useEffect(() => {
    getSlips(lectureId, sample).then(setSlips, () => setSlips([]));
  }, [lectureId, sample]);

  if (slips.length === 0) return null;
  return (
    <section className="section" aria-labelledby="slips-heading">
      <h2 id="slips-heading">Try these again</h2>
      <ul className="st-recap">
        {slips.map((s) => (
          <li key={`${s.game_id}/${s.item_id}`}>
            <p className="st-strong">{s.prompt}</p>
            <details>
              <summary className="textlink focus-ring">Show answer</summary>
              <p className="st-good">{s.answer}</p>
              {s.explanation && <p className="note">{s.explanation}</p>}
              {s.source && <SourceNote source={s.source} />}
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
