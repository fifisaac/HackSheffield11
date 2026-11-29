# Overnight work, 29 November

Starting point: `main` at `68d5baa`. Database copy from before the work:
`backend/data/backups/app-before-overnight-0335.db` (on the computer that ran it).

## Merged
- b93ac58 PR 107  demo-docs
- cd97028 PR 106  demo-tools
- 92aacbc PR 105  code-questions
- 13db49f PR 104  my-slips
- b329458 PR 103  hint-ladder
- c99129b PR 102  ordered-proofs
- adb62d6 PR 101  hard-slides
- 64e8989 PR 100  quote-symbols
- and the pull request that adds this file

| Change | Whose area |
|---|---|
| Quote matching handles symbols, ligatures, subscripts | A |
| Preparation names slides to check by eye (code, maths, diagrams, blank) | A, B, D |
| Algorithm and proof steps become put-in-order facts | A |
| Hint and second try for items with 3+ options (changes `models.py`, `CONTRACTS.md`) | B, C |
| "Try these again" list; new route `/student/lectures/{id}/slips` | B, C |
| Code indentation kept; code output questions **off** unless `CODE_QUESTIONS=true` | A |
| `backend/tools/demo.py`, `start.ps1` | B |
| Demo drafts in `docs/demo/` | D |

## Decide in the morning
1. **Approval wording.** The deck says nothing is auto-approved; the app auto-approves facts that pass both checks.
2. **Code output questions:** on or off.
3. **Hint ladder:** keep the second try, or go back to one.

## Tested
- All agent tests, `check_api.py`, `contracts/check.py`, `npm run build`.
- Upload to play with the real models on a database copy, using a made-up two-topic deck.
- The planted instructions in that deck were not followed.

## Not tested
- Live mode in the browser, microphone, recorded-lecture playback (no `ELEVENLABS_API_KEY` here).
- QR join from a phone. The "Try these again" list and the "Check by eye" note on screen.
- Put in order's second try, clicked by hand. Real lecture decks. `start.ps1`, and `demo.py reset` end to end.

## Not done
- Fewer duplicate questions (needs scoring on real decks).
- Multiple classes.

## Rolling back
Undo the newest first, one per merge, on a branch, then open a pull request:

```
git revert -m 1 <merge commit>
```

To undo all of it, revert every merge listed above in that order. Later commits that touch the
same lines will need resolving by hand. The database is not undone by git:
`.venv\Scripts\python backend/tools/demo.py restore backend/data/backups/app-before-overnight-0335.db`
(do this before reverting, while the tool still exists).
