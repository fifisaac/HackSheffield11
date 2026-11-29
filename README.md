# Lecture Games (HackSheffield11)

The app turns a lecturer's slides into checked facts, live check-in questions and short revision games, and runs alongside a live lecture.

- **Prepare:** upload a PDF. Agents pull out facts, each with the exact quote it came from. Code checks every quote is on its slide, and a reviewer agent checks each fact. Facts that pass both become questions and games automatically; the lecturer can hide or edit anything.
- **Live:** captions of what the lecturer says, the slide follows the talk, and a question pops up on students' phones at a good moment (or when the lecturer presses **Ask now**). Results appear as students answer.
- **Students** join anonymously by scanning a QR code: no name, email or account. The lecturer only ever sees class totals, never who answered what.

See `CLAUDE.md` for how the team works and `contracts/CONTRACTS.md` for the shared data formats and API.

## Setup (once)

Needs Python 3.12+, Node 22+ and Git. From the repo root (macOS; Windows notes at the end of this section):

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
npm --prefix frontend install
cp .env.example .env
```

Then put your keys in `.env` (never commit it). The names are:

| Name | What for |
|---|---|
| `GEMINI_API_KEY` and/or `OPENROUTER_API_KEY` | the agents (OpenRouter is tried first, then Gemini) |
| `ELEVENLABS_API_KEY` | live captions (a key with the speech to text permission is enough) |
| `DEMO_PASSWORD` | one password for every demo account |
| `SESSION_SECRET` | signs login cookies |

Optional: `PUBLIC_URL`, `LIVE_PACE`, `POLL_SECONDS` (default 60), `MIN_GROUP_SIZE` (default 0, off), `CODE_QUESTIONS`, `SAMPLE_AGENTS`. Each is explained in `.env.example`. Check everything is in place (keys are only checked for being present, never printed):

```bash
.venv/bin/python backend/tools/demo.py check
```

On Windows use `.venv\Scripts\python` instead of `.venv/bin/python`, `copy` instead of `cp`, and `npm.cmd` if PowerShell blocks scripts.

## Run (two terminals)

Backend, with the short Demo timing between live polls:

```bash
LIVE_PACE=demo .venv/bin/python -m uvicorn app.main:app --reload --app-dir backend
```

Frontend, reachable from phones on the same network:

```bash
cd frontend && npm run dev -- --host
```

- **Is it running?** The backend answers `{"status":"ok"}` at http://127.0.0.1:8000/api/health. Vite prints a **Local** and a **Network** address; open http://localhost:5173 on the laptop.
- **Stop:** Ctrl+C in each terminal.
- Restart the backend after changing `.env`; it only reads it at start-up.
- The first time, macOS may ask whether Python or Node may accept incoming network connections. Choose **Allow**, or phones cannot connect.
- Data lives in `backend/data/app.db`. Backups go to `backend/data/backups/` (`demo.py backup`, `demo.py restore`).

## Logging in

| Username | Role |
|---|---|
| `lecturer`, `lecturer2` | lecturer (each sees only their own lectures) |
| `student`, `student2` … `student5` | student, **for testing only** |

The password is the value of `DEMO_PASSWORD` in your `.env`. The accounts are listed in `backend/app/demo_accounts.json`; the database follows that file at every start.

The student accounts exist only for testing, for example a script that answers live polls as several students so the totals fill in during a rehearsal. **Real students never need an account:** they scan the lecture's QR code and join as anonymous guests, with no name, email or password (see the next section).

## Students join by QR code

1. The laptop and the phones must be on the **same Wi-Fi**. Many university and venue networks stop devices reaching each other: then turn on your phone's **hotspot** and connect the laptop to it.
2. Find the laptop's address with `ipconfig getifaddr en0` (for example `192.168.0.108`). Phones use `http://<that address>:5173`.
3. On the lecture's **Live** tab press **Show the QR code**. The QR code uses the laptop's current address by itself, so you do not need to set anything. `PUBLIC_URL` in `.env` is optional: set it only for a real domain name. A stale local address there is ignored.
4. A phone that scans it joins that one lecture anonymously, and the card shows how many joined. **Stop new joins** keeps new phones out; **End lecture** closes the lecture for everyone and shows each student their own recap.

Open the dashboard on the laptop as `http://localhost:5173`: browsers only allow the microphone on localhost.

## Running a live session

1. Log in as `lecturer`, open a prepared lecture and go to **Live**.
2. Press **Show the QR code** and let students scan it.
3. Choose **Polls** (Auto + suggestions, Suggestions only, or Off) and **Timing** (Normal, or Demo for rehearsals: first poll after 20 s, then at most one a minute).
4. If you start part-way through a lecture, type the slide in **Start at slide** and press **Go**.
5. Start the sound:
   - **Start live** listens to the microphone (after a consent check).
   - **Demo: play a recording file** plays an audio or video file.
   - **Demo: listen to another tab** (Chrome or Edge) listens to a lecture playing in another tab: choose the tab and turn on **Also share tab audio**.
