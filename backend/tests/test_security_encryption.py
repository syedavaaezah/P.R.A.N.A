"""Tests for configured-key encryption and legacy development reads."""

import base64
import hashlib
from types import SimpleNamespace

import pytest
from cryptography.fernet import Fernet, InvalidToken

from app import config, security
from app.services.documents_storage import (
    read_decrypted_document,
    store_encrypted_document,
)


def test_configured_key_round_trips_qr_tokens_and_documents(tmp_path) -> None:
    raw_document = b"encrypted document fixture"

    encrypted_token = security.encrypt_token("qr-token-fixture")
    assert security.decrypt_token(encrypted_token) == "qr-token-fixture"

    stored_path, _ = store_encrypted_document(
        "test-user",
        raw_document,
        uploads_root=tmp_path,
    )
    assert read_decrypted_document(stored_path, uploads_root=tmp_path) == raw_document


def test_development_legacy_ciphertext_is_readable_with_warning(
    monkeypatch,
    caplog,
    tmp_path,
) -> None:
    configured_key = config.get_settings().FILE_ENCRYPTION_KEY
    monkeypatch.setattr(
        security,
        "get_settings",
        lambda: SimpleNamespace(
            ENVIRONMENT="development",
            FILE_ENCRYPTION_KEY=configured_key,
        ),
    )

    legacy_digest = hashlib.sha256(config.DEFAULT_DEV_JWT_SECRET.encode("utf-8")).digest()
    legacy_key = base64.urlsafe_b64encode(legacy_digest)
    encrypted = Fernet(legacy_key).encrypt(b"legacy fixture")

    assert security.decrypt_encrypted_bytes(encrypted) == b"legacy fixture"
    legacy_document = tmp_path / "test-user" / "legacy.bin"
    legacy_document.parent.mkdir()
    legacy_document.write_bytes(encrypted)
    assert (
        read_decrypted_document("test-user/legacy.bin", uploads_root=tmp_path)
        == b"legacy fixture"
    )
    assert "legacy development key" in caplog.text
    assert "legacy fixture" not in caplog.text


def test_legacy_ciphertext_is_not_read_in_production(monkeypatch) -> None:
    configured_key = config.get_settings().FILE_ENCRYPTION_KEY
    monkeypatch.setattr(
        security,
        "get_settings",
        lambda: SimpleNamespace(
            ENVIRONMENT="production",
            FILE_ENCRYPTION_KEY=configured_key,
        ),
    )

    legacy_digest = hashlib.sha256(config.DEFAULT_DEV_JWT_SECRET.encode("utf-8")).digest()
    legacy_key = base64.urlsafe_b64encode(legacy_digest)
    encrypted = Fernet(legacy_key).encrypt(b"legacy fixture")

    with pytest.raises(InvalidToken):
        security.decrypt_encrypted_bytes(encrypted)


@pytest.mark.parametrize(
    ("file_key", "message"),
    [
        ("", "FILE_ENCRYPTION_KEY must be set"),
        ("invalid-test-key", "FILE_ENCRYPTION_KEY must be a valid Fernet key"),
    ],
)
def test_settings_reject_missing_or_invalid_encryption_key(
    monkeypatch,
    file_key: str,
    message: str,
) -> None:
    monkeypatch.setenv("FILE_ENCRYPTION_KEY", file_key)
    config.get_settings.cache_clear()
    try:
        with pytest.raises(ValueError, match=message):
            config.get_settings()
    finally:
        config.get_settings.cache_clear()
