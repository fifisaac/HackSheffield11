# Setup on a new Windows machine

See the root README for the full version.

1. `python -m venv .venv`
2. `.venv\Scripts\python -m pip install -r backend/requirements.txt`
3. `npm.cmd --prefix frontend install` (use `npm.cmd` if PowerShell says scripts are disabled)
4. `copy .env.example .env`, then add the keys yourself
5. `powershell -ExecutionPolicy Bypass -File start.ps1`
6. `.venv\Scripts\python backend/tools/demo.py check`
