"""PATCH /facts/{id} (B1). See contracts/CONTRACTS.md."""

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import ValidationError

import models as m
from app import db
from app.deps import lecturer_user

router = APIRouter(dependencies=[Depends(lecturer_user)])


class FactPatch(m.Model):
    approval: Literal["pending", "approved", "rejected"] | None = None
    data: dict[str, Any] | None = None  # the whole data object for the fact's type


@router.patch("/facts/{fact_id}", response_model=m.Fact)
def patch_fact(fact_id: str, patch: FactPatch, user: m.User = Depends(lecturer_user)) -> m.Fact:
    fact = db.get_fact(fact_id)
    if fact is None or db.lecture_owner(fact.lecture_id) != user.id:  # only the lecture's own lecturer
        raise HTTPException(404, "Fact not found")
    doc = fact.model_dump()
    if patch.approval is not None:
        doc["approval"] = patch.approval
    if patch.data is not None and patch.data != doc["data"]:
        doc["data"] = patch.data
        doc["edited"] = True
    try:
        updated = db.FactAdapter.validate_python(doc)
    except ValidationError as e:
        raise HTTPException(422, e.errors(include_url=False)) from None
    db.save_facts([updated])
    return updated
