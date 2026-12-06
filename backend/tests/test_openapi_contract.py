"""Contract tests verifying all API endpoints, OpenAPI parity, auth security, status codes, and media types."""

import io
import json
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy.orm import Session, sessionmaker

from app.main import app
from app.schemas.documents import DocumentDetailResponse
from app.schemas.home import HomeSummaryResponse
from app.schemas.reminders import RemindersTodayResponse
from app.security import rate_limiter

OWNER_PROTECTED_OPERATIONS: set[tuple[str, str]] = {
    ("get", "/api/me"),
    # Settings & Push (6)
    ("get", "/api/settings"),
    ("put", "/api/settings"),
    ("get", "/api/push/vapid-public-key"),
    ("post", "/api/push/subscribe"),
    ("delete", "/api/push/subscribe"),
    ("post", "/api/push/test"),
    # Documents (10)
    ("post", "/api/documents/precheck"),
    ("post", "/api/documents"),
    ("get", "/api/documents"),
    ("get", "/api/documents/{document_id}"),
    ("get", "/api/documents/{document_id}/file"),
    ("put", "/api/documents/{document_id}/confirm"),
    ("post", "/api/documents/{document_id}/retry"),
    ("post", "/api/documents/{document_id}/manual"),
    ("delete", "/api/documents/{document_id}/original"),
    ("delete", "/api/documents/{document_id}"),
    # Records & Labs (7)
    ("get", "/api/records"),
    ("get", "/api/records/{record_id}"),
    ("put", "/api/records/{record_id}"),
    ("delete", "/api/records/{record_id}"),
    ("get", "/api/labs/tests"),
    ("get", "/api/labs/reports"),
    ("get", "/api/labs/{test_key}"),
    # Home & Insights (2)
    ("get", "/api/home/summary"),
    ("get", "/api/insights"),
    # Reminders (7)
    ("get", "/api/reminders/plans"),
    ("post", "/api/reminders/plans"),
    ("put", "/api/reminders/plans/{plan_id}"),
    ("delete", "/api/reminders/plans/{plan_id}"),
    ("get", "/api/reminders/today"),
    ("post", "/api/reminders/doses/{dose_id}/action"),
    ("get", "/api/reminders/adherence"),
    # Emergency & Guidance (15)
    ("get", "/api/guidance/conditions"),
    ("get", "/api/emergency/profile"),
    ("put", "/api/emergency/profile"),
    ("get", "/api/emergency/preview"),
    ("get", "/api/emergency/contacts"),
    ("post", "/api/emergency/contacts"),
    ("put", "/api/emergency/contacts/{contact_id}"),
    ("delete", "/api/emergency/contacts/{contact_id}"),
    ("get", "/api/emergency/qr"),
    ("post", "/api/emergency/qr"),
    ("post", "/api/emergency/qr/rotate"),
    ("post", "/api/emergency/test-alert"),
    ("get", "/api/emergency/suggestions"),
    ("post", "/api/emergency/suggestions/{suggestion_id}/approve"),
    ("post", "/api/emergency/suggestions/{suggestion_id}/dismiss"),
    # Sharing (owner) (3)
    ("post", "/api/shares"),
    ("get", "/api/shares"),
    ("delete", "/api/shares/{share_id}"),
    # Audit (2)
    ("get", "/api/audit"),
    ("get", "/api/audit/export.csv"),
}

UNAUTHENTICATED_API_OPERATIONS: set[tuple[str, str]] = {
    ("post", "/api/auth/register"),
    ("post", "/api/auth/verify-contact/send"),
    ("post", "/api/auth/verify-contact/confirm"),
    ("post", "/api/auth/login"),
    ("post", "/api/auth/refresh"),
    ("post", "/api/auth/logout"),
    ("get", "/api/health"),
    ("get", "/api/public/emergency/{token}"),
    ("post", "/api/public/emergency/{token}/scan"),
    ("post", "/api/public/emergency/{token}/retry-alert"),
    ("get", "/api/public/share/{token}"),
}


