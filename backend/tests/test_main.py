"""Focused tests for FastAPI entrypoint, CORS, security headers, 1 MB JSON limit, and log redaction."""

import logging
import re
from types import SimpleNamespace

import pytest
from app.deps import get_db
from app.main import MAX_JSON_BODY_BYTES, app, configure_logging
from app.models import Base
from app.security import RedactingFilter, rate_limiter
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool


@pytest.fixture()
def main_client() -> TestClient:
    """TestClient backed by the real FastAPI app and an isolated in-memory SQLite DB."""
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=False)

    def override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    rate_limiter.reset()

    with TestClient(app) as client:
        yield client

    app.dependency_overrides.clear()
    rate_limiter.reset()
    engine.dispose()


def test_health_and_openapi(main_client: TestClient) -> None:
    for path in ("/health", "/api/health"):
        res = main_client.get(path)
        assert res.status_code == 200
        assert res.json() == {"status": "ok"}

    openapi = main_client.get("/openapi.json")
    assert openapi.status_code == 200
    paths = openapi.json()["paths"]
    assert "/api/auth/register" in paths
    assert "/api/auth/login" in paths
    assert "/api/auth/refresh" in paths
    assert "/api/auth/logout" in paths
    assert "/api/me" in paths
    assert "/health" in paths


def test_auth_router_works_through_main_app(main_client: TestClient) -> None:
    reg = main_client.post(
        "/api/auth/register",
        json={
            "full_name": "Neha Kulkarni",
            "email": "neha@example.com",
            "password": "ValidPassword123!",
            "date_of_birth": "1998-05-10",
            "accepted_prototype_notice": True,
        },
    )
    assert reg.status_code == 201

    login = main_client.post(
        "/api/auth/login",
        json={"email": "neha@example.com", "password": "ValidPassword123!"},
    )
    assert login.status_code == 200
    assert "access_token" in login.json()


def test_registration_login_refresh_and_empty_dashboard_session(
    main_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    delivered_messages: list[tuple[str, str, str]] = []

    def capture_email(_self, recipient: str, subject: str, body: str) -> SimpleNamespace:
        delivered_messages.append((recipient, subject, body))
        return SimpleNamespace(ok=True)

    monkeypatch.setattr(
        "app.notifiers.email_smtp.EmailSmtpNotifier.send",
        capture_email,
    )
    send_code = main_client.post(
        "/api/auth/verify-contact/send",
        json={"channel": "email", "target": "new-patient@example.com"},
    )
    assert send_code.status_code == 200
    assert len(delivered_messages) == 1
    recipient, subject, email_body = delivered_messages[0]
    assert recipient == "new-patient@example.com"
    assert subject == "PRANA registration verification"
    code_match = re.search(r"verification code is (\d{6})", email_body)
    assert code_match is not None

    verification = main_client.post(
        "/api/auth/verify-contact/confirm",
        json={
            "channel": "email",
            "target": "new-patient@example.com",
            "code": code_match.group(1),
        },
    )
    assert verification.status_code == 200
    verification_token = verification.json()["verification_token"]

    reg = main_client.post(
        "/api/auth/register",
        json={
            "full_name": "New Patient",
            "email": "new-patient@example.com",
            "password": "ValidPassword123!",
            "date_of_birth": "1992-03-14",
            "accepted_prototype_notice": True,
            "verification_token": verification_token,
        },
    )
    assert reg.status_code == 201

    login = main_client.post(
        "/api/auth/login",
        json={"email": "new-patient@example.com", "password": "ValidPassword123!"},
    )
    assert login.status_code == 200
    login_data = login.json()
    assert login_data["access_token"]
    assert "onboarding" not in login_data["user"]
    cookie = login.headers["set-cookie"]
    assert "refresh_token=" in cookie
    assert "httponly" in cookie.lower()
    assert "path=/api/auth" in cookie.lower()

    headers = {"Authorization": f"Bearer {login_data['access_token']}"}
    profile = main_client.get("/api/me", headers=headers)
    assert profile.status_code == 200
    assert profile.json()["onboarding"] == {
        "document": False,
        "profile": False,
        "contact": False,
        "qr": False,
        "reminders": False,
    }

    summary = main_client.get("/api/home/summary", headers=headers)
    assert summary.status_code == 200
    assert summary.json()["counts"] == {
        "documents": 0,
        "confirmed_records": 0,
        "needs_review": 0,
    }
    assert main_client.get("/api/reminders/today", headers=headers).json() == {
        "doses": [],
        "as_needed": [],
    }
    assert main_client.get("/api/reminders/adherence?days=7", headers=headers).json() == {
        "taken": 0,
        "due": 0,
        "days": 7,
    }
    assert main_client.get("/api/insights", headers=headers).json() == []
    assert main_client.get("/api/emergency/suggestions", headers=headers).json() == []

    refresh = main_client.post("/api/auth/refresh")
    assert refresh.status_code == 200
    refreshed_token = refresh.json()["access_token"]
    assert refreshed_token
    assert main_client.get(
        "/api/me",
        headers={"Authorization": f"Bearer {refreshed_token}"},
    ).status_code == 200

    logout = main_client.post("/api/auth/logout")
    assert logout.status_code == 204
    assert main_client.post("/api/auth/refresh").status_code == 401


def test_cors_allows_configured_origin_and_blocks_others(main_client: TestClient) -> None:
    allowed = main_client.options(
        "/api/auth/login",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Authorization, Content-Type",
        },
    )
    assert allowed.status_code == 200
    assert allowed.headers.get("access-control-allow-origin") == "http://localhost:5173"
    assert allowed.headers.get("access-control-allow-credentials") == "true"

    disallowed = main_client.get("/health", headers={"Origin": "https://evil.example"})
    assert disallowed.status_code == 200
    assert "access-control-allow-origin" not in disallowed.headers


