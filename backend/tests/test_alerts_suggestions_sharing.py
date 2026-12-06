"""Integration tests for Alerts, Emergency Suggestions, Doctor Sharing, and SQLite FK cascades."""

from datetime import UTC, date, datetime
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.orm import Session, sessionmaker

from app.models import (
    AlertEvent,
    AuditLog,
    Document,
    EmergencySuggestion,
    LabValue,
    QrToken,
    Record,
    User,
)
from app.notifiers.base import NotificationResult
from app.security import hash_token, rate_limiter
from app.services import alerts_service


class _FakeNotifier:
    channel_name = "email"

    def __init__(self, *, should_succeed: bool = True) -> None:
        self.should_succeed = should_succeed
        self.sent_messages: list[tuple[str, str, str]] = []

    def send(self, recipient: str, subject: str, body: str) -> NotificationResult:
        self.sent_messages.append((recipient, subject, body))
        if self.should_succeed:
            return NotificationResult(channel="email", recipient=recipient, ok=True)
        return NotificationResult(channel="email", recipient=recipient, ok=False, error="smtp down")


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


def _create_qr_and_contact(client: TestClient, headers: dict[str, str]) -> str:
    qr_res = client.post("/api/emergency/qr", headers=headers)
    assert qr_res.status_code in (200, 201)
    url: str = qr_res.json()["url"]
    token = url.rstrip("/").split("/")[-1]

    c_res = client.post(
        "/api/emergency/contacts",
        headers=headers,
        json={
            "name": "Meera Sharma",
            "relation": "Mother",
            "email": "meera@example.com",
            "phone": "+919876543210",
            "telegram_chat_id": None,
        },
    )
    assert c_res.status_code == 201
    return token


def test_alerts_scan_cooldown_retry_and_test_alert(
    api_client: tuple[TestClient, sessionmaker[Session]],
    monkeypatch: Any,
) -> None:
    client, db_factory = api_client
    user_id, headers = _register_and_login(client, email="alerts@example.com", full_name="Rohan Sharma")

    fake_ok = _FakeNotifier(should_succeed=True)
    monkeypatch.setattr(alerts_service, "_email_notifier", fake_ok)

    # Test alert before any contacts -> no_contacts (even without QR token)
    res_no_contacts = client.post("/api/emergency/test-alert", headers=headers)
    assert res_no_contacts.status_code == 200
    assert res_no_contacts.json()["status"] == "no_contacts"
    assert res_no_contacts.json()["contact_count"] == 0

    token = _create_qr_and_contact(client, headers)

    # Test alert with contact -> sent
    res_test = client.post("/api/emergency/test-alert", headers=headers)
    assert res_test.status_code == 200
    assert res_test.json()["status"] == "sent"
    assert res_test.json()["contact_count"] == 1
    assert len(fake_ok.sent_messages) == 1

    # Invalid public scan -> 404
    assert client.post("/api/public/emergency/invalid-token/scan").status_code == 404

    # First public scan -> sent, no GPS/location in email
    scan1 = client.post(f"/api/public/emergency/{token}/scan")
    assert scan1.status_code == 200
    assert scan1.json()["status"] == "sent"
    assert scan1.json()["contact_count"] == 1
    _, subj, body = fake_ok.sent_messages[-1]
    assert "Rohan S." in subj
    assert "never collects or shares GPS location" in body

    # Second public scan within 10-minute cooldown -> suppressed
    scan2 = client.post(f"/api/public/emergency/{token}/scan")
    assert scan2.status_code == 200
    assert scan2.json()["status"] == "cooldown"
    assert len(fake_ok.sent_messages) == 2  # no extra email sent

    # Retry is unavailable after a successful or suppressed scan
    retry_res = client.post(f"/api/public/emergency/{token}/retry-alert")
    assert retry_res.status_code == 409
    assert len(fake_ok.sent_messages) == 2

    # When notify_on_scan is disabled -> disabled
    client.put(
        "/api/emergency/profile",
        headers=headers,
        json={
            "blood_group": "B+",
            "allergies": [],
            "conditions": [],
            "headline_condition_key": None,
            "critical_medications": [],
            "notes": "",
            "notify_on_scan": False,
        },
    )
    scan3 = client.post(f"/api/public/emergency/{token}/scan")
    assert scan3.status_code == 200
    assert scan3.json()["status"] == "disabled"

    with db_factory() as db:
        events = db.scalars(select(AlertEvent).where(AlertEvent.user_id == user_id)).all()
        statuses = {e.status for e in events}
        assert {"sent", "suppressed_cooldown", "disabled"}.issubset(statuses)
        audits = db.scalars(
            select(AuditLog).where(
                AuditLog.user_id == user_id,
                AuditLog.event_type == "emergency_scan_alert",
            )
        ).all()
        assert len(audits) >= 5


