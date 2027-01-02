"""Application configuration loaded from environment variables / .env."""

from functools import lru_cache
from pathlib import Path
from urllib.parse import urlparse

from cryptography.fernet import Fernet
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

    # OCR
    TESSERACT_CMD: str = "tesseract"
    FLAG_THRESHOLD: float = 0.80
    DEBUG_OCR: bool = False

    # Alerts & Notifiers
    ALERT_COOLDOWN_MINUTES: int = 10
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = ""
    SMTP_USE_TLS: bool = True
    SMTP_USE_SSL: bool = False
    SMTP_TIMEOUT_SECONDS: int = 10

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


    @property
    def allowed_frontend_origins(self) -> list[str]:
        """Return explicit, trimmed frontend origins from FRONTEND_ORIGIN (comma-separated)."""
        return [o.strip().rstrip("/") for o in self.FRONTEND_ORIGIN.split(",") if o.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings."""
    settings = Settings()
    encryption_key = settings.FILE_ENCRYPTION_KEY.strip()
    if not encryption_key:
        raise ValueError("FILE_ENCRYPTION_KEY must be set")
    try:
        Fernet(encryption_key.encode("utf-8"))
    except (ValueError, TypeError) as exc:
        raise ValueError("FILE_ENCRYPTION_KEY must be a valid Fernet key") from exc

    if settings.ENVIRONMENT.lower() == "production":
        if (
            settings.JWT_SECRET == DEFAULT_DEV_JWT_SECRET
            or "change-me" in settings.JWT_SECRET.lower()
            or "placeholder" in settings.JWT_SECRET.lower()
        ):
            raise ValueError("JWT_SECRET must be set explicitly in production")
        if not settings.DATABASE_URL or settings.DATABASE_URL.startswith("sqlite"):
            raise ValueError("Production DATABASE_URL must use PostgreSQL")
        origins = settings.allowed_frontend_origins
        if not origins:
            raise ValueError("FRONTEND_ORIGIN must contain at least one exact HTTP(S) origin")
        for origin in origins:
            parsed = urlparse(origin)
            if parsed.scheme not in ("http", "https") or parsed.hostname is None or "*" in origin:
                raise ValueError("FRONTEND_ORIGIN must contain exact HTTP(S) origins without wildcards")
        public = urlparse(settings.PUBLIC_BASE_URL)
        if public.scheme not in ("http", "https") or public.hostname is None:
            raise ValueError("PUBLIC_BASE_URL must be an absolute HTTP(S) URL")
        if not settings.COOKIE_SECURE:
            raise ValueError("COOKIE_SECURE must be true in production")
        if not settings.SMTP_HOST:
            raise ValueError("SMTP_HOST must be set in production")
        if not settings.SMTP_FROM:
            raise ValueError("SMTP_FROM must be set in production")
        if not 1 <= settings.SMTP_PORT <= 65535:
            raise ValueError("SMTP_PORT must be between 1 and 65535")
        if settings.SMTP_USE_SSL and settings.SMTP_USE_TLS:
            raise ValueError("SMTP_USE_SSL and SMTP_USE_TLS cannot both be enabled")
        if not settings.VAPID_PUBLIC_KEY or not settings.VAPID_PRIVATE_KEY:
            raise ValueError("VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set in production")
        if not settings.VAPID_SUBJECT:
            raise ValueError("VAPID_SUBJECT must be set in production")
        if not settings.VAPID_SUBJECT.lower().startswith("mailto:"):
            raise ValueError("VAPID_SUBJECT must start with mailto:")
    return settings
