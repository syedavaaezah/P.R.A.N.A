"""Documents business logic: precheck, upload, OCR orchestration, review detail, and confirm (04_API.md, 03_DATA_AND_AUTH.md)."""

from __future__ import annotations

import csv
import hashlib
import json
import logging
import re
import traceback
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal

from dateutil import parser as dateutil_parser
from fastapi import HTTPException, Request, status
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.config import BACKEND_DIR, get_settings
from app.deps import get_owned_or_404
from app.models.document import Document, LabValue, Record
from app.models.emergency import EmergencyProfile, EmergencySuggestion
from app.models.reminder import ReminderPlan
from app.models.user import User, UserSettings
from app.ocr.confidence import ParsedField
from app.ocr.dictionaries import get_lab_test_dictionary
from app.ocr.parse_lab import clean_ocr_numeric_value
from app.ocr.pipeline import OcrPipelineResult, run_ocr_pipeline
from app.ocr.quality import check_quality
from app.ocr.schema import InputValidationError
from app.schemas.common import ReminderTimeOut
from app.schemas.documents import (
    ConfirmedRecordSummary,
    DocumentConfirmRequest,
    DocumentConfirmResponse,
    DocumentDetailResponse,
    DocumentListItem,
    DocumentPrecheckResponse,
    DocumentRetryRequest,
    DocumentUploadResponse,
    NormalizedBox,
    OcrFieldValue,
    OcrHeader,
    OcrLabItem,
    OcrPrescriptionFields,
    OcrPrescriptionItem,
    PrecheckIssue,
    ReminderDefaultItem,
)
from app.security import rate_limiter
from app.services.audit_service import record_audit
from app.services.documents_storage import (
    delete_encrypted_document,
    detect_and_validate_upload_bytes,
    read_decrypted_document,
    render_document_page_png,
    store_encrypted_document,
    strip_exif_and_normalize_upload,
)

logger = logging.getLogger(__name__)

DRUG_HINTS_CSV = BACKEND_DIR / "data" / "drug_condition_hints.csv"

_DURATION_PARSE_RE = re.compile(r"(\d+)\s*(days?|d|weeks?|wks?|months?|mos?)", re.IGNORECASE)
_FREQ_TEXT_MAP = {
    "1-0-0": "Morning",
    "0-1-0": "Afternoon",
    "0-0-1": "Night",
    "1-0-1": "Morning and night",
    "1-1-1": "Morning, afternoon and night",
    "1-1-1-1": "Four times daily",
    "OD": "Once daily",
    "QD": "Once daily",
    "BD": "Twice daily",
    "BID": "Twice daily",
    "TDS": "Thrice daily",
    "TID": "Thrice daily",
    "QID": "Four times daily",
    "HS": "At bedtime",
    "SOS": "If needed",
    "PRN": "If needed",
    "STAT": "Immediately",
}


def _empty_ocr_field(*, flagged: bool = False) -> OcrFieldValue:
    return OcrFieldValue(
        value="",
        confidence=None,
        flagged=flagged,
        status="needs_review" if flagged else "not_specified",
        box=NormalizedBox(),
    )


def _to_ocr_field(
    val: str | None,
    *,
    conf: float | None = None,
    flagged: bool = False,
    status: Literal["extracted", "needs_review", "not_specified"] | None = None,
    box: dict[str, Any] | None = None,
    raw: str | None = None,
    text: str | None = None,
    suggestion: str | None = None,
) -> OcrFieldValue:
    b = box or {}
    resolved_value = val or ""
    resolved_status: Literal["extracted", "needs_review", "not_specified"] = status or (
        "needs_review" if flagged else ("extracted" if resolved_value.strip() else "not_specified")
    )
    return OcrFieldValue(
        value=resolved_value,
        raw=raw,
        text=text,
        confidence=float(conf) if conf is not None else None,
        flagged=bool(flagged),
        status=resolved_status,
        suggestion=suggestion,
        box=NormalizedBox(
            page=b.get("page"),
            x=b.get("x"),
            y=b.get("y"),
            w=b.get("w"),
            h=b.get("h"),
        ),
    )


def _count_flagged_on_document(
    records: list[Record],
    lab_values: list[LabValue],
) -> int:
    count = 0
    for rec in records:
        if isinstance(rec.flagged_fields, list):
            count += len(rec.flagged_fields)
        elif isinstance(rec.flagged_fields, dict):
            count += sum(1 for v in rec.flagged_fields.values() if v)
    for lv in lab_values:
        if lv.flagged:
            count += 1
    return count


def run_precheck(
    user: User,
    data: bytes,
    *,
    filename: str | None = None,
    content_type: str | None = None,
) -> DocumentPrecheckResponse:
    """Run fast first-page quality precheck (60/hour/user, nothing stored)."""
    rate_limiter.check(f"precheck:{user.id}", limit=60, window_seconds=3600)
    detect_and_validate_upload_bytes(data)

    try:
        report = check_quality(data, filename=filename, content_type=content_type)
    except InputValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=str(exc),
        ) from exc

    return DocumentPrecheckResponse(
        ok=report.ok,
        issues=[PrecheckIssue(code=i.code, message=i.message) for i in report.issues],
        tips=report.tips,
    )


def _enforce_handwriting_quota(db: Session, user_id: str) -> None:
    settings = get_settings()
    if not settings.ENABLE_HANDWRITING:
        return
    now = datetime.now(UTC)
    day_start = datetime(now.year, now.month, now.day, tzinfo=UTC)
    used_today = db.scalar(
        select(func.count(Document.id)).where(
            Document.user_id == user_id,
            Document.handwriting_consent_at.is_not(None),
            Document.handwriting_consent_at >= day_start,
        )
    ) or 0
    if used_today >= settings.HANDWRITING_DAILY_LIMIT:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="quota",
        )


