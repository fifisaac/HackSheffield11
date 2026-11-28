"""POST /login, POST /logout, GET /me (B6). See contracts/CONTRACTS.md.

Demo accounts only, from app/demo_accounts.json. There is no sign-up or password reset.
"""

from fastapi import APIRouter, Cookie, Depends, HTTPException, Response

import models as m
from app import db
from app.deps import COOKIE, current_user

router = APIRouter()


@router.post("/login", response_model=m.User)
def login(body: m.LoginIn, response: Response) -> m.User:
    user = db.check_login(body.username, body.password)
    if user is None:
        # Same answer for an unknown username and a wrong password.
        raise HTTPException(401, "Wrong username or password")
    response.set_cookie(
        COOKIE,
        db.create_session(user.id),
        max_age=db.SESSION_HOURS * 3600,
        path="/",
        httponly=True,
        samesite="lax",
        # Not Secure: the demo runs on plain http on localhost. Set secure=True behind https.
    )
    return user


@router.post("/logout", status_code=204)
def logout(
    _: m.User = Depends(current_user), session: str | None = Cookie(default=None)
) -> Response:
    if session:
        db.delete_session(session)
    response = Response(status_code=204)
    response.delete_cookie(COOKIE, path="/", httponly=True, samesite="lax")
    return response


@router.get("/me", response_model=m.User)
def me(user: m.User = Depends(current_user)) -> m.User:
    return user
