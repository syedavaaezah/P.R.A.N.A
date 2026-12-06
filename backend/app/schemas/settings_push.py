"""Settings and Web Push Pydantic schemas matching spec 04_API.md."""

import re
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, Field, field_validator


class MealTimes(BaseModel):
    """User meal anchor times."""

    breakfast: str
    lunch: str
    dinner: str
    bedtime: str

    @field_validator("breakfast", "lunch", "dinner", "bedtime")
    @classmethod
    def validate_meal_time(cls, value: str) -> str:
        if not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", value):
            raise ValueError("Meal times must use HH:MM format")
        return value


class SettingsPayload(BaseModel):
    """GET / PUT /api/settings payload."""

    timezone: str = Field(max_length=64)
    meal_times: MealTimes
    push_show_names: bool
    lab_stale_months: int = Field(default=6, ge=1, le=60)

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError as exc:
            raise ValueError("Unknown timezone") from exc
        return value


class VapidPublicKeyResponse(BaseModel):
    """GET /api/push/vapid-public-key response."""

    key: str


class PushSubscriptionKeys(BaseModel):
    """Web Push encryption keys."""

    p256dh: str = Field(min_length=1, max_length=255)
    auth: str = Field(min_length=1, max_length=255)


class PushSubscribeRequest(BaseModel):
    """POST /api/push/subscribe request body."""

    endpoint: str = Field(min_length=1, max_length=1024)
    keys: PushSubscriptionKeys
    user_agent: str = Field(default="", max_length=512)

    @field_validator("endpoint")
    @classmethod
    def validate_endpoint(cls, value: str) -> str:
        if not value.startswith("https://"):
            raise ValueError("Push subscription endpoints must use HTTPS")
        return value


class PushUnsubscribeRequest(BaseModel):
    """DELETE /api/push/subscribe request body."""

    endpoint: str = Field(min_length=1, max_length=1024)


class PushTestResponse(BaseModel):
    """POST /api/push/test response (PROVISIONAL)."""

    sent: int