def _persist_ocr_drafts(
    db: Session,
    doc: Document,
    result: OcrPipelineResult,
) -> None:
    """Persist OCR pipeline output as unconfirmed whitelist-only draft records/labs."""
    if doc.status == "confirmed":
        return
    db.execute(delete(LabValue).where(LabValue.document_id == doc.id))
    db.execute(delete(Record).where(Record.document_id == doc.id))

    now = datetime.now(UTC)
    doc.doc_type = result.doc_type
    doc.status = result.status
    doc.ocr_method = result.ocr_method
    doc.is_handwritten = result.is_handwritten
    doc.page_count = result.page_count
    doc.ocr_engine_version = result.engine_version
    doc.failure_reason = result.failure_reason
    doc.processed_at = now
    doc.ocr_debug_json = result.debug_payload if get_settings().DEBUG_OCR else None

    header_date_val: date | None = None
    raw_date_str = (
        result.header.get("record_date", ParsedField()).value
        or result.header.get("sample_date", ParsedField()).value
    )
    if raw_date_str:
        try:
            header_date_val = date.fromisoformat(raw_date_str)
        except ValueError:
            header_date_val = None

    doctor_val = result.header.get("doctor_name", ParsedField()).value or None
    clinic_val = result.header.get("clinic_name", ParsedField()).value or None

    # Store non-PII UI review metadata (warnings, header confidences, raw/suggestion hints)
    header_meta = {
        k: result.header[k].to_api_dict()
        for k in ("record_date", "doctor_name", "clinic_name", "report_name", "lab_name", "sample_date")
        if k in result.header
    }
    item_hints: dict[str, dict[str, Any]] = {}

    if result.doc_type == "prescription" or (result.doc_type == "unknown" and result.items):
        for idx, item in enumerate(result.items):
            drug = item.fields["drug_name"]
            strength = item.fields["strength"]
            form = item.fields.get("form", ParsedField())
            freq = item.fields["frequency"]
            dur = item.fields["duration"]
            timing = item.fields["timing"]

            # Whitelist-only keys per 03_DATA_AND_AUTH.md §1 (Access Rule 22)
            whitelist_fields = {
                "drug_name": drug.value,
                "strength": strength.value,
                "form": form.value,
                "frequency_code": freq.value,
                "frequency_text": freq.text or _FREQ_TEXT_MAP.get(freq.value.upper(), ""),
                "duration_text": dur.value,
                "timing": timing.value,
            }
            field_conf = {
                "drug_name": drug.confidence,
                "strength": strength.confidence,
                "form": form.confidence,
                "frequency": freq.confidence,
                "duration": dur.confidence,
                "timing": timing.confidence,
            }
            field_boxes = {
                "drug_name": drug.box,
                "strength": strength.box,
                "form": form.box,
                "frequency": freq.box,
                "duration": dur.box,
                "timing": timing.box,
            }
            flagged_list = [
                name
                for name, fobj in (
                    ("drug_name", drug),
                    ("strength", strength),
                    ("frequency", freq),
                    ("duration", dur),
                    ("timing", timing),
                )
                if fobj.flagged
            ]
            rec = Record(
                user_id=doc.user_id,
                document_id=doc.id,
                record_type="prescription_item",
                record_date=header_date_val,
                doctor_name=doctor_val,
                clinic_name=clinic_val,
                fields=whitelist_fields,
                field_confidence=field_conf,
                field_boxes=field_boxes,
                flagged_fields=flagged_list,
                confirmed=False,
                edited_by_user=False,
            )
            db.add(rec)
            db.flush()
            item_hints[rec.id] = {
                "drug_name": {
                    "raw": drug.raw,
                    "suggestion": drug.suggestion,
                    "status": drug.status,
                },
                "strength": {"status": strength.status},
                "form": {"status": form.status},
                "frequency": {"text": freq.text, "status": freq.status},
                "duration": {"status": dur.status},
                "timing": {"status": timing.status},
            }

    if result.doc_type == "lab_report" or (result.doc_type == "unknown" and result.lab_items):
        report_name_f = result.header.get("report_name", ParsedField())
        lab_name_f = result.header.get("lab_name", ParsedField())
        sample_date_f = result.header.get("sample_date", result.header.get("record_date", ParsedField()))

        lab_record = Record(
            user_id=doc.user_id,
            document_id=doc.id,
            record_type="lab_report",
            record_date=header_date_val,
            doctor_name=None,
            clinic_name=lab_name_f.value or None,
            fields={
                "report_name": report_name_f.value,
                "lab_name": lab_name_f.value,
                "sample_date": sample_date_f.value,
            },
            field_confidence={
                "report_name": report_name_f.confidence,
                "lab_name": lab_name_f.confidence,
                "sample_date": sample_date_f.confidence,
            },
            field_boxes={
                "report_name": report_name_f.box,
                "lab_name": lab_name_f.box,
                "sample_date": sample_date_f.box,
            },
            flagged_fields=[
                k
                for k, f in (
                    ("report_name", report_name_f),
                    ("lab_name", lab_name_f),
                    ("sample_date", sample_date_f),
                )
                if f.flagged
            ],
            confirmed=False,
            edited_by_user=False,
        )
        db.add(lab_record)
        db.flush()

        measured_on = header_date_val or now.date()
        for lv_item in result.lab_items:
            lv_flagged = any(
                f.flagged
                for f in (lv_item.test_name, lv_item.value, lv_item.unit, lv_item.ref_range)
            )
            lv_row = LabValue(
                user_id=doc.user_id,
                record_id=lab_record.id,
                document_id=doc.id,
                test_name=lv_item.test_name.value,
                test_key=lv_item.test_key,
                value_numeric=lv_item.value_numeric,
                value_text=lv_item.value.value,
                unit=lv_item.unit.value,
                ref_low=lv_item.ref_low,
                ref_high=lv_item.ref_high,
                ref_text=lv_item.ref_text or lv_item.ref_range.value,
                flag=lv_item.flag if lv_item.flag in ("normal", "low", "high", "critical", "unknown") else "unknown",
                measured_on=measured_on,
                confidence=lv_item.value.confidence or 0.0,
                confirmed=False,
                flagged=lv_flagged,
            )
            db.add(lv_row)
            db.flush()
            item_hints[lv_row.id] = {
                "test_name": lv_item.test_name.to_api_dict(),
                "value": lv_item.value.to_api_dict(),
                "unit": lv_item.unit.to_api_dict(),
                "ref_range": lv_item.ref_range.to_api_dict(),
            }

    doc.quality_report = {
        "warnings": result.warnings,
        "header": header_meta,
        "item_hints": item_hints,
    }


