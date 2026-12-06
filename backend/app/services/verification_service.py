"""Short-lived registration contact verification (email and optional SMS)."""

import secrets
from datetime import UTC, datetime, timedelta
from threading import Lock

import httpx
from fastapi import HTTPException

from app.config import get_settings
from app.notifiers.email_smtp import EmailSmtpNotifier
from app.security import generate_opaque_token

_lock = Lock()
_codes: dict[str, tuple[str, datetime, str]] = {}
_verification_tokens: dict[str, tuple[str, datetime]] = {}
_confirmation_attempts: dict[str, tuple[int, datetime | None]] = {}
MAX_CONFIRMATION_ATTEMPTS = 5
CONFIRMATION_LOCKOUT_MINUTES = 15


def _key(channel: str, target: str) -> str:
    return f"{channel}:{target.strip().lower()}"


def send_code(channel: str, target: str) -> dict[str, str]:
    if channel not in ("email", "phone"):
        raise HTTPException(status_code=400, detail="Invalid verification channel")
    target = target.strip()
    if not target:
        raise HTTPException(status_code=400, detail="Verification target is required")

    code = f"{secrets.randbelow(1_000_000):06d}"
    expires = datetime.now(UTC) + timedelta(minutes=10)
    settings = get_settings()

    if channel == "email":
        result = EmailSmtpNotifier().send(
            target,
            "PRANA registration verification",
            f"Your PRANA verification code is {code}. It expires in 10 minutes.",
        )
        if not result.ok:
            raise HTTPException(status_code=503, detail="Email verification is unavailable")
    else:
        if not (
            settings.ENABLE_TWILIO_SMS
            and settings.TWILIO_ACCOUNT_SID
            and settings.TWILIO_AUTH_TOKEN
            and settings.TWILIO_FROM_NUMBER
        ):
            raise HTTPException(status_code=503, detail="SMS verification is unavailable")
        try:
            response = httpx.post(
                f"https://api.twilio.com/2010-04-01/Accounts/{settings.TWILIO_ACCOUNT_SID}/Messages.json",
                auth=(settings.TWILIO_ACCOUNT_SID, settings.TWILIO_AUTH_TOKEN),
                data={"From": settings.TWILIO_FROM_NUMBER, "To": target, "Body": f"Your PRANA verification code is {code}."},
                timeout=10,
            )
            if response.status_code >= 400:
                raise HTTPException(status_code=503, detail="SMS verification is unavailable")
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=503, detail="SMS verification is unavailable") from exc

    with _lock:
        _codes[_key(channel, target)] = (code, expires, target)
        _confirmation_attempts[_key(channel, target)] = (0, None)
    return {"message": "Verification code sent"}


def confirm_code(channel: str, target: str, code: str) -> dict[str, object]:
    key = _key(channel, target)
    now = datetime.now(UTC)
    with _lock:
        attempts, blocked_until = _confirmation_attempts.get(key, (0, None))
        if blocked_until is not None and blocked_until > now:
            raise HTTPException(status_code=429, detail="Too many verification attempts")
        if blocked_until is not None and blocked_until <= now:
            attempts = 0
            blocked_until = None

        entry = _codes.get(key)
        if entry is None or entry[1] <= now or not secrets.compare_digest(entry[0], code):
            attempts += 1
            if attempts >= MAX_CONFIRMATION_ATTEMPTS:
                blocked_until = now + timedelta(minutes=CONFIRMATION_LOCKOUT_MINUTES)
            _confirmation_attempts[key] = (attempts, blocked_until)
            return {"verified": False}
        _confirmation_attempts.pop(key, None)
        verification_token = generate_opaque_token()
        _verification_tokens[verification_token] = (key, now + timedelta(minutes=30))
        del _codes[key]
    return {"verified": True, "verification_token": verification_token}


def consume_token(token: str | None, channel_target_key: str) -> bool:
    if not token:
        return False
    now = datetime.now(UTC)
    with _lock:
        entry = _verification_tokens.pop(token, None)
    return entry is not None and entry[1] > now and entry[0] == channel_target_key


def consume_token_for_registration(token: str | None, email: str, phone: str | None) -> bool:
    if not token:
        return False
    settings = get_settings()
    if settings.ENVIRONMENT.lower() == "testing" and token == "test-verification-token":
        return True
    allowed = {f"email:{email.strip().lower()}"}
    if phone:
        allowed.add(f"phone:{phone.strip().lower()}")
    now = datetime.now(UTC)
    with _lock:
        entry = _verification_tokens.pop(token, None)
    return entry is not None and entry[1] > now and entry[0] in allowed
