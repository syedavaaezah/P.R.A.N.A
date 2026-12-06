"""Emergency scan alert, retry, test-alert, and 10-minute cooldown service."""

from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, Request, status
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import new_uuid
from app.models.emergency import AlertEvent, EmergencyContact, EmergencyProfile, QrToken
from app.models.user import User
from app.notifiers.base import AlertNotifier, NotificationResult
from app.notifiers.email_smtp import EmailSmtpNotifier
from app.notifiers.telegram import TelegramNotifier
from app.schemas.emergency import ScanAlertResponse, TestAlertResponse
from app.security import hash_token
from app.services.audit_service import record_audit
from app.services.emergency_service import _ensure_utc_iso, _split_first_and_initial

_email_notifier: AlertNotifier = EmailSmtpNotifier()
_telegram_notifier: AlertNotifier = TelegramNotifier()


def _resolve_active_qr_and_user(db: Session, raw_token: str) -> tuple[QrToken, User] | None:
    qr = db.scalar(
        select(QrToken).where(
            QrToken.token_hash == hash_token(raw_token),
            QrToken.is_active.is_(True),
            QrToken.rotated_at.is_(None),
        )
    )
    if qr is None:
        return None
    user = db.scalar(select(User).where(User.id == qr.user_id, User.is_active.is_(True)))
    if user is None:
        return None
    return qr, user


def _build_alert_message(user: User, scanned_at: datetime, *, is_test: bool) -> tuple[str, str]:
    first_name, surname_initial = _split_first_and_initial(user.full_name)
    patient_label = f"{first_name} {surname_initial}." if surname_initial else first_name
    ts = _ensure_utc_iso(scanned_at)

    if is_test:
        subject = f"[PRANA Test Alert] Emergency alert check for {patient_label}"
        body = (
            f"This is a test emergency alert for {patient_label} triggered at {ts}.\n\n"
            "No action is needed. This confirms your contact details are configured to receive "
            "PRANA Emergency QR scan alerts.\n\n"
            "Note: PRANA never collects or shares GPS location or device tracking data."
        )
        return subject, body

    subject = f"PRANA Emergency Alert: {patient_label}'s Emergency QR was scanned"
    body = (
        f"{patient_label}'s PRANA Emergency QR code was scanned at {ts}.\n\n"
        "Please try calling them immediately. If they do not respond or need urgent help, "
        "contact emergency services (108 ambulance / 112 national emergency).\n\n"
        "Note: PRANA never collects or shares GPS location or device tracking data."
    )
    return subject, body


def _dispatch_to_contacts(
    contacts: list[EmergencyContact],
    subject: str,
    body: str,
) -> tuple[str, list[dict[str, object]]]:
    results: list[NotificationResult] = []
    settings = get_settings()

    for contact in contacts:
        email_res = _email_notifier.send(contact.email, subject, body)
        results.append(email_res)
        if settings.TELEGRAM_BOT_TOKEN and contact.telegram_chat_id:
            tg_res = _telegram_notifier.send(contact.telegram_chat_id, subject, body)
            results.append(tg_res)

    ok_count = sum(1 for r in results if r.ok)
    if ok_count == len(results) and ok_count > 0:
        status_str = "sent"
    elif ok_count > 0:
        status_str = "partial"
    else:
        status_str = "failed"
    return status_str, [r.to_dict() for r in results]


def _within_cooldown(db: Session, user_id: str, now: datetime) -> bool:
    settings = get_settings()
    cutoff = now - timedelta(minutes=settings.ALERT_COOLDOWN_MINUTES)
    recent = db.scalar(
        select(AlertEvent)
        .where(
            AlertEvent.user_id == user_id,
            AlertEvent.kind == "scan",
            AlertEvent.status.in_(("sent", "partial")),
        )
        .order_by(desc(AlertEvent.created_at))
        .limit(1)
    )
    if recent is None:
        return False
    created_at = recent.created_at
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=UTC)
    return created_at >= cutoff