6. Captions appear, the slide follows the talk, and questions pop up on phones (or press **Ask now**). Each poll stays open for 60 s; students who missed one can answer it under **Catch up** until you press **End lecture**.
7. Every finished poll stays under **Previous polls**, with its answers, % right and summary. The **Results** tab shows who took part, first answers from polls and games, and what is worth going over.

## Clearing a lecture before a demo (`clear-live`)

Rehearsals leave polls, answers and guests behind. To start one lecture clean:

1. **Stop the backend** (Ctrl+C). The tool refuses to run while it is running.
2. Find the lecture's ID in the address bar on its page: `http://localhost:5173/lecturer/lectures/lec_9dfa21f263/dashboard` → `lec_9dfa21f263`.
3. Run:
   ```bash
   .venv/bin/python backend/tools/demo.py clear-live lec_xxxxxxxxxx
   ```
   It makes a backup first, then removes that lecture's polls and their answers, Why? and Still confused presses, alerts, summaries, lecturer decisions, live captions, points said aloud (and their questions), join sessions and the guests who joined. Slides, facts, prepared questions and games stay, and stopped questions become usable again.
4. Start the backend again, open the lecture, and **scan the new QR code** (the old one is gone).

## Demo runbook

1. Stop the backend, run `clear-live` on the demo lecture, start the backend with `LIVE_PACE=demo`, and start the frontend with `--host`.
2. Laptop on the hotspot (or the same Wi-Fi as the judges); open the lecture's **Live** tab on `localhost:5173`.
3. **Show the QR code**; judges scan it and the joined count goes up.
4. **Start at slide** for the part of the recording you will play; **Timing: Demo**; **Polls: Auto + suggestions**.
5. Open the recording in another tab at the chosen time and pause it. Press **Demo: listen to another tab**, choose that tab, turn on **Also share tab audio**, then press play.
6. A question pops up on every phone when the topic finishes. Answers fill in live; the summary appears after the poll.
7. Do not press **Ask now** in the minute before the expected question: it would use that question first. Use it only as a backup.
8. **End lecture**, then show the **Results** tab.

See `docs/demo/demo-script.md` for the tested timings and what to say.

## Troubleshooting

- **A phone cannot connect.** On the phone, open `http://<laptop address>:5173/api/health`. If it never loads, the network is blocking devices: use a phone hotspot. If it loads, scan the QR code again. Check that the frontend was started with `--host` and that the firewall prompt was answered **Allow**. If the laptop moved to another network, its address changed; the QR code follows it, but phones must scan the new one.
- **No automatic question pops up.** Check **Polls** is Auto + suggestions and **Timing** is Demo. An automatic poll needs a finished topic followed by a pause, and the slide must be following the talk (set **Start at slide** when starting mid-lecture). A question is never asked twice: if it was already asked (by **Ask now** too) or stopped, run `clear-live`. After any poll there is a gap of a minute in Demo timing (5 in Normal).
- **No captions.** Watch the sound meter next to LIVE. For a tab, **Also share tab audio** must be on. Run `demo.py check` to see whether `ELEVENLABS_API_KEY` is set.
- **Error 429 from the model.** The free Gemini tier has a daily limit per model, and per-minute limits. Read the quota name in the error before blaming the code. Wait, or set `GEMINI_MODELS` to a model with quota left for that run. Live captions use ElevenLabs and are not affected; preparing a lecture and the topic summaries are.
- **Old questions under Catch up, or old polls in the lists.** They are from an earlier session of that lecture: run `clear-live`.
- **The microphone is blocked.** Open the dashboard as `localhost:5173`, allow the microphone in the browser, and on macOS turn on the browser under System Settings → Privacy & Security → Microphone.

## Without keys

To click through without a backend, start the frontend with `VITE_USE_SAMPLES=true npm --prefix frontend run dev`; the screens use `contracts/samples/`. To run the backend without model keys, set `SAMPLE_AGENTS=true`: uploads then use stand-in agents that return the sample facts.

## Checks

```bash
.venv/bin/python contracts/check.py
for t in backend/app/agents/tests/test_*.py; do .venv/bin/python "$t" || break; done
.venv/bin/python backend/tests/check_api.py
npm --prefix frontend run build
```

`backend/tests/check_keys.py` makes one real call to each provider and prints the limits. `backend/tests/eval_agents.py` scores the agents on decks in `lecture slides/`.
