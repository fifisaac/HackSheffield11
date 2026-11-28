"""POST /answers (B4). See contracts/CONTRACTS.md.

PLACEHOLDER until B4 (#19): checks the game and item exist, then always returns the first
sample AnswerOut ("not quite", 2 tries left). It does not mark, count tries or store attempts.
B4 must replace this as soon as Person C needs real marking for the games.
"""

import json

from fastapi import APIRouter, Depends, HTTPException

import models as m
from app import db
from app.deps import student_user
from app.routes.student import released_game_or_404

router = APIRouter(dependencies=[Depends(student_user)])


@router.post("/answers", response_model=m.AnswerOut)
def answer(body: m.AnswerIn, user: m.User = Depends(student_user)) -> m.AnswerOut:
    game = released_game_or_404(body.game_id)
    if body.item_id not in {i.id for i in game.items}:
        raise HTTPException(404, "Item not found")
    sample = json.loads((db.SAMPLES / "answer_out.json").read_text(encoding="utf-8"))
    return m.AnswerOut.model_validate(sample[0])
