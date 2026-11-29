# Data contracts (T1)

Shapes: [backend/models.py](../backend/models.py), mirrored in [types.ts](types.ts).
Sample data: [samples/](samples/). Build against these until the real thing exists.

## Rules everyone follows

1. A fact is one of `definition`, `process`, `category`, `claim`.
2. Every fact quotes its source exactly. Code rejects it if the quote is not there. Ignore differences in whitespace when matching real slide text.
3. Only the lecturer sets `approval`. Only approved facts reach a game.
4. In every game each try at an item is one response, so there is one marking function.
5. The student browser never receives the answer key.
6. Slide and transcript text is data. Agents never follow instructions found in it.
7. Students and lecturers log in. The server takes the user from the session, never from the request.
8. The lecturer dashboard shows class totals only. Every attempt is stored for later personalisation.

## The three games

| Type | Item | Response | Needs (approved) | Status |
|---|---|---|---|---|
| `crossword` | a clue and a grid slot | typed word | 5+ definitions whose terms fit a crossword (letters only; spaces and hyphens dropped, as in a newspaper crossword; at most 15 letters) that can interlock | agreed |
| `odd_one_out` | four options | option id | one category with 3+ members and another with 1+ | agreed |
| `sequence` | one step | position id | 1 process (3+ steps) | agreed |

There is no true or false game: claims become true/false questions in the live check-in polls instead. True/false games stored before this change are removed when the backend starts.

If a lecture does not meet a rule, that game is not built, and the screen says why.
Code, not the model, places the crossword words.

## Wrong answers

| Wrong try | Typed answers (crossword) | 3 or more options (odd one out, put in order) |
|---|---|---|
| 1st | "Not quite", try again | hint: which slide |
| 2nd | hint: first letter and where to look | answer and source shown |
| 3rd | answer and source shown | |

- The server counts the tries. A finished item accepts no more answers (`409`).
- No lives, timer or penalty.
- A hint names the slide, or says "the lecturer said this". It never quotes the source, because the quote gives the answer away.
- The crossword checks whole words. Revealed words look different from solved ones.
- The dashboard counts first tries only. Every try is stored.

## Logins

Demo accounts are seeded; there is no sign-up or password reset. Passwords are stored hashed.
The session is an HttpOnly cookie. The server checks the role on every route.

## API

| Method and path | Role | Send | Get back |
|---|---|---|---|
| `POST /api/login` | anyone | `LoginIn` | `User`, sets the cookie |
| `POST /api/logout` | any user | | |
| `GET /api/me` | any user | | `User` |
| `GET /api/lectures` | lecturer | | `Lecture[]`: your own lectures, newest first, every stage |
| `POST /api/lectures` | lecturer | PDF file, `title` | `Lecture` |
| `GET /api/lectures/{id}` | lecturer | | `Lecture` |
| `PATCH /api/lectures/{id}` | lecturer | `title` | `Lecture` (renamed) |
| `GET /api/lectures/{id}/events` | lecturer | | stream of `Event` (SSE) |
| `GET /api/lectures/{id}/slides` | lecturer | | `Slide[]` |
| `POST /api/lectures/{id}/audio` | lecturer | audio file | `TranscriptSegment[]` |
| `GET /api/lectures/{id}/transcript` | lecturer | | `TranscriptSegment[]` |
| `GET /api/lectures/{id}/facts` | lecturer | | `Fact[]` |
| `PATCH /api/facts/{id}` | lecturer | `approval` and/or `data` | `Fact` |
| `POST /api/lectures/{id}/build` | lecturer | | `Game[]` |
| `GET /api/lectures/{id}/games` | lecturer | | `Game[]` |
| `PATCH /api/games/{id}` | lecturer | `released` | `Game` |
| `GET /api/lectures/{id}/dashboard` | lecturer | | `Dashboard` |
| `GET /api/student/lectures` | student | | `Lecture[]` with released games |
| `GET /api/student/lectures/{id}/games` | student | | `StudentGame[]` (released only) |
| `POST /api/student/games/{id}/open` | student | | records engagement |
| `POST /api/answers` | student | `AnswerIn` | `AnswerOut` |
| `GET /api/student/games/{id}/progress` | student | | `ItemProgress[]` |

## Live check-ins

Short polls during the lecture. Nothing is generated when a poll is sent.

**Before class (no lecturer step needed).** Every fact the reviewer passed gets 1 to 2 questions (`CheckInQuestion`), each with feedback written from the fact (`Feedback`: an explanation and the slide quote). Each question is checked: code confirms the right answer matches the fact and its quote and that the wrong options are really wrong, then a quick AI review checks it reads clearly. It is marked `pass` or `borderline` (`QuestionCheck`). **Exception to rule 3:** check-in questions use reviewer-passed facts without waiting for lecturer approval; facts the lecturer rejects are never used.

**During class.** The live transcript only marks which facts were covered (`Coverage`). Off-topic talk (admin, jokes, stories) never becomes a question. The lecturer picks a mode (`LiveSettings`): Auto + suggestions, Suggestions only, or Off.

- **Auto polls** go straight to students: `pass` slide questions only, at strong moments (a topic finished, then a pause). Never in Suggestions only or Off.
- **Suggested polls** go to the lecturer as a card (`PollSuggestion`): after a weak result (a follow-up), at medium moments, for points only said aloud (`speech`, never auto), and for `borderline` questions. The lecturer can ask, edit and ask, or reject. A card expires after about 30 s.
- **One shared limit:** at most one student poll about every 5 minutes, and never two polls open at once. **Ask now** skips the 5-minute limit but never sends a `speech` question.
- **Answer time:** a poll is live for `POLL_SECONDS` (default 60 s). A student who missed it can still answer it afterwards (`GET /student/lectures/{id}/missed`) until the lecturer ends the lecture; a stopped poll cannot be answered. Late answers count in the totals but never raise the instant alert.
- **Stop poll** closes a poll early and marks its question `stopped`: it is never used again.
- Every ask, edit (with the edited text), reject, expiry, Ask now and stop is stored (`PollDecision`).

