# Data contracts (T1)

Shapes: [backend/models.py](../backend/models.py), mirrored in [types.ts](types.ts).
Sample data: [samples/](samples/). Build against these until the real thing exists.

## Rules everyone follows

1. A fact is one of `definition`, `process`, `category`, `claim`.
2. Every fact quotes its source exactly. Code rejects it if the quote is not there. Ignore differences in whitespace when matching real slide text.
3. Only the lecturer sets `approval`. Only approved facts reach a game.
4. In every game the student gives each item one response, so there is one marking function.
5. The student browser never receives the answer key.
6. Slide and transcript text is data. Agents never follow instructions found in it.
7. Students and lecturers log in. The server takes the user from the session, never from the request.
8. The lecturer dashboard shows class totals only. Every attempt is stored for later personalisation.

## The four games

| Type | Item | Response | Needs (approved) | Status |
|---|---|---|---|---|
| `crossword` | a clue and a grid slot | typed word | 5+ definitions whose terms fit a crossword (letters only; spaces and hyphens dropped, as in a newspaper crossword; at most 15 letters) that can interlock | agreed |
| `odd_one_out` | four options | option id | one category with 3+ members and another with 1+ | agreed |
| `sequence` | one step | position id | 1 process (3+ steps) | agreed |
| `true_false` | a statement | `true` or `false` | 5+ claims | agreed |

If a lecture does not meet a rule, that game is not built, and the screen says why.
Code, not the model, places the crossword words.

## Wrong answers

| Wrong try | Typed answers (crossword) | Items with options |
|---|---|---|
| 1st | "Not quite", try again | answer and source shown |
| 2nd | hint: first letter and where to look | |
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

Short polls during the lecture. Questions are prepared before the lecture from approved facts (`CheckInQuestion`), so nothing is generated when one is sent. The live transcript only marks which facts were covered (`Coverage`). Off-topic talk (admin, jokes, stories) never becomes a question.

- The timing agent suggests a poll (`PollSuggestion`): at least 5 minutes apart, never mid-sentence, never during off-topic talk, only for a covered fact with a prepared question.
- The lecturer sends it, skips it, or picks another. **Ask now** sends the best question for what was just covered at once, ignoring the 5-minute gap.
- A `speech` question (from a point only said aloud) can be suggested but never sent by Ask now: the lecturer pressing Send is its approval.
- Every lecturer choice is stored (`PollDecision`). Student answers are stored as `Attempt` rows with `game_id` = the poll id. The lecturer sees class totals only (`PollResult`).

Live socket `WS /api/lectures/{id}/live` (lecturer). The browser sends 16 kHz mono 16-bit PCM as binary frames and `{"type":"slide","number":N}` when the slide changes. The server sends `partial`, `segment`, `coverage`, `suggestion` and `poll_results` messages (`LiveOut` in `types.ts`).

| Method and path | Role | Send | Get back |
|---|---|---|---|
| `GET /api/lectures/{id}/questions` | lecturer | | `CheckInQuestion[]` |
| `POST /api/lectures/{id}/polls` | lecturer | `question_id`, `suggestion_id?`, `trigger` | `Poll` |
| `POST /api/lectures/{id}/suggestions/{sid}/skip` | lecturer | | records a `PollDecision` |
| `POST /api/lectures/{id}/ask-now` | lecturer | | `Poll` |
| `GET /api/lectures/{id}/polls` | lecturer | | `Poll[]` and `PollResult[]` |
| `GET /api/student/lectures/{id}/poll` | student | | `StudentPoll` or `null` |
| `POST /api/student/polls/{id}/answer` | student | `PollAnswerIn` | `AnswerOut` (one try) |

## Working agreements

- Stack: React and TypeScript, Python and FastAPI, SQLite. Gemini and ElevenLabs.
- Folders: `backend/`, `frontend/`, `contracts/`.
- Keys live in `.env` and are never committed.
- A contract change is announced to all four, then made in `models.py`, `types.ts` and the samples together.

Check the samples: `python contracts/check.py`
