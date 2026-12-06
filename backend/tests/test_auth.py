"""Focused tests for authentication schemas, service, router, rotation, and rate limiting."""

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import pytest
from app.deps import get_db
from app.models import AuditLog, Base, RefreshToken, UserSettings
from app.routers.auth import router as auth_router
from app.security import SlidingWindowRateLimiter, hash_token, rate_limiter
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool


@pytest.fixture()
def auth_client() -> tuple[TestClient, sessionmaker[Session]]:
    """Create a minimal FastAPI app mounting auth_router with an isolated SQLite DB."""
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=False)

    app = FastAPI()
    app.include_router(auth_router, prefix="/api")

    def override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    rate_limiter.reset()

    with TestClient(app) as client:
        yield client, TestingSession

    rate_limiter.reset()
    engine.dispose()


def _register_payload(email: str = "rohan@example.com", password: str = "ValidPass123!") -> dict:
    return {
        "full_name": "Rohan Verma",
        "email": email,
        "password": password,
        "date_of_birth": "1992-03-14",
        "phone": "+919000000001",
        "accepted_prototype_notice": True,
    }


def test_register_creates_user_and_settings_and_validates_inputs(
    auth_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, SessionMaker = auth_client

    res = client.post("/api/auth/register", json=_register_payload(email="Rohan@Example.com"))
    assert res.status_code == 201
    data = res.json()
    assert data["user"]["email"] == "rohan@example.com"
    assert "password_hash" not in data["user"]

    with SessionMaker() as db:
        settings_row = db.scalar(
            select(UserSettings).where(UserSettings.user_id == data["user"]["id"])
        )
        assert settings_row is not None
        assert settings_row.timezone == "Asia/Kolkata"

    # Duplicate email -> 409
    dup = client.post("/api/auth/register", json=_register_payload(email="rohan@example.com"))
    assert dup.status_code == 409

    # Common password -> 422
    common = client.post(
        "/api/auth/register",
        json=_register_payload(email="a@example.com", password="password1234"),
    )
    assert common.status_code == 422

    # Age < 13 -> 422
    too_young = _register_payload(email="b@example.com")
    too_young["date_of_birth"] = (date.today() - timedelta(days=365 * 10)).isoformat()
    assert client.post("/api/auth/register", json=too_young).status_code == 422

    # Prototype notice not accepted -> 422
    no_notice = _register_payload(email="c@example.com")
    no_notice["accepted_prototype_notice"] = False
    assert client.post("/api/auth/register", json=no_notice).status_code == 422


def test_login_me_and_logout_with_hashed_refresh_and_audit(
    auth_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, SessionMaker = auth_client
    client.post("/api/auth/register", json=_register_payload())

    # Unknown email -> generic 401
    bad = client.post(
        "/api/auth/login",
        json={"email": "unknown@example.com", "password": "ValidPass123!"},
    )
    assert bad.status_code == 401
    assert bad.json()["detail"] == "Invalid email or password"

    # Valid login
    login_res = client.post(
        "/api/auth/login",
        json={"email": "rohan@example.com", "password": "ValidPass123!"},
    )
    assert login_res.status_code == 200
    body = login_res.json()
    assert body["access_token"]
    assert body["expires_in"] == 900
    raw_refresh = login_res.cookies.get("refresh_token")
    assert raw_refresh is not None

    with SessionMaker() as db:
        token_row = db.scalar(select(RefreshToken))
        assert token_row is not None
        assert token_row.token_hash == hash_token(raw_refresh)
        assert token_row.token_hash != raw_refresh

    me_res = client.get(
        "/api/me",
        headers={"Authorization": f"Bearer {body['access_token']}"},
    )
    assert me_res.status_code == 200
    assert me_res.json()["onboarding"] == {
        "document": False,
        "profile": False,
        "contact": False,
        "qr": False,
        "reminders": False,
    }

    logout_res = client.post("/api/auth/logout")
    assert logout_res.status_code == 204

    with SessionMaker() as db:
        events = list(db.scalars(select(AuditLog.event_type)))
        assert "login_success" in events
        assert "logout" in events


def test_refresh_rotation_and_reuse_revokes_entire_family(
    auth_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, SessionMaker = auth_client
    client.post("/api/auth/register", json=_register_payload())

    login_res = client.post(
        "/api/auth/login",
        json={"email": "rohan@example.com", "password": "ValidPass123!"},
    )
    token_1 = login_res.cookies.get("refresh_token")
    assert token_1 is not None

    # Rotate token_1 -> token_2
    r1 = client.post("/api/auth/refresh")
    assert r1.status_code == 200
    token_2 = r1.cookies.get("refresh_token")
    assert token_2 is not None
    assert token_2 != token_1

    # Reuse old token_1 -> 401 and revokes token_2 as well
    client.cookies.set("refresh_token", token_1, path="/api/auth")
    reuse = client.post("/api/auth/refresh")
    assert reuse.status_code == 401

    with SessionMaker() as db:
        active_tokens = list(
            db.scalars(select(RefreshToken).where(RefreshToken.revoked.is_(False)))
        )
        assert active_tokens == []

    # Even valid token_2 is now revoked
    client.cookies.set("refresh_token", token_2, path="/api/auth")
    assert client.post("/api/auth/refresh").status_code == 401


def test_expired_refresh_token_is_rejected(
    auth_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, SessionMaker = auth_client
    client.post("/api/auth/register", json=_register_payload())
    login_res = client.post(
        "/api/auth/login",
        json={"email": "rohan@example.com", "password": "ValidPass123!"},
    )
    raw_refresh = login_res.cookies.get("refresh_token")
    assert raw_refresh is not None

    with SessionMaker() as db:
        token_row = db.scalar(select(RefreshToken))
        assert token_row is not None
        token_row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        db.commit()

    assert client.post("/api/auth/refresh").status_code == 401


def test_rate_limiter_login_and_register_and_stale_cleanup(
    auth_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, _ = auth_client

    # Login limit: 5/min/IP
    for _ in range(5):
        res = client.post(
            "/api/auth/login",
            json={"email": "nobody@example.com", "password": "WrongPassword1!"},
        )
        assert res.status_code == 401
    assert (
        client.post(
            "/api/auth/login",
            json={"email": "nobody@example.com", "password": "WrongPassword1!"},
        ).status_code
        == 429
    )

    # Register limit: 10/min/IP
    for idx in range(10):
        res = client.post(
            "/api/auth/register",
            json=_register_payload(email=f"user{idx}@example.com"),
        )
        assert res.status_code == 201
    assert (
        client.post(
            "/api/auth/register",
            json=_register_payload(email="user10@example.com"),
        ).status_code
        == 429
    )

    # Stale key cleanup unit check
    limiter = SlidingWindowRateLimiter(cleanup_interval_seconds=0.01)
    limiter.check("stale-ip", limit=5, window_seconds=0)
    time.sleep(0.02)
    limiter.check("fresh-ip", limit=5, window_seconds=60)
    assert "stale-ip" not in limiter._hits
    assert "fresh-ip" in limiter._hits


def test_concurrent_refresh_requests_never_issue_two_active_descendants(tmp_path: Path) -> None:
    db_file = tmp_path / "concurrent_refresh.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False, "timeout": 15},
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=False)

    app = FastAPI()
    app.include_router(auth_router, prefix="/api")

    def override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    rate_limiter.reset()

    with TestClient(app) as setup_client:
        assert setup_client.post("/api/auth/register", json=_register_payload()).status_code == 201
        login_res = setup_client.post(
            "/api/auth/login",
            json={"email": "rohan@example.com", "password": "ValidPass123!"},
        )
        assert login_res.status_code == 200
        raw_refresh = login_res.cookies.get("refresh_token")
        assert raw_refresh is not None

    barrier = threading.Barrier(2)

    def do_refresh() -> int:
        with TestClient(app) as worker_client:
            worker_client.cookies.set("refresh_token", raw_refresh, path="/api/auth")
            barrier.wait(timeout=5)
            return worker_client.post("/api/auth/refresh").status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = sorted([f.result() for f in [pool.submit(do_refresh), pool.submit(do_refresh)]])

    assert statuses == [200, 401]

    with TestingSession() as db:
        active_tokens = list(
            db.scalars(select(RefreshToken).where(RefreshToken.revoked.is_(False)))
        )
        assert len(active_tokens) <= 1

    rate_limiter.reset()
    engine.dispose()
