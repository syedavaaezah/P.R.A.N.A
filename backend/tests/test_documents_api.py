"""Integration and access-rule tests for Member A's Documents API (04_API.md, 03_DATA_AND_AUTH.md)."""

from __future__ import annotations

import io
import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from threading import Event, Thread, current_thread
from unittest.mock import patch

import fitz
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session, sessionmaker
from starlette.requests import Request

from app.config import get_settings
from app.models import Base
from app.models.audit import AuditLog
from app.models.document import Document, LabValue, Record
from app.models.reminder import ReminderPlan
from app.models.user import User
from app.ocr.pipeline import OcrPipelineResult
from app.schemas.documents import DocumentConfirmRequest
from app.security import rate_limiter
from app.services import documents_service, documents_storage


def _register_and_login(
    client: TestClient,
    *,
    email: str,
    full_name: str,
    password: str = "ValidPassword123!",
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
    login = client.post("/api/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200
    return user_id, {"Authorization": f"Bearer {login.json()['access_token']}"}


def _make_rx_png_bytes() -> bytes:
    img = Image.new("RGB", (1200, 900), color=(242, 242, 240))
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("arial.ttf", 32)
    except OSError:
        font = ImageFont.load_default()
    recent_date = (datetime.now(UTC).date() - timedelta(days=2)).strftime("%d/%m/%Y")
    y = 70
    for text in [
        "City Care Clinic",
        "Dr. S. Rao MBBS",
        f"Date: {recent_date}",
        "Rx",
        "1. Tab Metformin 500 mg 1-0-1 after food x 30 days",
    ]:
        draw.text((70, y), text, fill=(10, 10, 10), font=font)
        y += 65
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_lab_pdf_bytes() -> bytes:
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)
    text = (
        "Metro Diagnostics Laboratory\n"
        "Diabetes Panel Report\n"
        "Collected: 12/10/2026\n"
        "Patient Name: Owner One\n"
        "Address: 12 Park Lane Pincode 560001\n"
        "Phone: 9988776655\n"
        "Test Result Units Reference Range\n"
        "Haemoglobin 13.5 g/dL 12.0-17.0\n"
        "HbA1c 7.4 H % 4.0-5.6\n"
        "Creatinine 0.9 mg/dL 0.6-1.3\n"
        "Note: Verified electronically by laboratory.\n"
    )
    page.insert_textbox(fitz.Rect(50, 50, 540, 780), text, fontsize=11)
    out = doc.tobytes()
    doc.close()
    return out


def test_rule_12_upload_magic_bytes_415_and_size_limit_413(
    api_client: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, _ = api_client
    _, headers = _register_and_login(client, email="u12@example.com", full_name="Owner One")

    # Wrong magic bytes -> 415
    bad_res = client.post(
        "/api/documents",
        headers=headers,
        files={"file": ("fake.png", b"not-a-real-png", "image/png")},
        data={"doc_type": "auto", "handwritten": "false", "handwriting_consent": "false"},
    )
    assert bad_res.status_code == 415

    # Precheck wrong magic bytes -> 415
    bad_pre = client.post(
        "/api/documents/precheck",
        headers=headers,
        files={"file": ("fake.png", b"not-a-real-png", "image/png")},
    )
    assert bad_pre.status_code == 415

    # > 10 MB -> 413
    oversized = b"\x89PNG\r\n\x1a\n" + (b"0" * (10 * 1024 * 1024 + 10))
    big_res = client.post(
        "/api/documents",
        headers=headers,
        files={"file": ("huge.png", oversized, "image/png")},
        data={"doc_type": "auto", "handwritten": "false", "handwriting_consent": "false"},
    )
    assert big_res.status_code == 413


def test_end_to_end_printed_upload_review_confirm_original_and_delete(
    api_client: tuple[TestClient, sessionmaker[Session]],
    tmp_path: Path,
    monkeypatch,
) -> None:
    monkeypatch.setattr(documents_storage, "UPLOADS_ROOT", tmp_path / "uploads")
    client, SessionMaker = api_client
    user1_id, headers1 = _register_and_login(client, email="rx1@example.com", full_name="Owner One")
    _, headers2 = _register_and_login(client, email="rx2@example.com", full_name="Owner Two")

    rx_png = _make_rx_png_bytes()

    # Precheck returns ok without storing anything
    pre = client.post(
        "/api/documents/precheck",
        headers=headers1,
        files={"file": ("rx.png", rx_png, "image/png")},
    )
    assert pre.status_code == 200
    assert pre.json()["ok"] is True

    # Upload printed prescription -> 202 and background OCR completes
    up = client.post(
        "/api/documents",
        headers=headers1,
        files={"file": ("rx.png", rx_png, "image/png")},
        data={"doc_type": "auto", "handwritten": "false", "handwriting_consent": "false"},
    )
    assert up.status_code == 202
    doc_id = up.json()["id"]
    assert up.json()["ocr_method"] == "tesseract"

    # Rule 1: Foreign user receives 404 on every document endpoint
    assert client.get(f"/api/documents/{doc_id}", headers=headers2).status_code == 404
    assert client.get(f"/api/documents/{doc_id}/file", headers=headers2).status_code == 404
    assert client.delete(f"/api/documents/{doc_id}/original", headers=headers2).status_code == 404
    assert client.delete(f"/api/documents/{doc_id}", headers=headers2).status_code == 404

    # Detail returns needs_review and extracted Metformin
    detail = client.get(f"/api/documents/{doc_id}", headers=headers1)
    assert detail.status_code == 200
    djson = detail.json()
    assert djson["status"] == "needs_review"
    assert djson["doc_type"] == "prescription"
    assert len(djson["items"]) >= 1
    assert djson["items"][0]["fields"]["drug_name"]["value"] == "Metformin"
    assert djson["items"][0]["fields"]["frequency"]["status"] == "extracted"

    # Original file endpoint decrypts PNG with Cache-Control: no-store
    file_res = client.get(f"/api/documents/{doc_id}/file", headers=headers1)
    assert file_res.status_code == 200
    assert file_res.headers["content-type"].startswith("image/png")
    assert file_res.headers["cache-control"] == "no-store"
    assert file_res.content.startswith(b"\x89PNG")

    # Confirm reviewed record -> creates confirmed records + reminder_defaults
    confirm_payload = djson
    for optional_field in ("duration", "timing"):
        confirm_payload["items"][0]["fields"][optional_field].update(
            value="",
            confidence=None,
            flagged=False,
            status="not_specified",
        )
    confirm_res = client.put(
        f"/api/documents/{doc_id}/confirm",
        headers=headers1,
        json=confirm_payload,
    )
    assert confirm_res.status_code == 200
    cjson = confirm_res.json()
    assert len(cjson["records"]) >= 1
    assert len(cjson["reminder_defaults"]) >= 1
    assert cjson["reminder_defaults"][0]["drug_name"] == "Metformin"
    assert len(cjson["reminder_defaults"][0]["times"]) == 2  # 1-0-1 -> breakfast + dinner

    # Rule 22: Verify stored Record.fields contains ONLY whitelisted keys
    with SessionMaker() as db:
        rec = db.scalar(select(Record).where(Record.document_id == doc_id))
        assert rec is not None
        assert rec.confirmed is True
        assert set(rec.fields.keys()) == {
            "drug_name",
            "strength",
            "form",
            "frequency_code",
            "frequency_text",
            "duration_text",
            "timing",
        }
        # Verify encrypted file on disk is NOT plaintext PNG
        doc_row = db.scalar(select(Document).where(Document.id == doc_id))
        assert doc_row is not None
        assert doc_row.ocr_debug_json is None
        enc_bytes = (tmp_path / "uploads" / doc_row.stored_path).read_bytes()
        assert not enc_bytes.startswith(b"\x89PNG")

    # Delete original removes file but keeps confirmed record
    del_orig = client.delete(f"/api/documents/{doc_id}/original", headers=headers1)
    assert del_orig.status_code == 204
    assert client.get(f"/api/documents/{doc_id}/file", headers=headers1).status_code == 404
    with SessionMaker() as db:
        assert db.scalar(select(Record).where(Record.document_id == doc_id)) is not None

    # Full delete removes document, records, and linked reminder plans
    with SessionMaker() as db:
        rec = db.scalar(select(Record).where(Record.document_id == doc_id))
        assert rec is not None
        db.add(
            ReminderPlan(
                user_id=user1_id,
                record_id=rec.id,
                drug_name="Metformin",
                dose_text="500 mg",
                start_date=datetime.now(UTC).date(),
                source="prescription",
            )
        )
        db.commit()

    del_doc = client.delete(f"/api/documents/{doc_id}", headers=headers1)
    assert del_doc.status_code == 204
    assert client.get(f"/api/documents/{doc_id}", headers=headers1).status_code == 404
    with SessionMaker() as db:
        assert db.scalar(select(Record).where(Record.document_id == doc_id)) is None
        assert db.scalar(select(ReminderPlan).where(ReminderPlan.user_id == user1_id)) is None


def test_background_document_failure_logs_safe_diagnostics(
    api_client: tuple[TestClient, sessionmaker[Session]],
    tmp_path: Path,
    monkeypatch,
    caplog,
) -> None:
    monkeypatch.setattr(documents_storage, "UPLOADS_ROOT", tmp_path / "uploads")
    client, SessionMaker = api_client
    _, headers = _register_and_login(
        client,
        email="worker-failure@example.com",
        full_name="Sensitive Patient",
    )
    document_filename = "private-patient-record.pdf"
    sensitive_exception = "Sensitive Patient; OCR text; credential=private-token"

    with patch(
        "app.services.documents_service.run_ocr_pipeline",
        side_effect=RuntimeError(sensitive_exception),
    ), caplog.at_level(logging.ERROR, logger="app.services.documents_service"):
        upload = client.post(
            "/api/documents",
            headers=headers,
            files={
                "file": (document_filename, _make_lab_pdf_bytes(), "application/pdf")
            },
            data={
                "doc_type": "auto",
                "handwritten": "false",
                "handwriting_consent": "false",
            },
        )

    assert upload.status_code == 202
    document_id = upload.json()["id"]
    with SessionMaker() as db:
        document = db.scalar(select(Document).where(Document.id == document_id))
        assert document is not None
        assert document.status == "failed"
        assert document.failure_reason == "We couldn't read this document. Try manual entry."

    detail = client.get(f"/api/documents/{document_id}", headers=headers)
    assert detail.status_code == 200
    assert "We couldn't read this document. Try manual entry." in detail.json()["warnings"]

    diagnostic_log = caplog.text
    assert document_id in diagnostic_log
    assert "RuntimeError" in diagnostic_log
    assert "Traceback (most recent call last):" in diagnostic_log
    assert "process_document_background" in diagnostic_log
    assert document_filename not in diagnostic_log
    assert "Sensitive Patient" not in diagnostic_log
    assert "OCR text" not in diagnostic_log
    assert "private-token" not in diagnostic_log


def test_lab_pdf_confirm_and_manual_entry_and_handwriting_rules_16_17_18(
    api_client: tuple[TestClient, sessionmaker[Session]],
    tmp_path: Path,
    monkeypatch,
) -> None:
    monkeypatch.setattr(documents_storage, "UPLOADS_ROOT", tmp_path / "uploads")
    client, SessionMaker = api_client
    user_id, headers = _register_and_login(client, email="hw@example.com", full_name="Owner One")

    rx_png = _make_rx_png_bytes()
    lab_pdf = _make_lab_pdf_bytes()

    # Rule 16: handwritten=true without handwriting_consent=true -> 400
    no_consent = client.post(
        "/api/documents",
        headers=headers,
        files={"file": ("hw.png", rx_png, "image/png")},
        data={"doc_type": "auto", "handwritten": "true", "handwriting_consent": "false"},
    )
    assert no_consent.status_code == 400

    # Lab PDF upload -> PyMuPDF text layer + confirm creates LabValue rows
    lab_up = client.post(
        "/api/documents",
        headers=headers,
        files={"file": ("lab.pdf", lab_pdf, "application/pdf")},
        data={"doc_type": "auto", "handwritten": "false", "handwriting_consent": "false"},
    )
    assert lab_up.status_code == 202
    lab_id = lab_up.json()["id"]
    lab_detail = client.get(f"/api/documents/{lab_id}", headers=headers).json()
    assert lab_detail["doc_type"] == "lab_report"
    assert len(lab_detail["lab_items"]) >= 3
    assert client.put(f"/api/documents/{lab_id}/confirm", headers=headers, json=lab_detail).status_code == 200
    with SessionMaker() as db:
        lvs = list(db.scalars(select(LabValue).where(LabValue.document_id == lab_id)))
        assert len(lvs) >= 3
        assert all(lv.confirmed is True for lv in lvs)

    # Rule 17: Handwritten document requires checked_all=true on confirm
    with patch("app.services.documents_service.run_ocr_pipeline") as mock_ocr:
        from app.ocr.confidence import ParsedField
        from app.ocr.parse_prescription import ParsedPrescriptionItem
        from app.ocr.pipeline import OcrPipelineResult

        mock_ocr.return_value = OcrPipelineResult(
            status="needs_review",
            doc_type="prescription",
            page_count=1,
            ocr_method="cloud_vision",
            is_handwritten=True,
            engine_version="google-cloud-vision",
            header={
                "record_date": ParsedField(value="2026-10-14", confidence=0.75, flagged=True),
                "doctor_name": ParsedField(value="Dr. Rao", confidence=0.75, flagged=True),
                "clinic_name": ParsedField(value="City Clinic", confidence=0.75, flagged=True),
            },
            items=[
                ParsedPrescriptionItem(
                    item_id="tmp-1",
                    raw_line="Tab Metformin 500 mg 1-0-1",
                    fields={
                        "drug_name": ParsedField(value="Metformin", confidence=0.75, flagged=True, suggestion="Metformin"),
                        "strength": ParsedField(value="500 mg", confidence=0.75, flagged=True),
                        "form": ParsedField(value="tablet", confidence=0.75, flagged=True),
                        "frequency": ParsedField(value="1-0-1", text="Morning and night", confidence=0.75, flagged=True),
                        "duration": ParsedField(value="30 days", confidence=0.75, flagged=True),
                        "timing": ParsedField(value="After food", confidence=0.75, flagged=True),
                    },
                )
            ],
        )

        hw_up = client.post(
            "/api/documents",
            headers=headers,
            files={"file": ("hw.png", rx_png, "image/png")},
            data={"doc_type": "prescription", "handwritten": "true", "handwriting_consent": "true"},
        )
        assert hw_up.status_code == 202
        hw_id = hw_up.json()["id"]

    hw_detail = client.get(f"/api/documents/{hw_id}", headers=headers).json()
    assert hw_detail["is_handwritten"] is True
    assert hw_detail["items"][0]["fields"]["drug_name"]["flagged"] is True
    assert hw_detail["items"][0]["fields"]["drug_name"]["confidence"] <= 0.79

    # Missing checked_all=true -> 400
    assert client.put(f"/api/documents/{hw_id}/confirm", headers=headers, json=hw_detail).status_code == 400
    # checked_all=true -> 200
    hw_detail["checked_all"] = True
    assert client.put(f"/api/documents/{hw_id}/confirm", headers=headers, json=hw_detail).status_code == 200

    # Confirmed handwritten document cannot be switched to manual -> 409
    assert client.post(f"/api/documents/{hw_id}/manual", headers=headers).status_code == 409

    # Unconfirmed document can switch to manual entry and returns unflagged empty skeleton
    man_up = client.post(
        "/api/documents",
        headers=headers,
        files={"file": ("rx_man.png", rx_png, "image/png")},
        data={"doc_type": "prescription", "handwritten": "false", "handwriting_consent": "false"},
    )
    assert man_up.status_code == 202
    man_id = man_up.json()["id"]
    man = client.post(f"/api/documents/{man_id}/manual", headers=headers)
    assert man.status_code == 200
    assert man.json()["ocr_method"] == "manual"
    assert man.json()["items"] == []
    assert man.json()["header"]["record_date"]["flagged"] is False

    # Rule 18: Daily handwriting quota -> 429 {"detail": "quota"}
    monkeypatch.setenv("HANDWRITING_DAILY_LIMIT", "1")
    get_settings.cache_clear()
    try:
        quota_res = client.post(
            "/api/documents",
            headers=headers,
            files={"file": ("hw2.png", rx_png, "image/png")},
            data={"doc_type": "prescription", "handwritten": "true", "handwriting_consent": "true"},
        )
        assert quota_res.status_code == 429
        assert quota_res.json() == {"detail": "quota"}
    finally:
        get_settings.cache_clear()

    with SessionMaker() as db:
        audits = list(db.scalars(select(AuditLog).where(AuditLog.user_id == user_id)))
        events = {a.event_type for a in audits}
        assert "document_uploaded" in events
        assert "handwriting_sent" in events
        assert "record_confirmed" in events
        assert "document_original_viewed" not in events  # not called on hw/lab


def test_document_listing_filters_retry_multipage_pdf_and_confirm_validation(
    api_client: tuple[TestClient, sessionmaker[Session]],
    tmp_path: Path,
    monkeypatch,
) -> None:
    monkeypatch.setattr(documents_storage, "UPLOADS_ROOT", tmp_path / "uploads")
    client, _ = api_client
    _, headers = _register_and_login(client, email="list@example.com", full_name="Owner One")

    # 2-page PDF upload
    doc = fitz.open()
    for page_idx in range(2):
        p = doc.new_page(width=595, height=842)
        p.insert_textbox(
            fitz.Rect(50, 50, 540, 780),
            (
                f"Metro Diagnostics Laboratory Page {page_idx + 1}\n"
                "Collected: 12/10/2026\n"
                "Test Result Units Reference Range\n"
                "Haemoglobin 13.5 g/dL 12.0-17.0\n"
                "HbA1c 6.2 H % 4.0-5.6\n"
                "Creatinine 0.9 mg/dL 0.6-1.3\n"
                "Note: Verified electronically by lab director and staff.\n"
            ),
            fontsize=11,
        )
    two_page_pdf = doc.tobytes()
    doc.close()

    up = client.post(
        "/api/documents",
        headers=headers,
        files={"file": ("twopage_lab.pdf", two_page_pdf, "application/pdf")},
        data={"doc_type": "auto", "handwritten": "false", "handwriting_consent": "false"},
    )
    assert up.status_code == 202
    doc_id = up.json()["id"]

    # List & filter
    assert len(client.get("/api/documents", headers=headers).json()) == 1
    assert len(client.get("/api/documents?status=needs_review&doc_type=lab_report&q=twopage", headers=headers).json()) == 1
    assert len(client.get("/api/documents?status=confirmed", headers=headers).json()) == 0

    # Multi-page PDF rendering
    p2 = client.get(f"/api/documents/{doc_id}/file?page=2", headers=headers)
    assert p2.status_code == 200
    assert p2.content.startswith(b"\x89PNG")
    assert client.get(f"/api/documents/{doc_id}/file?page=3", headers=headers).status_code == 404

    # Retry without consent for handwritten -> 400
    bad_retry = client.post(
        f"/api/documents/{doc_id}/retry",
        headers=headers,
        json={"handwritten": True, "handwriting_consent": False},
    )
    assert bad_retry.status_code == 400

    # Retry printed -> 202
    ok_retry = client.post(f"/api/documents/{doc_id}/retry", headers=headers)
    assert ok_retry.status_code == 202

    # Confirm validation: missing required fields -> 422
    detail = client.get(f"/api/documents/{doc_id}", headers=headers).json()
    detail["doc_type"] = "prescription"
    detail["items"] = []
    assert client.put(f"/api/documents/{doc_id}/confirm", headers=headers, json=detail).status_code == 422


def test_confirmed_document_rejects_retry_manual_reconfirm_and_background_overwrite(
    api_client: tuple[TestClient, sessionmaker[Session]],
    tmp_path: Path,
    monkeypatch,
) -> None:
    monkeypatch.setattr(documents_storage, "UPLOADS_ROOT", tmp_path / "uploads")
    client, SessionMaker = api_client
    _, headers = _register_and_login(client, email="confirmed_lock@example.com", full_name="Owner One")

    lab_pdf = _make_lab_pdf_bytes()
    up = client.post(
        "/api/documents",
        headers=headers,
        files={"file": ("lab.pdf", lab_pdf, "application/pdf")},
        data={"doc_type": "auto", "handwritten": "false", "handwriting_consent": "false"},
    )
    assert up.status_code == 202
    doc_id = up.json()["id"]

    detail = client.get(f"/api/documents/{doc_id}", headers=headers).json()
    assert client.put(f"/api/documents/{doc_id}/confirm", headers=headers, json=detail).status_code == 200

    with SessionMaker() as db:
        before_records = list(db.scalars(select(Record).where(Record.document_id == doc_id).order_by(Record.id)))
        before_labs = list(db.scalars(select(LabValue).where(LabValue.document_id == doc_id).order_by(LabValue.id)))
        assert len(before_records) >= 1
        assert len(before_labs) >= 3
        before_rec_snapshot = [(r.id, r.fields, r.confirmed) for r in before_records]
        before_lab_snapshot = [(lv.id, lv.test_name, lv.value_text, lv.confirmed) for lv in before_labs]

    # All mutating lifecycle endpoints must return 409 Conflict on confirmed documents
    assert client.post(f"/api/documents/{doc_id}/retry", headers=headers).status_code == 409
    assert client.post(f"/api/documents/{doc_id}/manual", headers=headers).status_code == 409
    assert client.put(f"/api/documents/{doc_id}/confirm", headers=headers, json=detail).status_code == 409

    # Background OCR must not overwrite or delete confirmed records/lab values
    from app.services.documents_service import process_document_background

    process_document_background(
        SessionMaker,
        document_id=doc_id,
        requested_doc_type="auto",
        handwritten=False,
        account_name="Owner One",
    )

    with SessionMaker() as db:
        doc_row = db.scalar(select(Document).where(Document.id == doc_id))
        assert doc_row is not None
        assert doc_row.status == "confirmed"
        after_records = list(db.scalars(select(Record).where(Record.document_id == doc_id).order_by(Record.id)))
        after_labs = list(db.scalars(select(LabValue).where(LabValue.document_id == doc_id).order_by(LabValue.id)))
        assert [(r.id, r.fields, r.confirmed) for r in after_records] == before_rec_snapshot
        assert [(lv.id, lv.test_name, lv.value_text, lv.confirmed) for lv in after_labs] == before_lab_snapshot


def test_confirmation_serializes_with_background_ocr_persistence(
    tmp_path: Path,
    monkeypatch,
) -> None:
    engine = create_engine(
        f"sqlite:///{tmp_path / 'document-race.db'}",
        connect_args={"check_same_thread": False, "timeout": 10},
    )
    Base.metadata.create_all(bind=engine)
    SessionMaker = sessionmaker(bind=engine, expire_on_commit=False)

    now = datetime.now(UTC)
    with SessionMaker() as db:
        user = User(
            email="ocr-race@example.com",
            password_hash="unused",
            full_name="Owner One",
            date_of_birth=date(1992, 3, 14),
        )
        db.add(user)
        db.flush()
        document = Document(
            user_id=user.id,
            doc_type="lab_report",
            original_filename="lab.pdf",
            stored_path="unused",
            mime_type="application/pdf",
            size_bytes=1,
            page_count=1,
            sha256="a" * 64,
            status="processing",
            ocr_method="tesseract",
            uploaded_at=now,
        )
        db.add(document)
        db.commit()
        user_id = user.id
        document_id = document.id

    def field(value: str) -> dict[str, object]:
        return {
            "value": value,
            "confidence": 1.0,
            "flagged": False,
            "box": {},
        }

    payload = DocumentConfirmRequest.model_validate(
        {
            "id": document_id,
            "status": "needs_review",
            "doc_type": "lab_report",
            "page_count": 1,
            "ocr_method": "tesseract",
            "is_handwritten": False,
            "header": {
                "record_date": field("2026-12-01"),
                "doctor_name": field(""),
                "clinic_name": field("City Lab"),
            },
            "items": [],
            "lab_items": [
                {
                    "item_id": "lab-1",
                    "test_name": field("HbA1c"),
                    "value": field("7.4"),
                    "unit": field("%"),
                    "ref_range": field("4.0-5.6"),
                    "flag": "high",
                }
            ],
            "warnings": [],
        }
    )
    ocr_result = OcrPipelineResult(
        status="needs_review",
        doc_type="lab_report",
        page_count=1,
        ocr_method="tesseract",
        is_handwritten=False,
        engine_version=None,
        header={},
    )
    persistence_entered = Event()
    release_persistence = Event()
    confirmation_update_attempted = Event()
    confirmation_thread_ids: set[int] = set()
    original_persist = documents_service._persist_ocr_drafts

    def wait_before_persist(db, doc, result) -> None:
        persistence_entered.set()
        if not release_persistence.wait(timeout=10):
            raise TimeoutError("Timed out waiting to release OCR persistence.")
        original_persist(db, doc, result)

    monkeypatch.setattr(documents_service, "read_decrypted_document", lambda _: b"document")
    monkeypatch.setattr(documents_service, "run_ocr_pipeline", lambda *args, **kwargs: ocr_result)
    monkeypatch.setattr(documents_service, "_persist_ocr_drafts", wait_before_persist)

    def observe_confirmation_update(conn, cursor, statement, parameters, context, executemany) -> None:
        if (
            current_thread().ident in confirmation_thread_ids
            and statement.lstrip().upper().startswith("UPDATE DOCUMENTS")
        ):
            confirmation_update_attempted.set()

    def run_confirmation():
        confirmation_thread_ids.add(current_thread().ident)
        with SessionMaker() as db:
            user = db.get(User, user_id)
            assert user is not None
            request = Request(
                {
                    "type": "http",
                    "method": "PUT",
                    "path": "/api/documents",
                    "headers": [],
                    "client": ("127.0.0.1", 1234),
                    "server": ("test", 80),
                    "scheme": "http",
                    "query_string": b"",
                }
            )
            return documents_service.confirm_document(
                db,
                user,
                document_id,
                payload,
                request=request,
            )

    event.listen(engine, "before_cursor_execute", observe_confirmation_update)
    executor = ThreadPoolExecutor(max_workers=1)
    confirmation_future = None
    ocr_thread = Thread(
        target=documents_service.process_document_background,
        kwargs={
            "session_factory": SessionMaker,
            "document_id": document_id,
            "requested_doc_type": "lab_report",
            "handwritten": False,
            "account_name": "Owner One",
        },
        name="document-ocr",
    )
    try:
        ocr_thread.start()
        assert persistence_entered.wait(timeout=5)
        confirmation_future = executor.submit(run_confirmation)
        assert confirmation_update_attempted.wait(timeout=5)
    finally:
        release_persistence.set()
        ocr_thread.join(timeout=10)
        executor.shutdown(wait=True)
        event.remove(engine, "before_cursor_execute", observe_confirmation_update)

    assert not ocr_thread.is_alive()
    assert confirmation_future is not None
    assert confirmation_future.result(timeout=5) is not None
    with SessionMaker() as db:
        document = db.get(Document, document_id)
        assert document is not None
        assert document.status == "confirmed"
        records = list(
            db.scalars(select(Record).where(Record.document_id == document_id))
        )
        labs = list(
            db.scalars(select(LabValue).where(LabValue.document_id == document_id))
        )
        assert len(records) == 1
        assert records[0].confirmed is True
        assert records[0].record_type == "lab_report"
        assert len(labs) == 1
        assert labs[0].confirmed is True
        assert (labs[0].test_name, labs[0].value_text, labs[0].unit) == ("HbA1c", "7.4", "%")

    engine.dispose()

