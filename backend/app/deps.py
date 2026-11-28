"""Who is calling, from the session cookie (B6).

Every router depends on lecturer_user or student_user, so every route checks the role.
Routes take the user from here, never from the request body.
"""

from fastapi import Cookie, Depends, HTTPException

import models as m
from app import db

COOKIE = "session"


def current_user(session: str | None = Cookie(default=None)) -> m.User:
    user = db.session_user(session) if session else None
    if user is None:
        raise HTTPException(401, "Not logged in")
    return user


def lecturer_user(user: m.User = Depends(current_user)) -> m.User:
    if user.role != "lecturer":
        raise HTTPException(403, "Lecturers only")
    return user


def student_user(user: m.User = Depends(current_user)) -> m.User:
    if user.role != "student":
        raise HTTPException(403, "Students only")
    return user