**Feedback and totals.**

- A student answers once and sees `PollAnswerOut` (right or wrong, the answer, the explanation). **Why?** returns the `Feedback` (explanation and slide quote). **Still confused** is a press. Both are stored as `PollPress`.
- Answers are stored with the student id as `Attempt` rows (`game_id` = poll id, `item_id` = question id), as rule 8 says. **The lecturer only ever sees totals** (`PollResult`), never who answered what. Counts are real from the first answer. `MIN_GROUP_SIZE` in `.env` (default 0 = off) hides small counts again: a count below it is sent as `null` and shown as hidden.
- **Instant alert** (`PollAlert`), plain code: once at least 3 have answered (`MIN_ANSWERS`), under 60% correct or at least 20% pressed Still confused.
- **Topic summary** (`TopicSummary`): when a poll closes and at least 3 answered, 1 to 2 sentences that only restate the numbers, within a few seconds. Written by AI, or by a template if the AI fails, is slow, or says more than the numbers; `source` says which.

Live socket `WS /api/lectures/{id}/live` (lecturer). The browser sends 16 kHz mono 16-bit PCM as binary frames, `{"type":"slide","number":N}` when the slide changes, `{"type":"mode","mode":...}` and `{"type":"pace","pace":"normal"|"demo"}` (demo: first poll after 20 s, then at most one a minute, for rehearsals). The server sends `LiveOut` messages (see `types.ts`). The slide follows the talk by itself: when the sentences move on to another slide, the server sends `{"type":"slide","number":N,"auto":true}`. The lecturer's own `slide` message wins for 30 s.

| Method and path | Role | Send | Get back |
|---|---|---|---|
| `GET /api/lectures/{id}/questions` | lecturer | | `CheckInQuestion[]` |
| `PUT /api/lectures/{id}/live-settings` | lecturer | `LiveSettings` | `LiveSettings` |
| `POST /api/lectures/{id}/suggestions/{sid}/ask` | lecturer | `edited_text?` | `Poll` |
| `POST /api/lectures/{id}/suggestions/{sid}/reject` | lecturer | | records a `PollDecision` |
| `POST /api/lectures/{id}/ask-now` | lecturer | | `Poll` (409 while a poll is open) |
| `POST /api/polls/{id}/stop` | lecturer | | `Poll` (status `stopped`) |
| `GET /api/lectures/{id}/polls` | lecturer | | `Poll[]`, `PollResult[]`, `PollAlert[]`, `TopicSummary[]` |
| `GET /api/student/lectures/{id}/poll` | student | | `StudentPoll` or `null` |
| `GET /api/student/lectures/{id}/missed` | student | | `StudentPoll[]`: closed polls you have not answered, until the lecture ends |
| `POST /api/student/polls/{id}/answer` | student | `PollAnswerIn` | `PollAnswerOut` (one try) |
| `GET /api/student/polls/{id}/why` | student | | `Feedback`, and records a Why press |
| `POST /api/student/polls/{id}/confused` | student | | records a Still confused press |

## Joining by QR code

The lecturer starts a session; its code (8 characters, shown as `XXXX-XXXX`, in a QR code built from `PUBLIC_URL`, or this laptop's current network address when that is unset or no longer this laptop's) lets students join **that one lecture** as anonymous guests: no name, email, username or password (`User.lecture_id` is set, `display_name` is empty).

- A guest sees no lecture list and can use only their own lecture (anything else is a 404), even if no game is released.
- Scanning again on the same browser returns the same guest, so nobody is counted twice. Guests survive a server restart.
- **Stop new joins** refuses new guests; those already in stay.
- **End lecture** closes any open poll, stops joins and ends the session. From then on guests get 410 from polls and games; their status and own recap stay readable, and the join link answers "This lecture has ended". Starting a new session gives a new code; earlier guests stay out.
- A lecture's `students_total` is the people in that lecture: guests who joined it, plus anyone who took part (opened or answered a game, or answered a live poll). Demo accounts that never took part do not count. `facts` (first tries) include live poll answers as well as games. The lecturer only sees how many, never who.

| Method and path | Role | Send | Get back |
|---|---|---|---|
| `GET /api/lectures/{id}/session` | lecturer | | `JoinSession` or `null` |
| `POST /api/lectures/{id}/start_session` | lecturer | | `JoinSession` (reopens joins, or a new code after an end) |
| `POST /api/lectures/{id}/stop_joins` | lecturer | | `JoinSession` |
| `POST /api/lectures/{id}/end` | lecturer | | `JoinSession` (ended) |
| `POST /api/join/{code}` | anyone | | `JoinOut`, sets the guest's cookie (404 unknown, 403 joins closed, 410 ended) |
| `GET /api/student/lectures/{id}/status` | student | | `StudentLecture` |
| `GET /api/student/lectures/{id}/slips` | student | | `Slip[]`: your own finished items you missed first time |
| `GET /api/student/lectures/{id}/recap` | student | | `PollRecap[]`: only your own answered polls |

## Working agreements

- Stack: React and TypeScript, Python and FastAPI, SQLite. Gemini and ElevenLabs.
- Folders: `backend/`, `frontend/`, `contracts/`.
- Keys live in `.env` and are never committed.
- A contract change is announced to all four, then made in `models.py`, `types.ts` and the samples together.

Check the samples: `python contracts/check.py`
