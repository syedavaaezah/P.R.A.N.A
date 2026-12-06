"""Comprehensive tests for QR-based emergency access (Rules 3, 4, 5, 11, rotation, rate limits)."""

import base64
import hashlib
from datetime import UTC, datetime

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.config import DEFAULT_DEV_JWT_SECRET
from app.models import AuditLog, QrToken, User
from app.security import (
    PublicFailureBlocker,
    hash_token,
    public_failure_blocker,
    rate_limiter,
)

ALLOWED_PUBLIC_EMERGENCY_KEYS = {
    "first_name",
    "surname_initial",
    "age",
    "blood_group",
    "blood_group_note",
    "headline",
    "allergies",
    "conditions",
    "medications",
    "guidance",
    "contacts",
    "notes",
    "emergency_numbers",
    "updated_at",
    "entered_by",
}


def _register_and_login(
    client: TestClient,
    *,
    email: str,
    full_name: str,
    password: str = "ValidPass123!",
) -> dict[str, str]:
    rate_limiter.reset()
    reg = client.post(
        "/api/auth/register",
        json={
            "full_name": full_name,
            "email": email,
            "password": password,
            "date_of_birth": "1998-05-10",
            "accepted_prototype_notice": True,
        },
    )
    assert reg.status_code == 201
    rate_limiter.reset()
    login = client.post(
        "/api/auth/login",
        json={"email": email, "password": password},
    )
    assert login.status_code == 200
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


def _extract_token_from_url(url: str) -> str:
    return url.rsplit("/e/", maxsplit=1)[-1]