def recover_stuck_document_processing(db: Session, *, timeout_minutes: int = 30) -> int:
    """Mark abandoned OCR jobs failed after a process restart or worker crash."""
    cutoff = datetime.now(UTC) - timedelta(minutes=timeout_minutes)
    stuck = list(
        db.scalars(
            select(Document).where(
                Document.status == "processing",
                Document.original_retained.is_(True),
                Document.uploaded_at < cutoff,
            )
        )
    )
    for document in stuck:
        document.status = "failed"
        document.failure_reason = "OCR processing timed out. You can retry or enter the document manually."
        document.processed_at = datetime.now(UTC)
    db.commit()
    return len(stuck)


def process_document_background(
    session_factory: sessionmaker[Session],
    *,
    document_id: str,
    requested_doc_type: str,
    handwritten: bool,
    account_name: str,
) -> None:
    """Background task that runs OCR in memory and stores draft records."""
    db = session_factory()
    try:
        doc = db.scalar(select(Document).where(Document.id == document_id))
        if doc is None or not doc.original_retained or doc.status == "confirmed":
            return
        raw_bytes = read_decrypted_document(doc.stored_path)
        result = run_ocr_pipeline(
            raw_bytes,
            filename=doc.original_filename,
            content_type=doc.mime_type,
            requested_doc_type=requested_doc_type,
            handwritten=handwritten,
            account_name=account_name,
        )
        db.rollback()
        claimed = db.execute(
            update(Document)
            .where(
                Document.id == document_id,
                Document.status != "confirmed",
                Document.original_retained.is_(True),
            )
            .values(status=Document.status)
            .execution_options(synchronize_session=False)
        )
        if claimed.rowcount != 1:
            return
        db.refresh(doc)
        _persist_ocr_drafts(db, doc, result)
        db.commit()
    except Exception as exc:  # noqa: BLE001 — background worker must transition stuck docs to failed
        logger.error(
            "Unexpected document processing failure for document_id=%s "
            "(exception_type=%s)\nTraceback (most recent call last):\n%s",
            document_id,
            type(exc).__name__,
            "".join(traceback.format_tb(exc.__traceback__)),
        )
        db.rollback()
        db.execute(
            update(Document)
            .where(
                Document.id == document_id,
                Document.status != "confirmed",
            )
            .values(
                status="failed",
                failure_reason="We couldn't read this document. Try manual entry.",
                processed_at=datetime.now(UTC),
            )
        )
        db.commit()
    finally:
        db.close()


def create_and_queue_document(
    db: Session,
    *,
    user: User,
    data: bytes,
    filename: str,
    requested_doc_type: str,
    handwritten: bool,
    handwriting_consent: bool,
    request: Request,
) -> tuple[Document, DocumentUploadResponse]:
    """Validate, encrypt, store, audit, and prepare a document for OCR processing."""
    rate_limiter.check(f"upload:{user.id}", limit=20, window_seconds=3600)

    if handwritten and not handwriting_consent:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Handwriting consent is required before sending images to Google Cloud Vision.",
        )

    if handwritten:
        _enforce_handwriting_quota(db, user.id)

    clean_bytes, mime_type, page_count = strip_exif_and_normalize_upload(data)
    if handwritten and page_count > 5:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Handwritten uploads support at most 5 pages.",
        )

    stored_path, sha256_hex = store_encrypted_document(user.id, clean_bytes)
    now = datetime.now(UTC)
    initial_doc_type = requested_doc_type if requested_doc_type in ("prescription", "lab_report") else "unknown"
    ocr_method = "cloud_vision" if handwritten else "tesseract"

    doc = Document(
        user_id=user.id,
        doc_type=initial_doc_type,
        original_filename=(filename or "document")[:255],
        stored_path=stored_path,
        mime_type=mime_type,
        size_bytes=len(clean_bytes),
        page_count=page_count,
        sha256=sha256_hex,
        status="processing",
        is_handwritten=handwritten,
        ocr_method=ocr_method,
        handwriting_consent_at=now if (handwritten and handwriting_consent) else None,
        original_retained=True,
        uploaded_at=now,
    )
    db.add(doc)
    db.flush()

    record_audit(
        db,
        user_id=user.id,
        event_type="document_uploaded",
        actor_type="owner",
        actor_ref=user.id,
        request=request,
        details={"document_id": doc.id, "page_count": page_count, "ocr_method": ocr_method},
        result="success",
    )
    if handwritten and get_settings().ENABLE_HANDWRITING:
        record_audit(
            db,
            user_id=user.id,
            event_type="handwriting_sent",
            actor_type="owner",
            actor_ref=user.id,
            request=request,
            details={"page_count": page_count},
            result="success",
        )
    db.commit()
    db.refresh(doc)

    return doc, DocumentUploadResponse(
        id=doc.id,
        status="processing",
        ocr_method=ocr_method,
    )


