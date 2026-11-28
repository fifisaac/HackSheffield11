"""PATCH /games/{id} (B1). See contracts/CONTRACTS.md."""

from fastapi import APIRouter, Depends, HTTPException

import models as m
from app import db
from app.deps import lecturer_user

router = APIRouter(dependencies=[Depends(lecturer_user)])


class GamePatch(m.Model):
    released: bool


@router.patch("/games/{game_id}", response_model=m.Game)
def patch_game(game_id: str, patch: GamePatch, user: m.User = Depends(lecturer_user)) -> m.Game:
    game = db.get_game(game_id)
    if game is None or db.lecture_owner(game.lecture_id) != user.id:  # only the lecture's own lecturer
        raise HTTPException(404, "Game not found")
    game.released = patch.released
    db.save_games([game])
    return game
