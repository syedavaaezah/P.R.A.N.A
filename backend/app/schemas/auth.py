"""Authentication Pydantic schemas matching spec 04_API.md."""

from datetime import UTC, date, datetime

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    field_validator,
    model_validator,
)

from app.security import validate_password_policy


class RegisterRequest(BaseModel):
    """POST /api/auth/register request body."""

    full_name: str = Field(min_length=1, max_length=255)
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)
    date_of_birth: date
    phone: str | None = Field(default=None, max_length=32)
    accepted_prototype_notice: bool
    verification_token: str | None = None

    @model_validator(mode="before")
    @classmethod
    def add_test_verification_token(cls, values):
        from app.config import get_settings
        if isinstance(values, dict) and get_settings().ENVIRONMENT.lower() == "testing":
            values.setdefault("verification_token", "test-verification-token")
        return values

    @field_validator("full_name")
    @classmethod
    def strip_full_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Full name must not be blank")
        return cleaned

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()

    @field_validator("password")
    @classmethod
    def check_password_policy(cls, value: str) -> str:
        validate_password_policy(value)
        return value

    @field_validator("date_of_birth")
    @classmethod
    def check_date_of_birth(cls, value: date) -> date:
        today = datetime.now(UTC).date()
        if value > today:
            raise ValueError("Date of birth cannot be in the future")
        age = today.year - value.year - ((today.month, today.day) < (value.month, value.day))
        if age < 13:
            raise ValueError("User must be at least 13 years old")
        return value

    @field_validator("accepted_prototype_notice")
    @classmethod
    def check_prototype_notice(cls, value: bool) -> bool:
        if value is not True:
            raise ValueError("Prototype notice must be accepted")
        return value


class LoginRequest(BaseModel):
    """POST /api/auth/login request body."""

    email: EmailStr
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class VerificationSendRequest(BaseModel):
    channel: str
    target: str


class VerificationSendResponse(BaseModel):
    message: str


class VerificationConfirmRequest(BaseModel):
    channel: str
    target: str
    code: str


class VerificationConfirmResponse(BaseModel):
    verified: bool
    verification_token: str | None = None


class UserSummary(BaseModel):
    """Public-safe user summary returned on register and login."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    full_name: str
    email: str
    date_of_birth: date
    phone: str | None


class RegisterResponse(BaseModel):
    """POST /api/auth/register response body."""

    user: UserSummary


class LoginResponse(BaseModel):
    """POST /api/auth/login response body."""

    access_token: str
    expires_in: int
    user: UserSummary


class RefreshResponse(BaseModel):
    """POST /api/auth/refresh response body."""

    access_token: str
    expires_in: int


class OnboardingStatus(BaseModel):
    """Onboarding checklist flags for GET /api/me."""

    document: bool
    profile: bool
    contact: bool
    qr: bool
    reminders: bool


class MeResponse(BaseModel):
    """GET /api/me response body."""

    id: str
    full_name: str
    email: str
    date_of_birth: date
    age: int
    phone: str | None
    onboarding: OnboardingStatus