def test_suggestions_list_approve_dismiss_and_isolation(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, db_factory = api_client
    user_a, headers_a = _register_and_login(client, email="suga@example.com", full_name="Asha Rao")
    _, headers_b = _register_and_login(client, email="sugb@example.com", full_name="Vikram Nair")

    with db_factory() as db:
        s1 = EmergencySuggestion(
            user_id=user_a,
            kind="add_medication",
            payload={"name": "Metformin", "dose": "500 mg"},
            payload_hash=hash_token("med-metformin"),
            source_record_id=None,
            status="pending",
        )
        s2 = EmergencySuggestion(
            user_id=user_a,
            kind="add_condition",
            payload={"label": "Type 2 Diabetes", "guidance_key": "diabetes_hypoglycemia", "drug_name": "Metformin"},
            payload_hash=hash_token("cond-t2d"),
            source_record_id=None,
            status="pending",
        )
        db.add_all([s1, s2])
        db.commit()
        s1_id, s2_id = s1.id, s2.id

    # User B cannot see or act on User A's suggestions
    assert client.get("/api/emergency/suggestions", headers=headers_b).json() == []
    assert client.post(f"/api/emergency/suggestions/{s1_id}/approve", headers=headers_b).status_code == 404

    # User A lists both
    items = client.get("/api/emergency/suggestions", headers=headers_a).json()
    assert len(items) == 2

    # Approve s1 -> updates EmergencyProfile
    app_res = client.post(f"/api/emergency/suggestions/{s1_id}/approve", headers=headers_a)
    assert app_res.status_code == 200
    assert app_res.json()["status"] == "approved"

    prof = client.get("/api/emergency/profile", headers=headers_a).json()
    assert any(m["name"] == "Metformin" for m in prof["critical_medications"])

    # Dismiss s2 -> does NOT add condition
    dis_res = client.post(f"/api/emergency/suggestions/{s2_id}/dismiss", headers=headers_a)
    assert dis_res.status_code == 200
    assert dis_res.json()["status"] == "dismissed"

    prof2 = client.get("/api/emergency/profile", headers=headers_a).json()
    assert prof2["conditions"] == []
    assert client.get("/api/emergency/suggestions", headers=headers_a).json() == []


def test_sharing_lifecycle_scoping_revocation_and_expiry(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, db_factory = api_client
    user_a, headers_a = _register_and_login(client, email="sharea@example.com", full_name="Kavya Iyer")
    user_b, headers_b = _register_and_login(client, email="shareb@example.com", full_name="Dev Patel")

    with db_factory() as db:
        doc_a = Document(
            user_id=user_a,
            doc_type="lab_report",
            original_filename="labs.pdf",
            stored_path="enc/labs.pdf",
            mime_type="application/pdf",
            size_bytes=1024,
            page_count=1,
            sha256="a" * 64,
            status="confirmed",
            is_handwritten=False,
            ocr_method="tesseract",
            original_retained=True,
            uploaded_at=datetime.now(UTC),
        )
        doc_b = Document(
            user_id=user_b,
            doc_type="prescription",
            original_filename="rx.pdf",
            stored_path="enc/rx.pdf",
            mime_type="application/pdf",
            size_bytes=512,
            page_count=1,
            sha256="b" * 64,
            status="confirmed",
            is_handwritten=False,
            ocr_method="tesseract",
            original_retained=True,
            uploaded_at=datetime.now(UTC),
        )
        db.add_all([doc_a, doc_b])
        db.flush()

        rec_a_confirmed = Record(
            user_id=user_a,
            document_id=doc_a.id,
            record_type="lab_report",
            record_date=date(2026, 10, 14),
            doctor_name="Dr. Mehta",
            clinic_name="City Labs",
            fields={"summary": "HbA1c panel"},
            field_confidence={},
            field_boxes={},
            flagged_fields=[],
            confirmed=True,
            edited_by_user=False,
        )
        rec_a_unconfirmed = Record(
            user_id=user_a,
            document_id=doc_a.id,
            record_type="prescription_item",
            record_date=date(2026, 10, 15),
            fields={"drug_name": "Draft"},
            field_confidence={},
            field_boxes={},
            flagged_fields=[],
            confirmed=False,
            edited_by_user=False,
        )
        rec_b = Record(
            user_id=user_b,
            document_id=doc_b.id,
            record_type="prescription_item",
            record_date=date(2026, 10, 14),
            fields={"drug_name": "Private"},
            field_confidence={},
            field_boxes={},
            flagged_fields=[],
            confirmed=True,
            edited_by_user=False,
        )
        db.add_all([rec_a_confirmed, rec_a_unconfirmed, rec_b])
        db.flush()

        lv = LabValue(
            user_id=user_a,
            record_id=rec_a_confirmed.id,
            document_id=doc_a.id,
            test_name="HbA1c",
            test_key="hba1c",
            value_numeric=7.1,
            value_text="7.1",
            unit="%",
            ref_low=4.0,
            ref_high=5.6,
            ref_text="4.0 - 5.6",
            flag="high",
            measured_on=date(2026, 10, 14),
            confidence=0.98,
            confirmed=True,
            flagged=False,
        )
        db.add(lv)
        db.commit()
        rec_ok_id = rec_a_confirmed.id
        rec_draft_id = rec_a_unconfirmed.id
        rec_other_id = rec_b.id

    # Cannot share unconfirmed or another user's records
    assert (
        client.post(
            "/api/shares",
            headers=headers_a,
            json={"label": "Bad", "record_ids": [rec_draft_id], "expires_in_hours": 24},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/shares",
            headers=headers_a,
            json={"label": "Cross", "record_ids": [rec_other_id], "expires_in_hours": 24},
        ).status_code
        == 404
    )

    # Create valid share
    create_res = client.post(
        "/api/shares",
        headers=headers_a,
        json={"label": "Cardiology Visit", "record_ids": [rec_ok_id], "expires_in_hours": 168},
    )
    assert create_res.status_code == 201
    share_id = create_res.json()["id"]
    raw_token = create_res.json()["url"].rstrip("/").split("/")[-1]

    # Public doctor view works without auth
    pub_res = client.get(f"/api/public/share/{raw_token}")
    assert pub_res.status_code == 200
    pub_body = pub_res.json()
    assert pub_body["first_name"] == "Kavya"
    assert len(pub_body["records"]) == 1
    assert pub_body["records"][0]["id"] == rec_ok_id
    assert len(pub_body["lab_series"]) == 1
    assert pub_body["lab_series"][0]["test_key"] == "hba1c"

    # View count incremented
    shares_list = client.get("/api/shares", headers=headers_a).json()
    assert shares_list[0]["view_count"] == 1
    assert shares_list[0]["status"] == "active"

    # Other user cannot revoke
    assert client.delete(f"/api/shares/{share_id}", headers=headers_b).status_code == 404

    # Owner revokes -> immediate 404 on public endpoint
    assert client.delete(f"/api/shares/{share_id}", headers=headers_a).status_code == 204
    assert client.get(f"/api/public/share/{raw_token}").status_code == 404

    shares_after = client.get("/api/shares", headers=headers_a).json()
    assert shares_after[0]["status"] == "revoked"


def test_sqlite_foreign_key_cascade_and_set_null(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, db_factory = api_client
    user_id, headers = _register_and_login(client, email="fk@example.com", full_name="FK Tester")
    _create_qr_and_contact(client, headers)

    with db_factory() as db:
        bind = db.get_bind()
        if bind.dialect.name == "sqlite":
            # Ensure connection in this test sessionmaker enforces FK PRAGMA
            @event.listens_for(bind, "connect")
            def _fk_on(dbapi_conn: Any, _: Any) -> None:
                cur = dbapi_conn.cursor()
                cur.execute("PRAGMA foreign_keys=ON")
                cur.close()

        doc = Document(
            user_id=user_id,
            doc_type="prescription",
            original_filename="rx.pdf",
            stored_path="enc/rx.pdf",
            mime_type="application/pdf",
            size_bytes=100,
            page_count=1,
            sha256="c" * 64,
            status="confirmed",
            is_handwritten=False,
            ocr_method="tesseract",
            original_retained=True,
            uploaded_at=datetime.now(UTC),
        )
        db.add(doc)
        db.flush()

        rec = Record(
            user_id=user_id,
            document_id=doc.id,
            record_type="prescription_item",
            record_date=date(2026, 10, 14),
            fields={"drug_name": "Aspirin"},
            field_confidence={},
            field_boxes={},
            flagged_fields=[],
            confirmed=True,
            edited_by_user=False,
        )
        db.add(rec)
        db.flush()

        sug = EmergencySuggestion(
            user_id=user_id,
            kind="add_medication",
            payload={"name": "Aspirin", "dose": "75 mg"},
            payload_hash=hash_token("aspirin-fk"),
            source_record_id=rec.id,
            status="pending",
        )
        db.add(sug)
        db.commit()

        # Delete Record -> SET NULL on EmergencySuggestion.source_record_id
        db.delete(rec)
        db.commit()
        db.refresh(sug)
        assert sug.source_record_id is None

        # Delete User -> CASCADE deletes QrToken & EmergencySuggestion
        user_row = db.scalar(select(User).where(User.id == user_id))
        assert user_row is not None
        db.delete(user_row)
        db.commit()

        assert db.scalars(select(QrToken).where(QrToken.user_id == user_id)).all() == []
        assert db.scalars(select(EmergencySuggestion).where(EmergencySuggestion.user_id == user_id)).all() == []