def list_user_documents(
    db: Session,
    user: User,
    *,
    doc_status: str | None = None,
    doc_type: str | None = None,
    q: str | None = None,
) -> list[DocumentListItem]:
    """List documents owned by `user` with optional filters."""
    stmt = select(Document).where(Document.user_id == user.id)
    if doc_status:
        stmt = stmt.where(Document.status == doc_status)
    if doc_type:
        stmt = stmt.where(Document.doc_type == doc_type)
    if q:
        stmt = stmt.where(Document.original_filename.ilike(f"%{q.strip()}%"))
    stmt = stmt.order_by(Document.uploaded_at.desc())

    docs = list(db.scalars(stmt))
    results: list[DocumentListItem] = []
    for doc in docs:
        recs = list(db.scalars(select(Record).where(Record.document_id == doc.id)))
        lvs = list(db.scalars(select(LabValue).where(LabValue.document_id == doc.id)))
        flagged_count = _count_flagged_on_document(recs, lvs)
        results.append(
            DocumentListItem(
                id=doc.id,
                filename=doc.original_filename,
                doc_type=doc.doc_type,
                status=doc.status,
                uploaded_at=doc.uploaded_at.isoformat(),
                flagged_count=flagged_count,
                original_retained=doc.original_retained,
            )
        )
    return results


def get_document_detail(db: Session, user: User, document_id: str) -> DocumentDetailResponse:
    """Return structured OCR detail for an owned document (404 otherwise)."""
    doc = get_owned_or_404(db, Document, document_id, user)
    recs = list(
        db.scalars(
            select(Record)
            .where(Record.document_id == doc.id)
            .order_by(Record.created_at.asc())
        )
    )
    lvs = list(
        db.scalars(
            select(LabValue)
            .where(LabValue.document_id == doc.id)
            .order_by(LabValue.created_at.asc())
        )
    )

    q_report = doc.quality_report or {}
    header_meta = q_report.get("header") or {}
    item_hints = q_report.get("item_hints") or {}
    warnings = list(q_report.get("warnings") or [])
    if doc.failure_reason and doc.failure_reason not in warnings:
        warnings.append(doc.failure_reason)

    is_hw = bool(doc.is_handwritten)

    def _hdr_field(key: str, fallback_val: str = "") -> OcrFieldValue:
        meta = header_meta.get(key) or {}
        val = meta.get("value", fallback_val)
        confidence_value = meta.get("confidence")
        conf = float(confidence_value) if confidence_value is not None else None
        flagged = bool(meta.get("flagged", False))
        if not str(val or "").strip() and not meta.get("status"):
            conf = None
            flagged = False
        if is_hw and str(val or "").strip():
            conf = min(conf, 0.79) if conf is not None else None
            flagged = True
        return _to_ocr_field(
            val,
            conf=conf,
            flagged=flagged,
            status=meta.get("status"),
            box=meta.get("box"),
            raw=meta.get("raw"),
            text=meta.get("text"),
            suggestion=meta.get("suggestion"),
        )

    first_rec = recs[0] if recs else None
    fallback_date = (
        first_rec.record_date.isoformat()
        if first_rec and first_rec.record_date
        else ""
    )
    header = OcrHeader(
        record_date=_hdr_field(
            "record_date" if "record_date" in header_meta else "sample_date",
            fallback_date,
        ),
        doctor_name=_hdr_field("doctor_name", (first_rec.doctor_name or "") if first_rec else ""),
        clinic_name=_hdr_field(
            "clinic_name" if "clinic_name" in header_meta else "lab_name",
            (first_rec.clinic_name or "") if first_rec else "",
        ),
    )

    items: list[OcrPrescriptionItem] = []
    for rec in recs:
        if rec.record_type != "prescription_item":
            continue
        f = rec.fields or {}
        fc = rec.field_confidence or {}
        fb = rec.field_boxes or {}
        ff = set(rec.flagged_fields or []) if isinstance(rec.flagged_fields, list) else set()
        hints = item_hints.get(rec.id) or {}

        def _rx_f(
            name: str,
            field_key: str,
            *,
            fc_map: dict[str, Any] = fc,
            ff_set: set[str] = ff,
            hints_map: dict[str, Any] = hints,
            fields_map: dict[str, Any] = f,
            boxes_map: dict[str, Any] = fb,
            text_val: str | None = None,
        ) -> OcrFieldValue:
            h = hints_map.get(name) or {}
            value = str(fields_map.get(field_key, "") or "")
            confidence_value = fc_map.get(name)
            conf = float(confidence_value) if confidence_value is not None else None
            status_hint = h.get("status")
            required_field = field_key in {"drug_name", "strength"}
            if not value.strip():
                conf = None
                flagged = status_hint == "needs_review" or (
                    status_hint is None and required_field
                )
            else:
                flagged = status_hint == "needs_review" if status_hint else name in ff_set
                flagged = flagged or (is_hw and bool(value.strip()))
            if is_hw and value.strip() and conf is not None:
                conf = min(conf, 0.79)
            return _to_ocr_field(
                value,
                conf=conf,
                flagged=flagged,
                status=status_hint,
                box=boxes_map.get(name),
                raw=h.get("raw"),
                text=text_val if text_val is not None else h.get("text"),
                suggestion=h.get("suggestion"),
            )

        items.append(
            OcrPrescriptionItem(
                item_id=rec.id,
                kind="prescription_item",
                fields=OcrPrescriptionFields(
                    drug_name=_rx_f("drug_name", "drug_name"),
                    strength=_rx_f("strength", "strength"),
                    frequency=_rx_f("frequency", "frequency_code", text_val=f.get("frequency_text") or None),
                    duration=_rx_f("duration", "duration_text"),
                    timing=_rx_f("timing", "timing"),
                ),
            )
        )

    lab_items: list[OcrLabItem] = []
    for lv in lvs:
        hints = item_hints.get(lv.id) or {}
        t_hint = hints.get("test_name") or {}
        v_hint = hints.get("value") or {}
        u_hint = hints.get("unit") or {}
        r_hint = hints.get("ref_range") or {}

        def _lv_f(
            val: str,
            hint: dict[str, Any],
            default_conf: float | None,
            *,
            row_flagged: bool = lv.flagged,
            required: bool = False,
        ) -> OcrFieldValue:
            confidence_value = hint.get("confidence", default_conf)
            conf = float(confidence_value) if confidence_value is not None else None
            status_hint = hint.get("status")
            if not val.strip():
                conf = None
                flagged = status_hint == "needs_review" or (
                    status_hint is None and required
                )
            else:
                flagged = bool(hint.get("flagged", row_flagged)) or is_hw
            if is_hw and val.strip() and conf is not None:
                conf = min(conf, 0.79)
            return _to_ocr_field(
                val,
                conf=conf,
                flagged=flagged,
                status=status_hint,
                box=hint.get("box"),
                raw=hint.get("raw"),
                text=hint.get("text"),
                suggestion=hint.get("suggestion"),
            )

        lab_items.append(
            OcrLabItem(
                item_id=lv.id,
                test_name=_lv_f(lv.test_name, t_hint, lv.confidence, required=True),
                value=_lv_f(lv.value_text, v_hint, lv.confidence, required=True),
                unit=_lv_f(lv.unit, u_hint, lv.confidence),
                ref_range=_lv_f(lv.ref_text, r_hint, lv.confidence),
                flag=lv.flag,
            )
        )

    return DocumentDetailResponse(
        id=doc.id,
        status=doc.status,
        doc_type=doc.doc_type,
        page_count=doc.page_count,
        ocr_method=doc.ocr_method,
        is_handwritten=doc.is_handwritten,
        header=header,
        items=items,
        lab_items=lab_items,
        warnings=warnings,
    )


