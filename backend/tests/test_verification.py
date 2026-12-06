"""Registration OTP expiry, reuse, duplicate-send, and bypass tests."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

from fastapi import HTTPException

from app.services import verification_service


def _clear_verification_state() -> None:
    verification_service._codes.clear()
    verification_service._verification_tokens.clear()
    verification_service._confirmation_attempts.clear()


def test_invalid_and_expired_codes_are_rejected(monkeypatch) -> None:
    _clear_verification_state()
    monkeypatch.setattr(
        verification_service,
        "get_settings",
        lambda: SimpleNamespace(
            SMTP_HOST="smtp.example",
            SMTP_PORT=587,
            SMTP_USER="",
            SMTP_PASSWORD="",
            SMTP_FROM="",
            ENABLE_TWILIO_SMS=False,
            TWILIO_ACCOUNT_SID="",
            TWILIO_AUTH_TOKEN="",
            TWILIO_FROM_NUMBER="",
        ),
    )
    monkeypatch.setattr(
        "app.notifiers.email_smtp.EmailSmtpNotifier.send",
        lambda self, recipient, subject, body: SimpleNamespace(ok=True),
    )

    verification_service.send_code("email", "otp@example.com")
    assert verification_service.confirm_code("email", "otp@example.com", "999999")["verified"] is False

    key = verification_service._key("email", "otp@example.com")
    code, _expires, target = verification_service._codes[key]
    verification_service._codes[key] = (code, datetime.now(UTC) - timedelta(seconds=1), target)
    assert verification_service.confirm_code("email", "otp@example.com", code)["verified"] is False


def test_duplicate_send_replaces_previous_code(monkeypatch) -> None:
    _clear_verification_state()
    monkeypatch.setattr(
        verification_service,
        "get_settings",
        lambda: SimpleNamespace(
            SMTP_HOST="smtp.example",
            SMTP_PORT=587,
            SMTP_USER="",
            SMTP_PASSWORD="",
            SMTP_FROM="",
            ENABLE_TWILIO_SMS=False,
            TWILIO_ACCOUNT_SID="",
            TWILIO_AUTH_TOKEN="",
            TWILIO_FROM_NUMBER="",
        ),
    )
    monkeypatch.setattr(
        "app.notifiers.email_smtp.EmailSmtpNotifier.send",
        lambda self, recipient, subject, body: SimpleNamespace(ok=True),
    )

    verification_service.send_code("email", "duplicate@example.com")
    key = verification_service._key("email", "duplicate@example.com")
    old_code = verification_service._codes[key][0]
    verification_service.send_code("email", "duplicate@example.com")
    new_code = verification_service._codes[key][0]

    assert old_code != new_code
    assert verification_service.confirm_code("email", "duplicate@example.com", old_code)["verified"] is False
    assert verification_service.confirm_code("email", "duplicate@example.com", new_code)["verified"] is True


def test_verification_token_is_single_use_and_matches_target(monkeypatch) -> None:
    _clear_verification_state()
    monkeypatch.setattr(
        verification_service,
        "get_settings",
        lambda: SimpleNamespace(ENVIRONMENT="development"),
    )
    key = verification_service._key("email", "match@example.com")
    token = "single-use-token"
    verification_service._verification_tokens[token] = (
        key,
        datetime.now(UTC) + timedelta(minutes=30),
    )

    assert verification_service.consume_token_for_registration(token, "match@example.com", None) is True
    assert verification_service.consume_token_for_registration(token, "match@example.com", None) is False
    assert verification_service.consume_token_for_registration("other", "match@example.com", None) is False


def test_test_verification_token_cannot_bypass_in_development(monkeypatch) -> None:
    _clear_verification_state()
    monkeypatch.setattr(
        verification_service,
        "get_settings",
        lambda: SimpleNamespace(ENVIRONMENT="development"),
    )
    assert verification_service.consume_token_for_registration(
        "test-verification-token",
        "bypass@example.com",
        None,
    ) is False


def test_confirmation_attempt_lockout(monkeypatch) -> None:
    _clear_verification_state()
    monkeypatch.setattr(
        verification_service,
        "get_settings",
        lambda: SimpleNamespace(
            SMTP_HOST="smtp.example",
            SMTP_PORT=587,
            SMTP_USER="",
            SMTP_PASSWORD="",
            SMTP_FROM="",
            ENABLE_TWILIO_SMS=False,
            TWILIO_ACCOUNT_SID="",
            TWILIO_AUTH_TOKEN="",
            TWILIO_FROM_NUMBER="",
        ),
    )
    monkeypatch.setattr(
        "app.notifiers.email_smtp.EmailSmtpNotifier.send",
        lambda self, recipient, subject, body: SimpleNamespace(ok=True),
    )

    verification_service.send_code("email", "lockout@example.com")
    for _ in range(verification_service.MAX_CONFIRMATION_ATTEMPTS):
        result = verification_service.confirm_code("email", "lockout@example.com", "999999")
        assert result["verified"] is False

    try:
        verification_service.confirm_code("email", "lockout@example.com", "999999")
    except HTTPException as exc:
        assert exc.status_code == 429
    else:
        raise AssertionError("Expected confirmation attempt lockout")
