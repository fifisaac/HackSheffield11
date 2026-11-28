"""Run from the repo root: python -m uvicorn app.main:app --reload --app-dir backend"""

from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI

from app.routes import answers, auth, facts, games, lectures, live, live_socket, student

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

app = FastAPI(title="Lecture Games")

# Every router is wired here already. Add endpoints inside the router files.
for module in (auth, lectures, facts, games, student, answers, live, live_socket):
    app.include_router(module.router, prefix="/api")


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