def get_document_file_png(
    db: Session,
    user: User,
    document_id: str,
    *,
    page: int,
    request: Request,
) -> bytes:
    """Decrypt original file, render PNG page, audit view, and return bytes."""
    doc = get_owned_or_404(db, Document, document_id, user)
    if not doc.original_retained:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    raw_bytes = read_decrypted_document(doc.stored_path)
    png_bytes = render_document_page_png(raw_bytes, mime_type=doc.mime_type, page=page)

    record_audit(
        db,
        user_id=user.id,
        event_type="document_original_viewed",
        actor_type="owner",
        actor_ref=user.id,
        request=request,
        details={"document_id": doc.id, "page": page},
        result="success",
    )
    db.commit()
    return png_bytes


def _resolve_hhmm(anchor_hhmm: str, relation: str, offset_minutes: int) -> str:
    try:
        hh, mm = (int(x) for x in anchor_hhmm.split(":"))
    except ValueError:
        hh, mm = 8, 0
    dt = datetime(2026, 1, 1, hh, mm)
    if relation == "before":
        dt = dt - timedelta(minutes=offset_minutes)
    elif relation == "after":
        dt = dt + timedelta(minutes=offset_minutes)
    return dt.strftime("%H:%M")


def _parse_duration_days(duration_text: str) -> int | None:
    m = _DURATION_PARSE_RE.search(duration_text or "")
    if not m:
        return None
    count = int(m.group(1))
    unit = m.group(2).lower()
    if unit.startswith("w"):
        return count * 7
    if unit.startswith("m"):
        return count * 30
    return count


def compute_reminder_default_for_item(
    *,
    record_id: str,
    drug_name: str,
    strength: str,
    frequency_code: str,
    duration_text: str,
    timing_text: str,
    record_date: date | None,
    meal_times: dict[str, str],
) -> ReminderDefaultItem | None:
    """Derive reminder defaults per spec 07_REMINDERS_INSIGHTS_LOCATION.md §A2 & §A4."""
    today = datetime.now(UTC).date()
    rx_date = record_date or today
    start_date = max(rx_date, today)

    dur_days = _parse_duration_days(duration_text)
    end_date: date | None = None
    if dur_days is not None and dur_days > 0:
        end_date = rx_date + timedelta(days=dur_days)
        if end_date < today:
            return None

    t_low = (timing_text or "").lower()
    if "before" in t_low or "empty" in t_low:
        relation, offset = "before", 30
    elif "after" in t_low:
        relation, offset = "after", 30
    else:
        relation, offset = "at", 0

    freq = re.sub(r"\s+", "", (frequency_code or "").upper())
    as_needed = False
    times: list[ReminderTimeOut] = []

    def _slot(anchor: str, rel: str = relation, off: int = offset, custom: str | None = None) -> ReminderTimeOut:
        base_time = custom if anchor == "custom" and custom else meal_times.get(anchor, "08:00")
        resolved = custom if anchor == "custom" and custom else _resolve_hhmm(base_time, rel, off)
        return ReminderTimeOut(
            id=str(uuid.uuid4()),
            anchor=anchor,  # type: ignore[arg-type]
            relation="at" if anchor == "custom" else rel,  # type: ignore[arg-type]
            offset_minutes=0 if anchor == "custom" else off,
            custom_time=custom if anchor == "custom" else None,
            days_of_week=None,
            enabled=True,
            resolved_time=resolved,
        )

    if freq in ("SOS", "PRN") or "if needed" in (frequency_code or "").lower() or "as needed" in (frequency_code or "").lower():
        as_needed = True
    elif freq in ("1-0-0", "OD", "QD") or "once" in (frequency_code or "").lower():
        times.append(_slot("breakfast"))
    elif freq == "0-1-0":
        times.append(_slot("lunch"))
    elif freq == "0-0-1":
        if "bed" in t_low or "hs" in t_low:
            times.append(_slot("bedtime", rel="at", off=0))
        else:
            times.append(_slot("dinner"))
    elif freq in ("1-0-1", "BD", "BID") or "twice" in (frequency_code or "").lower():
        times.extend([_slot("breakfast"), _slot("dinner")])
    elif freq in ("1-1-1", "TDS", "TID") or "thrice" in (frequency_code or "").lower():
        times.extend([_slot("breakfast"), _slot("lunch"), _slot("dinner")])
    elif freq in ("1-1-1-1", "QID"):
        for hhmm in ("08:00", "12:00", "16:00", "20:00"):
            times.append(_slot("custom", custom=hhmm))
    elif freq == "HS" or "bedtime" in t_low:
        times.append(_slot("bedtime", rel="at", off=0))

    return ReminderDefaultItem(
        record_id=record_id,
        drug_name=drug_name,
        dose_text=strength,
        start_date=start_date.isoformat(),
        end_date=end_date.isoformat() if end_date else None,
        as_needed=as_needed,
        times=times,
    )