def test_cors_supports_comma_separated_frontend_origins(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.config import get_settings
    from app.main import create_app

    monkeypatch.setenv(
        "FRONTEND_ORIGIN",
        "https://p-r-a-n-a-iota.vercel.app, https://prana-ten-flame.vercel.app/",
    )
    get_settings.cache_clear()
    try:
        client = TestClient(create_app())
        for origin in (
            "https://p-r-a-n-a-iota.vercel.app",
            "https://prana-ten-flame.vercel.app",
        ):
            res = client.options(
                "/api/auth/login",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "Authorization, Content-Type",
                },
            )
            assert res.status_code == 200
            assert res.headers.get("access-control-allow-origin") == origin
            assert res.headers.get("access-control-allow-credentials") == "true"
            csp = res.headers.get("content-security-policy", "")
            assert "https://p-r-a-n-a-iota.vercel.app" in csp
            assert "https://prana-ten-flame.vercel.app" in csp
    finally:
        get_settings.cache_clear()


def test_security_headers_present_and_no_map_domains(main_client: TestClient) -> None:
    res = main_client.get("/health")
    assert res.headers.get("x-content-type-options") == "nosniff"
    assert res.headers.get("x-frame-options") == "DENY"
    assert res.headers.get("referrer-policy") == "no-referrer"
    csp = res.headers.get("content-security-policy", "")
    assert "default-src 'self'" in csp
    assert "cdn.jsdelivr.net" not in csp
    assert "openstreetmap" not in csp.lower()

    docs_res = main_client.get("/docs")
    assert docs_res.status_code == 200
    docs_csp = docs_res.headers.get("content-security-policy", "")
    assert "https://cdn.jsdelivr.net" in docs_csp
    assert "openstreetmap" not in docs_csp.lower()


def test_json_body_limit_rejects_over_1mb_and_allows_multipart(main_client: TestClient) -> None:
    oversized_json = b'{"data":"' + (b"a" * MAX_JSON_BODY_BYTES) + b'"}'
    res = main_client.post(
        "/api/auth/login",
        content=oversized_json,
        headers={"Content-Type": "application/json"},
    )
    assert res.status_code == 413

    # Chunked / no Content-Length oversized JSON must also return 413
    def oversized_chunks():
        yield b'{"data":"'
        yield b"a" * MAX_JSON_BODY_BYTES
        yield b'"}'

    chunked_oversized = main_client.post(
        "/api/auth/login",
        content=oversized_chunks(),
        headers={"Content-Type": "application/json"},
    )
    assert chunked_oversized.status_code == 413

    # Valid JSON (with and without Content-Length) must be received and parsed completely downstream
    def valid_register_chunks():
        yield (
            b'{"full_name":"Rohan Verma","email":"chunked@example.com",'
            b'"password":"ValidPassword123!","date_of_birth":"1992-03-14",'
            b'"accepted_prototype_notice":true}'
        )

    chunked_valid = main_client.post(
        "/api/auth/register",
        content=valid_register_chunks(),
        headers={"Content-Type": "application/json"},
    )
    assert chunked_valid.status_code == 201
    assert chunked_valid.json()["user"]["email"] == "chunked@example.com"

    # Multipart > 1 MB must NOT be rejected with 413 by the JSON body-limit middleware
    big_file = b"x" * (MAX_JSON_BODY_BYTES + 1024)
    multipart_res = main_client.post(
        "/health",
        files={"file": ("test.bin", big_file, "application/octet-stream")},
    )
    assert multipart_res.status_code != 413


def test_logging_redaction_covers_cookies_auth_and_push_endpoints(caplog: pytest.LogCaptureFixture) -> None:
    test_logger = logging.getLogger("app.test_redaction")
    with caplog.at_level(logging.INFO, logger="app.test_redaction"):
        # Attach RedactingFilter to active handlers (including pytest's caplog handler)
        configure_logging()
        configure_logging()
        root_filters = [f for f in logging.getLogger("").filters if isinstance(f, RedactingFilter)]
        assert len(root_filters) == 1
        handler_filters = [f for f in caplog.handler.filters if isinstance(f, RedactingFilter)]
        assert len(handler_filters) == 1

        test_logger.info(
            "Auth failure Authorization: Bearer sec.ret.tok Cookie: refresh_token=abc123 "
            "push=https://fcm.googleapis.com/fcm/send/device123 p256dh=keyA auth=keyB password=mysecret"
        )

    assert len(caplog.records) == 1
    msg = caplog.records[0].message
    assert "sec.ret.tok" not in msg
    assert "abc123" not in msg
    assert "fcm.googleapis.com" not in msg
    assert "keyA" not in msg
    assert "keyB" not in msg
    assert "mysecret" not in msg