def _get_auth_headers(client: TestClient) -> dict[str, str]:
    rate_limiter.reset()
    reg = client.post(
        "/api/auth/register",
        json={
            "full_name": "Contract User",
            "email": "contract@example.com",
            "password": "ValidPassword123!",
            "date_of_birth": "1993-05-01",
            "accepted_prototype_notice": True,
        },
    )
    assert reg.status_code == 201
    rate_limiter.reset()
    login = client.post(
        "/api/auth/login",
        json={"email": "contract@example.com", "password": "ValidPassword123!"},
    )
    assert login.status_code == 200
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


def test_openapi_contains_all_endpoints_and_matches_exported_file() -> None:
    assert len(OWNER_PROTECTED_OPERATIONS) == 53
    assert len(UNAUTHENTICATED_API_OPERATIONS) == 11
    assert len(OWNER_PROTECTED_OPERATIONS | UNAUTHENTICATED_API_OPERATIONS) == 64

    schema = app.openapi()
    exported_path = Path(__file__).resolve().parents[2] / "docs" / "openapi.json"
    assert exported_path.exists()
    assert json.loads(exported_path.read_text(encoding="utf-8")) == schema

    paths = schema["paths"]
    for method, path in OWNER_PROTECTED_OPERATIONS:
        assert path in paths, f"Missing path {path}"
        assert method in paths[path], f"Missing {method.upper()} {path}"
        op = paths[path][method]
        assert "security" in op and {"HTTPBearer": []} in op["security"], (
            f"Expected HTTPBearer security on {method.upper()} {path}"
        )

    for method, path in UNAUTHENTICATED_API_OPERATIONS:
        assert path in paths, f"Missing path {path}"
        assert method in paths[path], f"Missing {method.upper()} {path}"
        op = paths[path][method]
        assert not op.get("security"), f"Unexpected security on public {method.upper()} {path}"


def test_openapi_multipart_and_binary_media_types() -> None:
    paths = app.openapi()["paths"]

    # Multipart uploads
    for upload_path in ("/api/documents/precheck", "/api/documents"):
        req_content = paths[upload_path]["post"]["requestBody"]["content"]
        assert "multipart/form-data" in req_content

    # DELETE /api/push/subscribe has explicit JSON requestBody
    push_unsub = paths["/api/push/subscribe"]["delete"]
    assert "application/json" in push_unsub["requestBody"]["content"]
    assert "204" in push_unsub["responses"]

    # 202 status codes
    assert "202" in paths["/api/documents"]["post"]["responses"]
    assert "202" in paths["/api/documents/{document_id}/retry"]["post"]["responses"]

    # PNG and CSV media types
    assert "image/png" in paths["/api/documents/{document_id}/file"]["get"]["responses"]["200"]["content"]
    assert "text/csv" in paths["/api/audit/export.csv"]["get"]["responses"]["200"]["content"]