def test_qr_issuance_encrypted_storage_redownload_and_idempotency(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, SessionMaker = api_client
    headers = _register_and_login(
        client, email="neha@example.com", full_name="Neha Kulkarni"
    )

    # Before QR is generated, GET /api/emergency/qr -> 404
    assert client.get("/api/emergency/qr", headers=headers).status_code == 404

    # POST /api/emergency/qr creates active QR, stores only hash + Fernet encrypted token
    create_res = client.post("/api/emergency/qr", headers=headers)
    assert create_res.status_code == 200
    body = create_res.json()
    assert body["active"] is True
    assert "/e/" in body["url"]
    raw_token = _extract_token_from_url(body["url"])
    png_bytes = base64.b64decode(body["qr_png_base64"])
    assert png_bytes.startswith(b"\x89PNG\r\n\x1a\n")

    with SessionMaker() as db:
        rows = list(db.scalars(select(QrToken)))
        assert len(rows) == 1
        qr = rows[0]
        assert qr.token_hash == hash_token(raw_token)
        assert qr.token_hash != raw_token
        assert qr.token_encrypted is not None
        assert raw_token not in qr.token_encrypted

    # Calling POST /api/emergency/qr again is idempotent (same token/URL)
    second_res = client.post("/api/emergency/qr", headers=headers)
    assert second_res.status_code == 200
    assert second_res.json()["url"] == body["url"]

    # GET /api/emergency/qr?download=1 re-downloads and records qr_downloaded audit
    dl_res = client.get("/api/emergency/qr?download=1", headers=headers)
    assert dl_res.status_code == 200
    assert dl_res.json()["url"] == body["url"]

    with SessionMaker() as db:
        events = list(db.scalars(select(AuditLog.event_type)))
        assert "qr_generated" in events
        assert "qr_downloaded" in events


def test_qr_created_with_legacy_development_key_remains_retrievable(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, SessionMaker = api_client
    headers = _register_and_login(
        client, email="legacy-qr@example.com", full_name="Legacy QR User"
    )
    created = client.post("/api/emergency/qr", headers=headers).json()
    raw_token = _extract_token_from_url(created["url"])
    legacy_key = base64.urlsafe_b64encode(
        hashlib.sha256(DEFAULT_DEV_JWT_SECRET.encode("utf-8")).digest()
    )

    with SessionMaker() as db:
        qr = db.scalar(select(QrToken).where(QrToken.is_active.is_(True)))
        assert qr is not None
        qr.token_encrypted = Fernet(legacy_key).encrypt(raw_token.encode("utf-8")).decode("ascii")
        db.commit()

    retrieved = client.get("/api/emergency/qr", headers=headers)
    assert retrieved.status_code == 200
    assert retrieved.json()["url"] == created["url"]
    assert client.get(f"/api/public/emergency/{raw_token}").status_code == 200


def test_public_emergency_rules_3_4_11_and_preview_parity(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    """Rules 3, 4, 11: Public response has exact allowed keys, zero PII leaks, and audits view."""
    client, SessionMaker = api_client
    headers = _register_and_login(
        client, email="neha.pub@example.com", full_name="Neha Kulkarni"
    )

    # Configure emergency profile
    profile_res = client.put(
        "/api/emergency/profile",
        headers=headers,
        json={
            "blood_group": "A+",
            "allergies": ["Penicillin"],
            "conditions": [{"label": "Epilepsy", "guidance_key": "epilepsy"}],
            "headline_condition_key": "epilepsy",
            "critical_medications": [{"name": "Levetiracetam", "dose": "500 mg"}],
            "notes": "Call father first",
            "notify_on_scan": True,
        },
    )
    assert profile_res.status_code == 200

    # Add 2 contacts with email and telegram_chat_id (must NEVER appear in public response)
    c1 = client.post(
        "/api/emergency/contacts",
        headers=headers,
        json={
            "name": "Suresh",
            "relation": "Father",
            "email": "suresh.private@example.com",
            "phone": "+919000000001",
            "telegram_chat_id": "tg-secret-999",
            "position": 1,
        },
    )
    assert c1.status_code == 201

    qr_res = client.post("/api/emergency/qr", headers=headers)
    raw_token = _extract_token_from_url(qr_res.json()["url"])

    # Public scan WITHOUT Authorization header
    pub_res = client.get(f"/api/public/emergency/{raw_token}")
    assert pub_res.status_code == 200
    pub_json = pub_res.json()

    # Rule 3: exact key set
    assert set(pub_json.keys()) == ALLOWED_PUBLIC_EMERGENCY_KEYS
    assert pub_json["first_name"] == "Neha"
    assert pub_json["surname_initial"] == "K"
    assert pub_json["blood_group"] == "A+"
    assert pub_json["headline"]["key"] == "epilepsy"
    assert len(pub_json["guidance"]) == 1
    assert pub_json["guidance"][0]["key"] == "epilepsy"

    # Rule 4: never expose email, telegram id, full surname, DOB, address, document ids
    serialized = str(pub_json)
    assert "suresh.private@example.com" not in serialized
    assert "tg-secret-999" not in serialized
    assert "Kulkarni" not in serialized
    assert "1998-05-10" not in serialized
    assert pub_json["contacts"] == [
        {"name": "Suresh", "relation": "Father", "phone": "+919000000001"}
    ]

    # Preview uses exact same serializer
    preview_res = client.get("/api/emergency/preview", headers=headers)
    assert preview_res.status_code == 200
    assert preview_res.json() == pub_json

    # Rule 11: emergency_viewed audit written in same transaction + scan_count incremented
    with SessionMaker() as db:
        qr = db.scalar(select(QrToken))
        assert qr is not None
        assert qr.scan_count == 1
        assert qr.last_scanned_at is not None

        viewed = db.scalar(
            select(AuditLog).where(AuditLog.event_type == "emergency_viewed")
        )
        assert viewed is not None
        assert viewed.actor_type == "public_qr"
        assert viewed.result == "success"


def test_qr_rotation_invalidates_old_token_and_deletes_encrypted_copy(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    """Rule 5: Rotated QR token returns 404 on public endpoint and clears token_encrypted."""
    client, SessionMaker = api_client
    headers = _register_and_login(
        client, email="rotate@example.com", full_name="Rohan Verma"
    )

    qr_1 = client.post("/api/emergency/qr", headers=headers).json()
    old_token = _extract_token_from_url(qr_1["url"])

    rot_res = client.post("/api/emergency/qr/rotate", headers=headers)
    assert rot_res.status_code == 200
    new_token = _extract_token_from_url(rot_res.json()["url"])
    assert new_token != old_token

    # Old token immediately returns 404
    old_pub = client.get(f"/api/public/emergency/{old_token}")
    assert old_pub.status_code == 404
    assert old_pub.json() == {"detail": "Not found"}

    # New token works
    assert client.get(f"/api/public/emergency/{new_token}").status_code == 200

    with SessionMaker() as db:
        old_row = db.scalar(select(QrToken).where(QrToken.token_hash == hash_token(old_token)))
        assert old_row is not None
        assert old_row.is_active is False
        assert old_row.rotated_at is not None
        assert old_row.token_encrypted is None


def test_unauthorized_access_cross_user_contacts_and_profile_validation(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, _ = api_client

    # Unauthenticated owner routes -> 401
    for method, path in (
        ("GET", "/api/guidance/conditions"),
        ("GET", "/api/emergency/profile"),
        ("GET", "/api/emergency/preview"),
        ("GET", "/api/emergency/contacts"),
        ("GET", "/api/emergency/qr"),
        ("POST", "/api/emergency/qr"),
        ("POST", "/api/emergency/qr/rotate"),
    ):
        assert client.request(method, path).status_code == 401

    headers_a = _register_and_login(client, email="a.em@example.com", full_name="Owner A")
    headers_b = _register_and_login(client, email="b.em@example.com", full_name="Owner B")

    # Invalid headline_condition_key -> 422
    bad_prof = client.put(
        "/api/emergency/profile",
        headers=headers_b,
        json={
            "blood_group": "O+",
            "allergies": [],
            "conditions": [{"label": "Asthma", "guidance_key": "asthma"}],
            "headline_condition_key": "epilepsy",
            "critical_medications": [],
            "notes": "",
            "notify_on_scan": True,
        },
    )
    assert bad_prof.status_code == 422

    # Max 2 contacts -> 3rd returns 409
    c1 = client.post(
        "/api/emergency/contacts",
        headers=headers_b,
        json={"name": "C1", "relation": "Mother", "email": "c1@example.com", "position": 1},
    )
    assert c1.status_code == 201
    c2 = client.post(
        "/api/emergency/contacts",
        headers=headers_b,
        json={"name": "C2", "relation": "Brother", "email": "c2@example.com", "position": 2},
    )
    assert c2.status_code == 201
    c3 = client.post(
        "/api/emergency/contacts",
        headers=headers_b,
        json={"name": "C3", "relation": "Friend", "email": "c3@example.com", "position": 2},
    )
    assert c3.status_code == 409

    # Owner A cannot update or delete Owner B's contact -> 404 (never 403)
    cid = c1.json()["id"]
    assert (
        client.put(
            f"/api/emergency/contacts/{cid}",
            headers=headers_a,
            json={"name": "Hacked", "relation": "X", "email": "x@example.com", "position": 1},
        ).status_code
        == 404
    )
    assert client.delete(f"/api/emergency/contacts/{cid}", headers=headers_a).status_code == 404


def test_public_rate_limit_and_20_failure_block(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, _ = api_client
    headers = _register_and_login(client, email="rl@example.com", full_name="Rate Limit")
    qr_res = client.post("/api/emergency/qr", headers=headers)
    valid_token = _extract_token_from_url(qr_res.json()["url"])

    # Unknown token -> 404
    assert client.get("/api/public/emergency/does-not-exist").status_code == 404

    # 30/min/IP rate limit on public endpoint
    rate_limiter.reset()
    public_failure_blocker.reset()
    for _ in range(30):
        assert client.get(f"/api/public/emergency/{valid_token}").status_code == 200
    assert client.get(f"/api/public/emergency/{valid_token}").status_code == 429

    # 20 failures/min -> blocked for 5 min (even valid token returns 429)
    rate_limiter.reset()
    public_failure_blocker.reset()
    for i in range(20):
        assert client.get(f"/api/public/emergency/bad-token-{i}").status_code == 404
    assert client.get(f"/api/public/emergency/{valid_token}").status_code == 429


def test_db_enforces_one_active_qr_per_user_and_allows_multiple_inactive(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    """Partial unique index rejects 2 active QR tokens per user while allowing multiple inactive."""
    client, SessionMaker = api_client
    headers = _register_and_login(
        client, email="unique.qr@example.com", full_name="Unique QR"
    )

    assert client.post("/api/emergency/qr", headers=headers).status_code == 200
    assert client.post("/api/emergency/qr/rotate", headers=headers).status_code == 200
    assert client.post("/api/emergency/qr/rotate", headers=headers).status_code == 200

    with SessionMaker() as db:
        user = db.scalar(select(User).where(User.email == "unique.qr@example.com"))
        assert user is not None

        all_tokens = list(db.scalars(select(QrToken).where(QrToken.user_id == user.id)))
        active_tokens = [t for t in all_tokens if t.is_active]
        inactive_tokens = [t for t in all_tokens if not t.is_active]
        assert len(active_tokens) == 1
        assert len(inactive_tokens) == 2

        # Direct DB insert of a second active token for the same user must fail
        duplicate_active = QrToken(
            user_id=user.id,
            token_hash="d" * 64,
            token_encrypted=None,
            is_active=True,
        )
        db.add(duplicate_active)
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

        # Direct DB insert of another inactive historical token succeeds
        extra_inactive = QrToken(
            user_id=user.id,
            token_hash="e" * 64,
            token_encrypted=None,
            is_active=False,
            rotated_at=datetime.now(UTC),
        )
        db.add(extra_inactive)
        db.commit()


def test_public_failure_blocker_prunes_expired_entries(monkeypatch: pytest.MonkeyPatch) -> None:
    """Expired _failures and _blocked_until entries are pruned without affecting active blocks."""
    current_time = 1000.0
    monkeypatch.setattr("app.security.time.monotonic", lambda: current_time)

    blocker = PublicFailureBlocker(
        max_failures=20,
        window_seconds=60,
        block_seconds=300,
        cleanup_interval_seconds=10.0,
    )

    # Record 19 failures for stale IP and 20 failures (blocked) for blocked IP
    for _ in range(19):
        blocker.record_failure("10.0.0.1")
    for _ in range(20):
        blocker.record_failure("10.0.0.2")

    assert "10.0.0.1" in blocker._failures
    assert "10.0.0.2" in blocker._blocked_until
    assert "10.0.0.2" not in blocker._failures

    # Advance past both 60s window and 300s block, then trigger check from another IP
    current_time = 1301.0
    blocker.check_blocked("10.0.0.3")

    assert "10.0.0.1" not in blocker._failures
    assert "10.0.0.2" not in blocker._blocked_until
