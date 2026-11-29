# HackSheffield11: Lecture Games

Lecture slides become checked facts, a lecturer approves them, and approved facts become games.
See `CLAUDE.md` for how we work and `contracts/CONTRACTS.md` for the shared formats.

## Setup (once)

Needs Python 3.12 or newer, Node 22 or newer, and Git. Commands are for PowerShell, from the repo root.

```powershell
Copy-Item .env.example .env
python -m venv .venv
.venv\Scripts\python -m pip install -r backend/requirements.txt
npm --prefix frontend install
```

On macOS or Linux, use `cp` and `.venv/bin/python`.

## Run (two terminals)

```powershell
.venv\Scripts\python -m uvicorn app.main:app --reload --app-dir backend
```

```powershell
npm --prefix frontend run dev
```

Open http://localhost:5173. The frontend forwards `/api` to the backend on port 8000.

If PowerShell says running scripts is disabled, use `npm.cmd` instead of `npm`.

To click through the screens without a backend, start the frontend in sample mode instead. The screens then use `contracts/samples/`, any password works, and nothing is saved:

```powershell
$env:VITE_USE_SAMPLES = "true"; npm --prefix frontend run dev
```

## Demo logins

| Username | Password | Role |
|---|---|---|
| `lecturer` | `lecturer-demo` | lecturer |
| `lecturer2` | `lecturer-demo` | a second lecturer, who sees only their own lectures |
| `student`, `student2` to `student5` | `student-demo` | student |

The accounts are listed in `backend/app/demo_accounts.json`. Edit names or add and remove accounts there, then restart the backend; the database follows the file. Set `DEMO_PASSWORD` in `.env` to give every account that password instead.

Until the real agents are ready, set `SAMPLE_AGENTS=true` in `.env` to run the upload pipeline on stand-in agents. They ignore the PDF and return the sample slides and facts, so the whole flow can be clicked through. The progress log says when they are in use.

The backend keeps its data in `backend/data/app.db`. Delete that file to start again from the sample data. To try the endpoints in a browser, open http://127.0.0.1:8000/docs and log in with `POST /api/login` first.

## API keys

Put a model key and `ELEVENLABS_API_KEY` in `.env` (never commit it). The model key is `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, or both: the agents try OpenRouter first and fall back to Gemini. Then check they work:

```powershell
.venv\Scripts\python backend/tests/check_keys.py
```

It makes one structured JSON call through `app/agents/llm.py`, the same way the extractor and reviewer call the model, and one ElevenLabs transcription, and prints the limits. On Windows the test audio is made by the built-in speech engine, so it uses no ElevenLabs credit; or pass your own short audio file.

- **OpenRouter:** the model is `OPENROUTER_MODEL` (default `google/gemini-2.5-flash`). The workspace's guardrails must allow that model, or every call fails with "blocked by guardrail"; allow it at https://openrouter.ai/workspaces/default/guardrails, or choose an allowed model. The tool prints the key's limit and the workspace's daily budget.
- **Gemini:** models are tried in the order of `GEMINI_MODELS`. Limits are per project and per model (requests per minute, tokens per minute, requests per day) and change often: see https://aistudio.google.com/rate-limit.
- **ElevenLabs:** the app only needs a key with the **speech to text** permission (`scribe_v3`). Limits are transcriptions at once, by plan: Free 8, Starter 12, Creator 20, Pro 40, Scale and Business 60; no per-minute limit is documented. A key with `user_read` also lets the tool show your plan and usage.

## Agent evaluation

`backend/tests/eval_agents.py` runs the real agents on course decks from `lecture slides/` and scores them the way the pipeline would: facts by type, definitions, crossword words placed, games built, quotes not on their slide, and (with `--review`) the reviewer's pass/flag/reject counts.

```powershell
.venv\Scripts\python backend/tests/eval_agents.py                                                  # current prompt, 5 decks
.venv\Scripts\python backend/tests/eval_agents.py --prompt backend/tests/prompts/extractor_trial.txt  # current vs trial
.venv\Scripts\python backend/tests/eval_agents.py --decks 3,8 --review --fake                        # free: sample agents
.venv\Scripts\python backend/tests/eval_agents.py --prompt backend/tests/prompts/extractor_trial.txt --repeat 3  # averaged over 3 runs
```

Model output varies from run to run, so compare prompts with `--repeat 3` or more: the table then shows each measure's mean, its range, and in how many runs a crossword was built. A trial prompt only replaces the extractor's prompt during the run. Each deck costs about 3-4 model calls per prompt (about double with `--review`). Results are saved to `backend/tests/eval_results/` (git-ignored).

## Check

```powershell
.venv\Scripts\python contracts/check.py
.venv\Scripts\python backend/tests/check_api.py
npm --prefix frontend run build
```
