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

## Check

```powershell
.venv\Scripts\python contracts/check.py
.venv\Scripts\python backend/tests/check_api.py
npm --prefix frontend run build
```
