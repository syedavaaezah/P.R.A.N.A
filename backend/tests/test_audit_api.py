"""Focused tests for GET /api/audit and GET /api/audit/export.csv."""

import csv
import io
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.models import AuditLog
from app.security import rate_limiter


def _register_and_login(
    client: TestClient,
    *,
    email: str,
    full_name: str,
    password: str = "ValidPass123!",
) -> tuple[str, dict[str, str]]:
    rate_limiter.reset()
    reg = client.post(
        "/api/auth/register",
        json={
            "full_name": full_name,
            "email": email,
            "password": password,
            "date_of_birth": "1992-03-14",
            "accepted_prototype_notice": True,
        },
    )
    assert reg.status_code == 201
    user_id = reg.json()["user"]["id"]

    rate_limiter.reset()
    login = client.post(
        "/api/auth/login",
        json={"email": email, "password": password},
    )
    assert login.status_code == 200
    return user_id, {"Authorization": f"Bearer {login.json()['access_token']}"}


def test_audit_list_requires_auth_and_isolates_by_user(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, _ = api_client
    assert client.get("/api/audit").status_code == 401
    assert client.get("/api/audit/export.csv").status_code == 401

    user_a_id, headers_a = _register_and_login(
        client, email="audit.a@example.com", full_name="Audit A"
    )
    user_b_id, headers_b = _register_and_login(
        client, email="audit.b@example.com", full_name="Audit B"
    )

    # Trigger an extra QR generation event only for User B
    assert client.post("/api/emergency/qr", headers=headers_b).status_code == 200

    res_a = client.get("/api/audit", headers=headers_a)
    assert res_a.status_code == 200
    body_a = res_a.json()
    assert body_a["total"] == 1
    assert [item["event_type"] for item in body_a["items"]] == ["login_success"]

    res_b = client.get("/api/audit", headers=headers_b)
    assert res_b.status_code == 200
    body_b = res_b.json()
    assert body_b["total"] == 2
    assert {item["event_type"] for item in body_b["items"]} == {
        "login_success",
        "qr_generated",
    }
    assert user_a_id != user_b_id

    csv_a = client.get("/api/audit/export.csv", headers=headers_a)
    assert csv_a.status_code == 200
    rows_a = list(csv.reader(io.StringIO(csv_a.text)))
    assert len(rows_a) == 2
    events_a = [row[2] for row in rows_a[1:]]
    assert events_a == ["login_success"]
    assert "qr_generated" not in events_a


def test_audit_list_filters_ordering_pagination_and_actor_labels(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, SessionMaker = api_client
    user_id, headers = _register_and_login(
        client, email="audit.filter@example.com", full_name="Audit Filter"
    )

    base_time = datetime(2026, 11, 10, 10, 0, 0, tzinfo=UTC)
    with SessionMaker() as db:
        db.add_all(
            [
                AuditLog(
                    id="a1",
                    user_id=user_id,
                    event_type="emergency_viewed",
                    actor_type="public_qr",
                    ip_prefix="203.0",
                    user_agent_short="Phone",
                    details={"scan": 1},
                    result="success",
                    created_at=base_time,
                ),
                AuditLog(
                    id="a2",
                    user_id=user_id,
                    event_type="share_viewed",
                    actor_type="doctor_link",
                    ip_prefix="198.51",
                    user_agent_short="Desktop",
                    details={"share": "s1"},
                    result="success",
                    created_at=base_time + timedelta(hours=2),
                ),
                AuditLog(
                    id="a3",
                    user_id=user_id,
                    event_type="reminder_plan_changed",
                    actor_type="system",
                    ip_prefix="127.0",
                    user_agent_short="Scheduler",
                    details={},
                    result="success",
                    created_at=base_time + timedelta(days=2),
                ),
            ]
        )
        db.commit()

    # Full list is newest-first (login_success from now is newest, then a3, a2, a1)
    all_res = client.get("/api/audit?page=1&page_size=2", headers=headers)
    assert all_res.status_code == 200
    all_json = all_res.json()
    assert all_json["total"] == 4
    assert all_json["page"] == 1
    assert all_json["page_size"] == 2
    assert len(all_json["items"]) == 2
    assert all_json["items"][0]["event_type"] == "login_success"
    assert all_json["items"][0]["actor_label"] == "Owner"
    assert all_json["items"][1]["id"] == "a3"
    assert all_json["items"][1]["actor_label"] == "System"

    page2 = client.get("/api/audit?page=2&page_size=2", headers=headers).json()
    assert [item["id"] for item in page2["items"]] == ["a2", "a1"]
    assert page2["items"][0]["actor_label"] == "Doctor share link"
    assert page2["items"][1]["actor_label"] == "Emergency QR scan"

    # event_type filter
    ev_res = client.get("/api/audit?event_type=share_viewed", headers=headers).json()
    assert ev_res["total"] == 1
    assert ev_res["items"][0]["id"] == "a2"

    # Date range filter (inclusive YYYY-MM-DD)
    date_res = client.get(
        "/api/audit?from=2026-11-10&to=2026-11-10",
        headers=headers,
    ).json()
    assert date_res["total"] == 2
    assert [item["id"] for item in date_res["items"]] == ["a2", "a1"]

    # Invalid or reversed date ranges -> 422
    assert client.get("/api/audit?from=not-a-date", headers=headers).status_code == 422
    assert (
        client.get("/api/audit?from=2026-11-12&to=2026-11-10", headers=headers).status_code
        == 422
    )


def test_audit_csv_export_escaping_filters_and_empty(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, SessionMaker = api_client
    user_id, headers = _register_and_login(
        client, email="audit.csv@example.com", full_name="Audit CSV"
    )
    _, other_headers = _register_and_login(
        client, email="audit.other@example.com", full_name="Audit Other"
    )

    with SessionMaker() as db:
        db.add_all(
            [
                AuditLog(
                    id="=1+1",
                    user_id=user_id,
                    event_type="share_created",
                    actor_type="owner",
                    ip_prefix="-127.0",
                    user_agent_short="Test",
                    details={"label": "@cmd"},
                    result="success",
                    created_at=datetime(2026, 11, 15, 12, 0, 0, tzinfo=UTC),
                ),
                AuditLog(
                    id="+SUM(A1:A2)",
                    user_id=user_id,
                    event_type="profile_updated",
                    actor_type="owner",
                    ip_prefix="@evil",
                    user_agent_short="Test",
                    details={},
                    result="success",
                    created_at=datetime(2026, 11, 16, 12, 0, 0, tzinfo=UTC),
                ),
            ]
        )
        db.commit()

    csv_res = client.get("/api/audit/export.csv", headers=headers)
    assert csv_res.status_code == 200
    assert csv_res.headers["content-type"].startswith("text/csv")
    assert csv_res.headers["content-disposition"] == 'attachment; filename="audit.csv"'

    rows = list(csv.reader(io.StringIO(csv_res.text)))
    assert rows[0] == [
        "id",
        "created_at",
        "event_type",
        "actor_type",
        "actor_label",
        "ip_prefix",
        "result",
        "details",
    ]
    # 1 login_success + 2 inserted rows = 3 data rows (other user's row excluded)
    assert len(rows) == 4
    by_id = {r[0]: r for r in rows[1:]}
    assert "'=1+1" in by_id
    assert by_id["'=1+1"][5] == "'-127.0"
    assert "'+SUM(A1:A2)" in by_id
    assert by_id["'+SUM(A1:A2)"][5] == "'@evil"

    # Filtered CSV export
    filtered_csv = client.get(
        "/api/audit/export.csv?event_type=share_created",
        headers=headers,
    )
    assert filtered_csv.status_code == 200
    filtered_rows = list(csv.reader(io.StringIO(filtered_csv.text)))
    assert len(filtered_rows) == 2
    assert filtered_rows[1][0] == "'=1+1"

    # Empty CSV export (header only) when filter matches nothing
    empty_csv = client.get(
        "/api/audit/export.csv?event_type=handwriting_sent",
        headers=other_headers,
    )
    assert empty_csv.status_code == 200
    empty_rows = list(csv.reader(io.StringIO(empty_csv.text)))
    assert len(empty_rows) == 1
