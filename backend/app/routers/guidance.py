"""Guidance router matching spec 04_API.md."""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.deps import get_current_user
from app.models.user import User
from app.schemas.emergency import GuidanceConditionSummary
from app.services import guidance_service

router = APIRouter(tags=["guidance"])


@router.get("/guidance/conditions", response_model=list[GuidanceConditionSummary])
def list_guidance_conditions(
    current_user: Annotated[User, Depends(get_current_user)],
) -> list[GuidanceConditionSummary]:
    """Return available first-aid guidance conditions."""
    return guidance_service.list_guidance_conditions()
