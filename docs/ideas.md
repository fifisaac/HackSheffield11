# Ideas and overnight pull requests (29 November)

Nothing below is merged. Each idea is separate: take it or close it.

## Merge this one
| PR | What | Why |
|---|---|---|
| 114 | Demo tool fix | `demo.py answers` could mark a still-processing lecture as failed |

## Built, for you to judge
| PR | Idea | How to see it | Checked |
|---|---|---|---|
| 110 | Slide trouble map | Results tab | Build; looked at on a narrow screen, bars fixed |
| 111 | "Open next lecture with these" copy list | Results tab, once ideas have 3+ first tries | Build; text seen on the demo lecture |
| 112 | Print a blank crossword | Release page, open a crossword preview | Build and contents; not printed |
| 113 | Near-duplicate facts report | `.venv\Scripts\python backend/tools/duplicates.py` | Run on local data; it found real pairs |

110, 111 and 112 were merged together locally and built cleanly.

PR 109 (Celia's, not part of this) says it is waiting for Person A's review and was left alone.

## Not built (would change core things)
| Idea | What it is | Why it is interesting | What it would need |
|---|---|---|---|
| How sure were you? | Student taps sure / unsure with an answer | "Sure but wrong" is a misconception, the most useful thing to reteach | Answer model, dashboard totals |
| "I'm lost" button | Anonymous press during live mode; lecturer sees a count | Easy to show in a demo | Socket message, live screen |
| Warm-up | Next lecture opens with last time's three weakest ideas | Closes the loop from results to teaching | Link between lectures |
| Exit question | One line at the end: "what is still unclear?" grouped by an agent | Catches what multiple choice cannot | New route, privacy care with free text |
| Classes | Several classes per lecturer and student | Needed for real use | Database, access rules, screens |
| Page images for hard slides | Send code, maths and diagram slides to the model as pictures | Fixes the biggest quality gap on CS slides | New dependency, more model cost |

My pick: **How sure were you?** It is small, and no quiz result alone tells a lecturer what the class
confidently believes that is wrong.

## For the team to talk about
- The deck says nothing is auto-approved; the app auto-approves facts that pass both checks.
- The new look was merged before the group saw it.
- `docs/overnight-handover.md` lists the earlier merged changes and how to undo them.
