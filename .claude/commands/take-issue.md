---
description: Claim a GitHub issue, build it on its own branch and open a pull request
argument-hint: <issue number, or your person letter a-d>
---

Argument: $ARGUMENTS

Follow "Working on an issue" in CLAUDE.md.

- If the argument is a number, that is the issue.
- If it is a letter a to d, list open issues labelled `person-<letter>`. Pick the one with no open blockers and the earliest planned hours, skipping `stretch` while other work is ready. Tell me which and wait for my yes.
- If it is empty, ask me for one.

Before claiming, check the working tree is clean. If it is not, stop and tell me.
Read the whole issue and the contract files, give me a short plan, then build it.
Finish with the pull request link, how to try it, and anything not done.
