"""POST /login, POST /logout, GET /me (B6). See contracts/CONTRACTS.md.

Demo accounts only, from app/demo_accounts.json. There is no sign-up or password reset.
"""

import re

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


def _set_session_cookie(response: Response, user_id: str) -> None:
    response.set_cookie(
        COOKIE,
        db.create_session(user_id),
        max_age=db.SESSION_HOURS * 3600,
        path="/",
        httponly=True,
        samesite="lax",
    )


@router.post("/join/{code}", response_model=m.JoinOut)
def join(code: str, response: Response, session: str | None = Cookie(default=None)) -> m.JoinOut:
    """Scanning the QR code: become an anonymous guest of that one lecture. No login needed.
    The same browser scanning again gets the same guest back, so nobody is counted twice."""
    code = re.sub(r"[^A-Za-z0-9]", "", code).upper()
    joining = db.join_session(code)
    if joining is None:
        raise HTTPException(404, "This code is not valid. Check it with your lecturer.")
    if joining["ended_at"] is not None:
        raise HTTPException(410, "This lecture has ended")
    current = db.session_user(session) if session else None
    if current is not None and current.lecture_id == joining["lecture_id"] and db.guest_code(current.id) == code:
        return m.JoinOut(lecture_id=current.lecture_id)  # a rescan: same guest
    if not joining["joins_open"]:
        raise HTTPException(403, "New joins are closed. Ask your lecturer.")
    guest = db.add_guest(joining["lecture_id"], code)
    if session:
        db.delete_session(session)  # whoever was logged in on this browser before is logged out
    _set_session_cookie(response, guest.id)
    return m.JoinOut(lecture_id=guest.lecture_id)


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