def _create_emergency_suggestions_for_rx(
    db: Session,
    *,
    user_id: str,
    record_id: str,
    drug_name: str,
    strength: str,
    as_needed: bool,
) -> int:
    if as_needed or not DRUG_HINTS_CSV.is_file():
        return 0

    norm_drug = drug_name.strip().lower()
    matched_hints: list[tuple[str, str]] = []
    with DRUG_HINTS_CSV.open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            alias = (row.get("drug_alias") or "").strip().lower()
            cond_label = (row.get("condition_label") or "").strip()
            guidance_key = (row.get("guidance_key") or "").strip()
            if alias and (alias in norm_drug or norm_drug in alias):
                matched_hints.append((cond_label, guidance_key))

    if not matched_hints:
        return 0

    profile = db.scalar(select(EmergencyProfile).where(EmergencyProfile.user_id == user_id))
    existing_meds = {
        str(m.get("name", "")).strip().lower()
        for m in (profile.critical_medications if profile else [])
    }
    existing_conds = {
        str(c.get("guidance_key") or c.get("label") or "").strip().lower()
        for c in (profile.conditions if profile else [])
    }

    created = 0
    if norm_drug not in existing_meds:
        payload = {"name": drug_name, "dose": strength}
        phash = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
        exists = db.scalar(
            select(EmergencySuggestion).where(
                EmergencySuggestion.user_id == user_id,
                EmergencySuggestion.kind == "add_medication",
                EmergencySuggestion.payload_hash == phash,
            )
        )
        if exists is None:
            db.add(
                EmergencySuggestion(
                    user_id=user_id,
                    kind="add_medication",
                    payload=payload,
                    payload_hash=phash,
                    source_record_id=record_id,
                    status="pending",
                )
            )
            created += 1

    for cond_label, guidance_key in matched_hints:
        key_check = (guidance_key or cond_label).lower()
        if key_check and key_check not in existing_conds:
            payload = {"label": cond_label, "guidance_key": guidance_key or None, "drug_name": drug_name}
            phash = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
            exists = db.scalar(
                select(EmergencySuggestion).where(
                    EmergencySuggestion.user_id == user_id,
                    EmergencySuggestion.kind == "add_condition",
                    EmergencySuggestion.payload_hash == phash,
                )
            )
            if exists is None:
                db.add(
                    EmergencySuggestion(
                        user_id=user_id,
                        kind="add_condition",
                        payload=payload,
                        payload_hash=phash,
                        source_record_id=record_id,
                        status="pending",
                    )
                )
                created += 1

    return created