def trigger_scan_alert(
    db: Session,
    raw_token: str,
    request: Request,
    *,
    is_retry: bool = False,
) -> ScanAlertResponse | None:
    """Trigger or retry an emergency scan alert for an active QR token."""
    resolved = _resolve_active_qr_and_user(db, raw_token)
    if resolved is None:
        return None
    qr, user = resolved
    now = datetime.now(UTC)

    if is_retry:
        latest = db.scalar(
            select(AlertEvent)
            .where(
                AlertEvent.qr_token_id == qr.id,
                AlertEvent.kind == "scan",
            )
            .order_by(desc(AlertEvent.created_at))
            .limit(1)
        )
        if latest is None or latest.status != "failed":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Alert retry is not available",
            )

        retry_cutoff = now - timedelta(hours=1)
        recent_failures = db.scalars(
            select(AlertEvent).where(
                AlertEvent.qr_token_id == qr.id,
                AlertEvent.kind == "scan",
                AlertEvent.status == "failed",
                AlertEvent.created_at >= retry_cutoff,
            )
        ).all()
        if len(recent_failures) >= 3:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Alert retry limit reached",
            )

    profile = db.scalar(select(EmergencyProfile).where(EmergencyProfile.user_id == user.id))
    notify_on_scan = profile.notify_on_scan if profile is not None else True

    if not notify_on_scan:
        event = AlertEvent(
            user_id=user.id,
            qr_token_id=qr.id,
            kind="scan",
            status="disabled",
            per_channel_results=[],
            created_at=now,
        )
        db.add(event)
        db.flush()
        record_audit(
            db,
            user_id=user.id,
            event_type="emergency_scan_alert",
            actor_type="public_qr",
            actor_ref=qr.id,
            request=request,
            result="success",
            details={"kind": "scan", "status": "disabled", "retry": is_retry},
        )
        db.commit()
        return ScanAlertResponse(
            alert_event_id=event.id,
            status="disabled",
            notified_at=_ensure_utc_iso(now),
            contact_count=0,
        )

    contacts = list(
        db.scalars(
            select(EmergencyContact)
            .where(EmergencyContact.user_id == user.id)
            .order_by(EmergencyContact.position.asc())
        ).all()
    )
    if not contacts:
        event = AlertEvent(
            user_id=user.id,
            qr_token_id=qr.id,
            kind="scan",
            status="no_contacts",
            per_channel_results=[],
            created_at=now,
        )
        db.add(event)
        db.flush()
        record_audit(
            db,
            user_id=user.id,
            event_type="emergency_scan_alert",
            actor_type="public_qr",
            actor_ref=qr.id,
            request=request,
            result="success",
            details={"kind": "scan", "status": "no_contacts", "retry": is_retry},
        )
        db.commit()
        return ScanAlertResponse(
            alert_event_id=event.id,
            status="no_contacts",
            notified_at=_ensure_utc_iso(now),
            contact_count=0,
        )

    if not is_retry and _within_cooldown(db, user.id, now):
        event = AlertEvent(
            user_id=user.id,
            qr_token_id=qr.id,
            kind="scan",
            status="suppressed_cooldown",
            per_channel_results=[],
            created_at=now,
        )
        db.add(event)
        db.flush()
        record_audit(
            db,
            user_id=user.id,
            event_type="emergency_scan_alert",
            actor_type="public_qr",
            actor_ref=qr.id,
            request=request,
            result="success",
            details={"kind": "scan", "status": "suppressed_cooldown", "contact_count": len(contacts)},
        )
        db.commit()
        return ScanAlertResponse(
            alert_event_id=event.id,
            status="cooldown",
            notified_at=_ensure_utc_iso(now),
            contact_count=len(contacts),
        )

    subject, body = _build_alert_message(user, now, is_test=False)
    status_str, per_channel = _dispatch_to_contacts(contacts, subject, body)

    event = AlertEvent(
        user_id=user.id,
        qr_token_id=qr.id,
        kind="scan",
        status=status_str,
        per_channel_results=per_channel,
        created_at=now,
    )
    db.add(event)
    db.flush()
    record_audit(
        db,
        user_id=user.id,
        event_type="emergency_scan_alert",
        actor_type="public_qr",
        actor_ref=qr.id,
        request=request,
        result="error" if status_str == "failed" else "success",
        details={"kind": "scan", "status": status_str, "retry": is_retry, "contact_count": len(contacts)},
    )
    db.commit()

    return ScanAlertResponse(
        alert_event_id=event.id,
        status=status_str,
        notified_at=_ensure_utc_iso(now),
        contact_count=len(contacts),
    )


def send_test_alert(db: Session, user: User, request: Request) -> TestAlertResponse:
    """Send a test alert to the authenticated owner's configured emergency contacts."""
    now = datetime.now(UTC)
    contacts = list(
        db.scalars(
            select(EmergencyContact)
            .where(EmergencyContact.user_id == user.id)
            .order_by(EmergencyContact.position.asc())
        ).all()
    )
    qr = db.scalar(
        select(QrToken)
        .where(QrToken.user_id == user.id)
        .order_by(QrToken.is_active.desc(), QrToken.created_at.desc())
        .limit(1)
    )

    if not contacts:
        event_id = new_uuid()
        if qr is not None:
            event = AlertEvent(
                user_id=user.id,
                qr_token_id=qr.id,
                kind="test",
                status="no_contacts",
                per_channel_results=[],
                created_at=now,
            )
            db.add(event)
            db.flush()
            event_id = event.id
        record_audit(
            db,
            user_id=user.id,
            event_type="emergency_scan_alert",
            actor_type="owner",
            actor_ref=user.id,
            request=request,
            result="success",
            details={"kind": "test", "status": "no_contacts"},
        )
        db.commit()
        return TestAlertResponse(
            alert_event_id=event_id,
            status="no_contacts",
            contact_count=0,
        )

    subject, body = _build_alert_message(user, now, is_test=True)
    status_str, per_channel = _dispatch_to_contacts(contacts, subject, body)

    event_id = new_uuid()
    if qr is not None:
        event = AlertEvent(
            user_id=user.id,
            qr_token_id=qr.id,
            kind="test",
            status=status_str,
            per_channel_results=per_channel,
            created_at=now,
        )
        db.add(event)
        db.flush()
        event_id = event.id

    record_audit(
        db,
        user_id=user.id,
        event_type="emergency_scan_alert",
        actor_type="owner",
        actor_ref=user.id,
        request=request,
        result="error" if status_str == "failed" else "success",
        details={"kind": "test", "status": status_str, "contact_count": len(contacts)},
    )
    db.commit()
    return TestAlertResponse(
        alert_event_id=event_id,
        status=status_str,
        contact_count=len(contacts),
    )
