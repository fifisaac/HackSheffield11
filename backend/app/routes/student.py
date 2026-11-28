"""/student/... (B1, B4). See contracts/CONTRACTS.md.

Students only ever see released games, converted to StudentGame so the answer key never leaves the server.
"""

from fastapi import APIRouter, Depends, HTTPException, Response

import models as m
from app import db
from app.deps import student_user
from app.games import marking

router = APIRouter(dependencies=[Depends(student_user)])

STUDENT_FIELDS = set(m.StudentGame.model_fields)


def for_student(game: m.Game) -> m.StudentGame:
    """Drops the key and every other server-only field."""
    return m.StudentGame.model_validate(game.model_dump(include=STUDENT_FIELDS))


def released_game_or_404(game_id: str) -> m.Game:
    game = db.get_game(game_id)
    if game is None or not game.released:
        raise HTTPException(404, "Game not found")
    return game


@router.get("/student/lectures", response_model=list[m.Lecture])
def student_lectures() -> list[m.Lecture]:
    with_games = db.lecture_ids_with_released_games()
    return [lec for lec in db.list_lectures() if lec.id in with_games]


@router.get("/student/lectures/{lecture_id}/games", response_model=list[m.StudentGame])
def student_games(lecture_id: str) -> list[m.StudentGame]:
    if db.get_lecture(lecture_id) is None:
        raise HTTPException(404, "Lecture not found")
    return [for_student(g) for g in db.get_games(lecture_id, released_only=True)]


@router.post("/student/games/{game_id}/open", status_code=204)
def open_game(game_id: str, user: m.User = Depends(student_user)) -> Response:
    released_game_or_404(game_id)
    db.record_open(user.id, game_id)
    return Response(status_code=204)


@router.get("/student/games/{game_id}/progress", response_model=list[m.ItemProgress])
def progress(game_id: str, user: m.User = Depends(student_user)) -> list[m.ItemProgress]:
    """This student's latest result for each item they have tried, rebuilt from their stored
    attempts, so the page looks the same after a refresh (B4)."""
    game = released_game_or_404(game_id)
    latest = {a.item_id: a for a in db.get_attempts(game_id, user.id)}  # oldest first, so last wins
    out = []
    for item in game.items:
        attempt, key = latest.get(item.id), game.key.get(item.id)
        if attempt is None or key is None:
            continue
        result = marking.result(item, key, marking.source_of(key), attempt.try_number, attempt.correct)
        out.append(m.ItemProgress(item_id=item.id, last_response=attempt.response, result=result))
    return out