def confirm_document(
    db: Session,
    user: User,
    document_id: str,
    payload: DocumentConfirmRequest,
    *,
    request: Request,
) -> DocumentConfirmResponse:
    """Validate reviewed fields, persist confirmed whitelist records/labs, and return reminder defaults."""
    doc = get_owned_or_404(db, Document, document_id, user)
    if doc.status == "confirmed":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Document is already confirmed.",
        )

    # Access Rule 17: handwritten docs must enforce checked_all=true and flag-everything check
    if doc.is_handwritten:
        if payload.checked_all is not True:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Please check every handwritten field against the original before confirming.",
            )
        # Ensure incoming OCR fields did not strip handwritten flags before confirmation
        for item in payload.items:
            for fname in ("drug_name", "strength", "frequency", "duration", "timing"):
                fval = getattr(item.fields, fname)
                if fval.value.strip() and not fval.flagged:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Handwritten fields must remain flagged as checked.",
                    )

    if payload.doc_type not in ("prescription", "lab_report"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Please choose document type (prescription or lab_report) before confirming.",
        )

    rec_date: date | None = None
    raw_rec_date = payload.header.record_date.value.strip()
    if raw_rec_date:
        try:
            if re.match(r"^\d{4}-\d{2}-\d{2}$", raw_rec_date):
                rec_date = date.fromisoformat(raw_rec_date)
            else:
                rec_date = dateutil_parser.parse(raw_rec_date, dayfirst=True).date()
        except (ValueError, OverflowError) as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Invalid record_date format",
            ) from exc

    if payload.doc_type == "prescription":
        if not payload.items:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="At least one medicine item is required.",
            )
        for item in payload.items:
            if not item.fields.drug_name.value.strip() or not item.fields.strength.value.strip():
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="Drug name and strength are required for every medicine.",
                )
    else:
        if not payload.lab_items:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="At least one lab test row is required.",
            )
        for lv in payload.lab_items:
            if not lv.test_name.value.strip() or not lv.value.value.strip():
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="Test name and numeric value are required for every lab row.",
                )

    claimed = db.execute(
        update(Document)
        .where(
            Document.id == doc.id,
            Document.user_id == user.id,
            Document.status != "confirmed",
        )
        .values(status="confirmed")
        .execution_options(synchronize_session=False)
    )
    if claimed.rowcount != 1:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Document is already confirmed.",
        )
    doc.status = "confirmed"

    now = datetime.now(UTC)
    db.execute(delete(LabValue).where(LabValue.document_id == doc.id))
    db.execute(delete(Record).where(Record.document_id == doc.id))

    confirmed_records: list[ConfirmedRecordSummary] = []
    reminder_defaults: list[ReminderDefaultItem] = []
    suggestions_created = 0

    user_settings = db.scalar(select(UserSettings).where(UserSettings.user_id == user.id))
    meal_times = (
        dict(user_settings.meal_times)
        if user_settings and user_settings.meal_times
        else {"breakfast": "08:00", "lunch": "13:00", "dinner": "20:00", "bedtime": "22:00"}
    )

    doctor_name = payload.header.doctor_name.value.strip() or None
    clinic_name = payload.header.clinic_name.value.strip() or None

    if payload.doc_type == "prescription":
        for item in payload.items:
            f = item.fields
            freq_code = f.frequency.value.strip()
            freq_text = (f.frequency.text or _FREQ_TEXT_MAP.get(freq_code.upper(), "")).strip()
            # Strictly whitelisted fields per 03_DATA_AND_AUTH.md §1 (Access Rule 22)
            whitelist_fields = {
                "drug_name": f.drug_name.value.strip(),
                "strength": f.strength.value.strip(),
                "form": "",
                "frequency_code": freq_code,
                "frequency_text": freq_text,
                "duration_text": f.duration.value.strip(),
                "timing": f.timing.value.strip(),
            }
            rec = Record(
                user_id=user.id,
                document_id=doc.id,
                record_type="prescription_item",
                record_date=rec_date,
                doctor_name=doctor_name,
                clinic_name=clinic_name,
                fields=whitelist_fields,
                field_confidence={
                    "drug_name": f.drug_name.confidence,
                    "strength": f.strength.confidence,
                    "frequency": f.frequency.confidence,
                    "duration": f.duration.confidence,
                    "timing": f.timing.confidence,
                },
                field_boxes={
                    "drug_name": f.drug_name.box.model_dump(),
                    "strength": f.strength.box.model_dump(),
                    "frequency": f.frequency.box.model_dump(),
                    "duration": f.duration.box.model_dump(),
                    "timing": f.timing.box.model_dump(),
                },
                flagged_fields=[],
                confirmed=True,
                confirmed_at=now,
                edited_by_user=True,
            )
            db.add(rec)
            db.flush()

            confirmed_records.append(
                ConfirmedRecordSummary(
                    id=rec.id,
                    record_type="prescription_item",
                    record_date=rec_date.isoformat() if rec_date else None,
                )
            )
            rdef = compute_reminder_default_for_item(
                record_id=rec.id,
                drug_name=whitelist_fields["drug_name"],
                strength=whitelist_fields["strength"],
                frequency_code=freq_code,
                duration_text=whitelist_fields["duration_text"],
                timing_text=whitelist_fields["timing"],
                record_date=rec_date,
                meal_times=meal_times,
            )
            if rdef is not None:
                reminder_defaults.append(rdef)
                suggestions_created += _create_emergency_suggestions_for_rx(
                    db,
                    user_id=user.id,
                    record_id=rec.id,
                    drug_name=whitelist_fields["drug_name"],
                    strength=whitelist_fields["strength"],
                    as_needed=rdef.as_needed,
                )
    else:
        # Lab report
        rec = Record(
            user_id=user.id,
            document_id=doc.id,
            record_type="lab_report",
            record_date=rec_date,
            doctor_name=None,
            clinic_name=clinic_name,
            fields={
                "report_name": clinic_name or "Lab Report",
                "lab_name": clinic_name or "",
                "sample_date": rec_date.isoformat() if rec_date else "",
            },
            field_confidence={"record_date": payload.header.record_date.confidence},
            field_boxes={"record_date": payload.header.record_date.box.model_dump()},
            flagged_fields=[],
            confirmed=True,
            confirmed_at=now,
            edited_by_user=True,
        )
        db.add(rec)
        db.flush()

        confirmed_records.append(
            ConfirmedRecordSummary(
                id=rec.id,
                record_type="lab_report",
                record_date=rec_date.isoformat() if rec_date else None,
            )
        )

        lab_dict = get_lab_test_dictionary()
        measured_on = rec_date or now.date()
        for lv_item in payload.lab_items:
            tname = lv_item.test_name.value.strip()
            match = lab_dict.match(tname)
            _, num_val, _ = clean_ocr_numeric_value(lv_item.value.value)
            ref_str = lv_item.ref_range.value.strip()
            ref_low: float | None = None
            ref_high: float | None = None
            m_both = re.match(r"^\s*(\d+(?:\.\d+)?)\s*[-–—]\s*(\d+(?:\.\d+)?)\s*$", ref_str)
            if m_both:
                ref_low, ref_high = float(m_both.group(1)), float(m_both.group(2))

            db.add(
                LabValue(
                    user_id=user.id,
                    record_id=rec.id,
                    document_id=doc.id,
                    test_name=match.display_name or tname,
                    test_key=match.test_key,
                    value_numeric=num_val,
                    value_text=lv_item.value.value.strip(),
                    unit=lv_item.unit.value.strip(),
                    ref_low=ref_low,
                    ref_high=ref_high,
                    ref_text=lv_item.ref_range.text or ref_str,
                    flag=lv_item.flag if lv_item.flag in ("normal", "low", "high", "critical", "unknown") else "unknown",
                    measured_on=measured_on,
                    confidence=lv_item.value.confidence,
                    confirmed=True,
                    flagged=False,
                )
            )

    doc.doc_type = payload.doc_type
    doc.status = "confirmed"
    doc.failure_reason = None
    doc.processed_at = doc.processed_at or now

    record_audit(
        db,
        user_id=user.id,
        event_type="record_confirmed",
        actor_type="owner",
        actor_ref=user.id,
        request=request,
        details={"document_id": doc.id, "record_count": len(confirmed_records)},
        result="success",
    )
    db.commit()

    return DocumentConfirmResponse(
        records=confirmed_records,
        reminder_defaults=reminder_defaults,
        suggestions_created=suggestions_created,
    )


