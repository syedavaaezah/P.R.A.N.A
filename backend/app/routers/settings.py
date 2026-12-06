"""Owner settings routes."""

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db
from app.models.user import User, UserSettings
from app.schemas.settings_push import MealTimes, SettingsPayload

router = APIRouter(tags=["settings"])


@router.get("/settings", response_model=SettingsPayload)
def get_settings_route(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> SettingsPayload:
    """Return the owner's persisted settings."""
    settings = db.query(UserSettings).filter(UserSettings.user_id == current_user.id).first()
    if settings is None:
        settings = UserSettings(user_id=current_user.id)
        db.add(settings)
        db.commit()
        db.refresh(settings)
    return SettingsPayload(
        timezone=settings.timezone,
        meal_times=MealTimes(
            breakfast=settings.meal_times["breakfast"],
            lunch=settings.meal_times["lunch"],
            dinner=settings.meal_times["dinner"],
            bedtime=settings.meal_times["bedtime"],
        ),
        push_show_names=settings.push_show_names,
        lab_stale_months=settings.lab_stale_months,
    )


@router.put("/settings", response_model=SettingsPayload)
def update_settings_route(
    payload: SettingsPayload,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> SettingsPayload:
    """Update the owner's persisted settings."""
    settings = db.query(UserSettings).filter(UserSettings.user_id == current_user.id).first()
    if settings is None:
        settings = UserSettings(user_id=current_user.id)
        db.add(settings)
    settings.timezone = payload.timezone
    settings.meal_times = payload.meal_times.model_dump()
    settings.push_show_names = payload.push_show_names
    settings.lab_stale_months = payload.lab_stale_months
    db.commit()
    db.refresh(settings)
    return payload
