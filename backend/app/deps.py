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


def lecture_access(user: m.User, lecture_id: str, allow_ended: bool = False) -> None:
    """A guest (joined by QR code) may use only their own lecture: anything else is a 404, as if it
    did not exist. Once the lecturer ends the lecture, polls and games give 410; the lecture's
    status and the guest's own recap stay readable (allow_ended). Demo accounts are not limited."""
    if user.lecture_id is None:
        return
    if user.lecture_id != lecture_id:
        raise HTTPException(404, "Lecture not found")
    if not allow_ended:
        session = db.join_session(db.guest_code(user.id) or "")
        if session is None or session["ended_at"] is not None:
            raise HTTPException(410, "This lecture has ended")