def prepare_retry_document(
    db: Session,
    *,
    user: User,
    document_id: str,
    payload: DocumentRetryRequest | None,
    request: Request,
) -> tuple[Document, bool, DocumentUploadResponse]:
    """Validate consent/quota and reset document to `processing` for OCR retry."""
    doc = get_owned_or_404(db, Document, document_id, user)
    if doc.status == "confirmed":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Confirmed documents cannot be retried.",
        )
    if not doc.original_retained:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Original file was deleted; cannot re-run OCR.",
        )

    use_hw = bool(payload.handwritten) if payload else doc.is_handwritten
    consent = bool(payload.handwriting_consent) if payload else False

    if use_hw and not consent and doc.handwriting_consent_at is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Handwriting consent is required before sending images to Google Cloud Vision.",
        )
    if use_hw:
        _enforce_handwriting_quota(db, user.id)
        if consent:
            doc.handwriting_consent_at = datetime.now(UTC)

    doc.is_handwritten = use_hw
    doc.ocr_method = "cloud_vision" if use_hw else "tesseract"
    doc.status = "processing"
    doc.failure_reason = None
    if use_hw and get_settings().ENABLE_HANDWRITING:
        record_audit(
            db,
            user_id=user.id,
            event_type="handwriting_sent",
            actor_type="owner",
            actor_ref=user.id,
            request=request,
            details={"page_count": doc.page_count},
            result="success",
        )
    db.commit()
    return doc, use_hw, DocumentUploadResponse(
        id=doc.id,
        status="processing",
        ocr_method=doc.ocr_method,
    )


def switch_document_to_manual(
    db: Session,
    user: User,
    document_id: str,
) -> DocumentDetailResponse:
    """Switch document to assisted manual entry and return an unflagged empty skeleton."""
    doc = get_owned_or_404(db, Document, document_id, user)
    if doc.status == "confirmed":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Confirmed documents cannot be switched to manual entry.",
        )
    db.execute(delete(LabValue).where(LabValue.document_id == doc.id))
    db.execute(delete(Record).where(Record.document_id == doc.id))

    doc.ocr_method = "manual"
    doc.status = "needs_review"
    doc.is_handwritten = False
    doc.failure_reason = None
    doc.quality_report = {"warnings": [], "header": {}, "item_hints": {}}
    db.commit()

    return DocumentDetailResponse(
        id=doc.id,
        status="needs_review",
        doc_type=doc.doc_type,
        page_count=doc.page_count,
        ocr_method="manual",
        is_handwritten=False,
        header=OcrHeader(
            record_date=_empty_ocr_field(flagged=False),
            doctor_name=_empty_ocr_field(flagged=False),
            clinic_name=_empty_ocr_field(flagged=False),
        ),
        items=[],
        lab_items=[],
        warnings=[],
    )


def remove_document_original(
    db: Session,
    user: User,
    document_id: str,
    *,
    request: Request,
) -> None:
    """Delete encrypted original file while preserving confirmed records."""
    doc = get_owned_or_404(db, Document, document_id, user)
    if doc.original_retained:
        delete_encrypted_document(doc.stored_path)
        doc.original_retained = False
        record_audit(
            db,
            user_id=user.id,
            event_type="document_original_deleted",
            actor_type="owner",
            actor_ref=user.id,
            request=request,
            details={"document_id": doc.id},
            result="success",
        )
        db.commit()


def remove_document_completely(
    db: Session,
    user: User,
    document_id: str,
    *,
    request: Request,
) -> None:
    """Delete document, encrypted original, records, lab values, and linked reminder plans."""
    doc = get_owned_or_404(db, Document, document_id, user)
    record_ids = list(db.scalars(select(Record.id).where(Record.document_id == doc.id)))
    if record_ids:
        db.execute(delete(ReminderPlan).where(ReminderPlan.record_id.in_(record_ids)))

    delete_encrypted_document(doc.stored_path)
    db.execute(delete(LabValue).where(LabValue.document_id == doc.id))
    db.execute(delete(Record).where(Record.document_id == doc.id))
    db.delete(doc)

    record_audit(
        db,
        user_id=user.id,
        event_type="record_deleted",
        actor_type="owner",
        actor_ref=user.id,
        request=request,
        details={"document_id": document_id},
        result="success",
    )
    db.commit()