def test_owner_stubs_require_auth_and_public_stubs_are_accessible(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, _ = api_client

    # Unauthenticated calls to owner routes return 401
    for method, path in (
        ("get", "/api/settings"),
        ("get", "/api/documents"),
        ("get", "/api/records"),
        ("get", "/api/labs/tests"),
        ("get", "/api/home/summary"),
        ("get", "/api/reminders/plans"),
        ("get", "/api/emergency/profile"),
        ("get", "/api/shares"),
        ("get", "/api/audit"),
    ):
        assert client.request(method, path).status_code == 401

    # Public routes work without auth (no 401); real QR lookup returns 404 for unknown token
    pub_em = client.get("/api/public/emergency/stub-token")
    assert pub_em.status_code == 404

    assert client.post("/api/public/emergency/stub-token/scan").status_code == 404
    assert client.post("/api/public/emergency/stub-token/retry-alert").status_code == 404

    pub_share = client.get("/api/public/share/stub-token")
    assert pub_share.status_code == 404


def test_stub_status_codes_media_types_and_labs_routing(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, _ = api_client
    headers = _get_auth_headers(client)

    # Valid PNG generated via Pillow for real magic-byte & image validation
    png_buf = io.BytesIO()
    Image.new("RGB", (16, 16), color="white").save(png_buf, format="PNG")
    valid_png = png_buf.getvalue()

    # 202 Accepted on upload and retry
    upload_res = client.post(
        "/api/documents",
        headers=headers,
        files={"file": ("rx.png", valid_png, "image/png")},
        data={"doc_type": "prescription", "handwritten": "false", "handwriting_consent": "false"},
    )
    assert upload_res.status_code == 202
    doc_id = upload_res.json()["id"]

    retry_res = client.post(f"/api/documents/{doc_id}/retry", headers=headers)
    assert retry_res.status_code == 202

    # 204 No Content with empty bodies on DELETE endpoints
    subscribe_res = client.post(
        "/api/push/subscribe",
        headers=headers,
        json={
            "endpoint": "https://push.example/123",
            "keys": {"p256dh": "test-key", "auth": "test-auth"},
            "user_agent": "pytest",
        },
    )
    assert subscribe_res.status_code == 200
    unsub_res = client.request(
        "DELETE",
        "/api/push/subscribe",
        headers=headers,
        json={"endpoint": "https://push.example/123"},
    )
    assert unsub_res.status_code == 204
    assert unsub_res.content == b""

    contact_res = client.post(
        "/api/emergency/contacts",
        headers=headers,
        json={"name": "Temp", "relation": "Mother", "email": "t@example.com", "position": 1},
    )
    assert contact_res.status_code == 201
    contact_id = contact_res.json()["id"]

    for del_path in (
        f"/api/documents/{doc_id}/original",
        f"/api/documents/{doc_id}",
        f"/api/emergency/contacts/{contact_id}",
    ):
        res = client.delete(del_path, headers=headers)
        assert res.status_code == 204, f"Expected 204 on DELETE {del_path}"

    for missing_path in (
        "/api/records/rec-1",
        "/api/reminders/plans/plan-1",
        "/api/shares/share-1",
    ):
        res = client.delete(missing_path, headers=headers)
        assert res.status_code == 404, f"Expected 404 on missing resource {missing_path}"

    # PNG and CSV media types (re-upload for /file check since doc_id was deleted)
    upload_2 = client.post(
        "/api/documents",
        headers=headers,
        files={"file": ("rx2.png", valid_png, "image/png")},
        data={"doc_type": "prescription", "handwritten": "false", "handwriting_consent": "false"},
    )
    assert upload_2.status_code == 202
    doc_id_2 = upload_2.json()["id"]

    png_res = client.get(f"/api/documents/{doc_id_2}/file", headers=headers)
    assert png_res.status_code == 200
    assert png_res.headers["content-type"].startswith("image/png")

    csv_res = client.get("/api/audit/export.csv", headers=headers)
    assert csv_res.status_code == 200
    assert csv_res.headers["content-type"].startswith("text/csv")

    # Static /labs/tests and /labs/reports do not shadow /labs/{test_key}
    tests_res = client.get("/api/labs/tests", headers=headers)
    assert tests_res.status_code == 200
    assert isinstance(tests_res.json(), list)

    reports_res = client.get("/api/labs/reports", headers=headers)
    assert reports_res.status_code == 200
    assert isinstance(reports_res.json(), list)

    # Response model validation on key payloads
    DocumentDetailResponse.model_validate(client.get(f"/api/documents/{doc_id_2}", headers=headers).json())
    HomeSummaryResponse.model_validate(client.get("/api/home/summary", headers=headers).json())
    RemindersTodayResponse.model_validate(client.get("/api/reminders/today", headers=headers).json())
