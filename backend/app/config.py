"""Application configuration loaded from environment variables / .env."""

from functools import lru_cache
from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DEV_JWT_SECRET = "dev-only-insecure-secret-change-in-prod-32bytes"


class Settings(BaseSettings):
    """PRANA backend settings loaded from `.env` and process environment."""

    model_config = SettingsConfigDict(
        env_file=(str(BACKEND_DIR / ".env"), str(BACKEND_DIR.parent / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    ENVIRONMENT: str = "development"
    DATABASE_URL: str = "sqlite:///./prana.db"

    JWT_SECRET: str = DEFAULT_DEV_JWT_SECRET
    FILE_ENCRYPTION_KEY: str = ""

    FRONTEND_ORIGIN: str = "http://localhost:5173"
    PUBLIC_BASE_URL: str = "http://localhost:5173"
    COOKIE_SECURE: bool = False

    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    # OCR & Handwriting
    TESSERACT_CMD: str = "tesseract"
    FLAG_THRESHOLD: float = 0.80
    DEBUG_OCR: bool = False
    ENABLE_HANDWRITING: bool = True
    HANDWRITING_DAILY_LIMIT: int = 20
    GOOGLE_APPLICATION_CREDENTIALS: str = ""

    # Alerts & Notifiers
    ALERT_COOLDOWN_MINUTES: int = 10
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = ""
    TELEGRAM_BOT_TOKEN: str = ""
    ENABLE_TWILIO_SMS: bool = False
    TWILIO_ACCOUNT_SID: str = ""
    TWILIO_AUTH_TOKEN: str = ""
    TWILIO_FROM_NUMBER: str = ""
    TWILIO_VERIFIED_NUMBERS: str = ""

    # Web Push (VAPID)
    VAPID_PUBLIC_KEY: str = ""
    VAPID_PRIVATE_KEY: str = ""
    VAPID_SUBJECT: str = ""

    # Guidance
    SHOW_UNREVIEWED_GUIDANCE: bool = True

    # Reference data paths
    COMMON_PASSWORDS_PATH: Path = BACKEND_DIR / "data" / "common_passwords.txt"
    FIRST_AID_GUIDANCE_PATH: Path = BACKEND_DIR / "data" / "first_aid_guidance.json"

    @field_validator("JWT_SECRET")
    @classmethod
    def validate_jwt_secret_length(cls, value: str) -> str:
        """Ensure JWT_SECRET is at least 32 bytes for HS256."""
        if len(value.encode("utf-8")) < 32:
            raise ValueError("JWT_SECRET must be at least 32 bytes")
        return value


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings."""
    settings = Settings()
    if (
        settings.ENVIRONMENT.lower() == "production"
        and settings.JWT_SECRET == DEFAULT_DEV_JWT_SECRET
    ):
        raise ValueError("JWT_SECRET must be set explicitly in production")
    return settings
