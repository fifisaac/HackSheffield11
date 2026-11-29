"""POST /answers (B4). See contracts/CONTRACTS.md.

The server counts the tries and stores every one. A finished item (right, or out of tries) returns 409.
"""

from fastapi import APIRouter, Depends, HTTPException

import models as m
from app import db
from app.deps import lecture_access, student_user
from app.games import marking
from app.routes.student import released_game_or_404

router = APIRouter(dependencies=[Depends(student_user)])

MAX_RESPONSE = 200  # longer than any word or option id


@router.post("/answers", response_model=m.AnswerOut)
def answer(body: m.AnswerIn, user: m.User = Depends(student_user)) -> m.AnswerOut:
    if len(body.response) > MAX_RESPONSE:
        raise HTTPException(422, "Response is too long")
    game = released_game_or_404(body.game_id)
    lecture_access(user, game.lecture_id)
    item = next((i for i in game.items if i.id == body.item_id), None)
    key = game.key.get(body.item_id)
    if item is None or key is None:
        raise HTTPException(404, "Item not found")
    correct = marking.is_correct(body.response, key)

    def next_try(earlier: list[m.Attempt]) -> m.Attempt | None:
        if marking.is_finished(item, earlier):
            return None
        return m.Attempt(
            user_id=user.id,  # from the session, never from the request
            game_id=game.game_id,
            item_id=item.id,
            fact_id=key.fact_id,
            response=body.response,
            correct=correct,
            try_number=len(earlier) + 1,
            at=db.now(),
        )

    attempt = db.add_try(user.id, game.game_id, item.id, next_try)
    if attempt is None:
        raise HTTPException(409, "This item is already finished")
    return marking.result(item, key, marking.source_of(key), attempt.try_number, attempt.correct)
