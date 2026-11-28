"""Who is calling.

B1 stand-in: every request acts as the seeded demo lecturer or demo student.
B6 replaces these two functions with the session cookie check; routes do not change.
Routes take the user from here, never from the request body.
"""

from fastapi import HTTPException

import models as m
from app import db

DEMO_LECTURER = "u_lec"
DEMO_STUDENT = "u_s1"


def _demo(user_id: str) -> m.User:
    user = db.get_user(user_id)
    if user is None:
        raise HTTPException(401, "Not logged in")
    return user


def lecturer_user() -> m.User:
    return _demo(DEMO_LECTURER)


def student_user() -> m.User:
    return _demo(DEMO_STUDENT)
