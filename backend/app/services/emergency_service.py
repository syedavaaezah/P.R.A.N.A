"""Emergency profile, contacts, QR token lifecycle, and public emergency view service."""

import base64
import io
from datetime import UTC, datetime

import qrcode
from fastapi import HTTPException, Request, status
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.deps import get_owned_or_404, list_owned
from app.models.emergency import EmergencyContact, EmergencyProfile, QrToken
from app.models.user import User
from app.schemas.common import (
    EmergencyConditionItem,
    EmergencyGuidanceItem,
    EmergencyHeadline,
    EmergencyMedicationItem,
    EmergencyNumbers,
    PublicEmergencyContact,
    PublicEmergencyResponse,
)
from app.schemas.emergency import (
    EmergencyContactIn,
    EmergencyContactOut,
    EmergencyProfilePayload,
    QrRotateResponse,
    QrStatusResponse,
)
from app.security import decrypt_token, encrypt_token, generate_opaque_token, hash_token
from app.services.audit_service import record_audit
from app.services.guidance_service import get_guidance_entry

BLOOD_GROUP_NOTE = "Patient-reported. Not for transfusion decisions."


def _ensure_utc_iso(dt: datetime) -> str:
    """Format a datetime as an ISO-8601 UTC string."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _compute_age(user: User) -> int:
    """Compute integer age from date_of_birth."""
    today = datetime.now(UTC).date()
    dob = user.date_of_birth
    return today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))


def _split_first_and_initial(full_name: str) -> tuple[str, str]:
    """Return (first_name, surname_initial) without ever exposing full surname."""
    parts = [p for p in full_name.strip().split() if p]
    if not parts:
        return "Patient", ""
    if len(parts) == 1:
        return parts[0], ""
    return parts[0], parts[-1][0].upper()


def generate_qr_png_base64(url: str) -> str:
    """Render a QR code PNG for url and return base64-encoded bytes."""
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=8,
        border=2,
    )
    qr.add_data(url)
    qr.make(fit=True)
    img = qr.make_image(fill_color="black", back_color="white")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def build_qr_url(raw_token: str) -> str:
    """Build the public emergency URL encoded inside the QR."""
    base = get_settings().PUBLIC_BASE_URL.rstrip("/")
    return f"{base}/e/{raw_token}"


def get_emergency_profile(db: Session, user: User) -> EmergencyProfilePayload:
    """Return owner's EmergencyProfile or 404 if not yet configured."""
    profile = db.scalar(
        select(EmergencyProfile).where(EmergencyProfile.user_id == user.id)
    )
    if profile is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    return EmergencyProfilePayload(
        blood_group=profile.blood_group,  # type: ignore[arg-type]
        allergies=list(profile.allergies),
        conditions=[EmergencyConditionItem.model_validate(c) for c in profile.conditions],
        headline_condition_key=profile.headline_condition_key,
        critical_medications=[
            EmergencyMedicationItem.model_validate(m) for m in profile.critical_medications
        ],
        notes=profile.notes,
        notify_on_scan=profile.notify_on_scan,
        profile_updated_at=_ensure_utc_iso(profile.profile_updated_at),
    )


def upsert_emergency_profile(
    db: Session,
    user: User,
    payload: EmergencyProfilePayload,
    request: Request,
) -> EmergencyProfilePayload:
    """Validate and upsert owner's EmergencyProfile, recording profile_updated audit."""
    for item in payload.allergies:
        if len(item) > 60:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Allergy items must be at most 60 characters",
            )
    for cond in payload.conditions:
        if len(cond.label) > 60:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Condition labels must be at most 60 characters",
            )

    if payload.headline_condition_key is not None:
        valid_keys = {c.guidance_key for c in payload.conditions if c.guidance_key}
        if payload.headline_condition_key not in valid_keys:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="headline_condition_key must match one of the conditions' guidance_key values",
            )

    now = datetime.now(UTC)
    profile = db.scalar(
        select(EmergencyProfile).where(EmergencyProfile.user_id == user.id)
    )
    conditions_json = [c.model_dump() for c in payload.conditions]
    meds_json = [m.model_dump() for m in payload.critical_medications]

    if profile is None:
        profile = EmergencyProfile(
            user_id=user.id,
            blood_group=payload.blood_group,
            allergies=payload.allergies,
            conditions=conditions_json,
            headline_condition_key=payload.headline_condition_key,
            critical_medications=meds_json,
            notes=payload.notes,
            notify_on_scan=payload.notify_on_scan,
            profile_updated_at=now,
        )
        db.add(profile)
    else:
        profile.blood_group = payload.blood_group
        profile.allergies = payload.allergies
        profile.conditions = conditions_json
        profile.headline_condition_key = payload.headline_condition_key
        profile.critical_medications = meds_json
        profile.notes = payload.notes
        profile.notify_on_scan = payload.notify_on_scan
        profile.profile_updated_at = now

    record_audit(
        db,
        user_id=user.id,
        event_type="profile_updated",
        actor_type="owner",
        actor_ref=user.id,
        request=request,
        result="success",
    )
    db.commit()
    db.refresh(profile)
    return get_emergency_profile(db, user)


def list_emergency_contacts(db: Session, user: User) -> list[EmergencyContactOut]:
    """List owner's emergency contacts ordered by position."""
    rows = list(
        db.scalars(
            list_owned(db, EmergencyContact, user).order_by(EmergencyContact.position.asc())
        )
    )
    return [
        EmergencyContactOut(
            id=row.id,
            name=row.name,
            relation=row.relation,
            email=row.email,
            phone=row.phone,
            telegram_chat_id=row.telegram_chat_id,
            position=row.position,
        )
        for row in rows
    ]


def create_emergency_contact(
    db: Session,
    user: User,
    payload: EmergencyContactIn,
    request: Request,
) -> EmergencyContactOut:
    """Add an emergency contact (max 2 per user; 409 on 3rd)."""
    existing_count = len(list(db.scalars(list_owned(db, EmergencyContact, user))))
    if existing_count >= 2:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Maximum of 2 emergency contacts allowed",
        )

    contact = EmergencyContact(
        user_id=user.id,
        name=payload.name,
        relation=payload.relation,
        email=str(payload.email),
        phone=payload.phone,
        telegram_chat_id=payload.telegram_chat_id,
        position=payload.position,
    )
    db.add(contact)
    db.flush()

    record_audit(
        db,
        user_id=user.id,
        event_type="contact_changed",
        actor_type="owner",
        actor_ref=user.id,
        request=request,
        details={"action": "created", "contact_id": contact.id},
        result="success",
    )
    db.commit()
    db.refresh(contact)
    return EmergencyContactOut(
        id=contact.id,
        name=contact.name,
        relation=contact.relation,
        email=contact.email,
        phone=contact.phone,
        telegram_chat_id=contact.telegram_chat_id,
        position=contact.position,
    )


def update_emergency_contact(
    db: Session,
    user: User,
    contact_id: str,
    payload: EmergencyContactIn,
    request: Request,
) -> EmergencyContactOut:
    """Update an owned emergency contact (404 if foreign)."""
    contact = get_owned_or_404(db, EmergencyContact, contact_id, user)
    contact.name = payload.name
    contact.relation = payload.relation
    contact.email = str(payload.email)
    contact.phone = payload.phone
    contact.telegram_chat_id = payload.telegram_chat_id
    contact.position = payload.position

    record_audit(
        db,
        user_id=user.id,
        event_type="contact_changed",
        actor_type="owner",
        actor_ref=user.id,
        request=request,
        details={"action": "updated", "contact_id": contact.id},
        result="success",
    )
    db.commit()
    db.refresh(contact)
    return EmergencyContactOut(
        id=contact.id,
        name=contact.name,
        relation=contact.relation,
        email=contact.email,
        phone=contact.phone,
        telegram_chat_id=contact.telegram_chat_id,
        position=contact.position,
    )


def delete_emergency_contact(
    db: Session,
    user: User,
    contact_id: str,
    request: Request,
) -> None:
    """Delete an owned emergency contact (404 if foreign)."""
    contact = get_owned_or_404(db, EmergencyContact, contact_id, user)
    db.delete(contact)
    record_audit(
        db,
        user_id=user.id,
        event_type="contact_changed",
        actor_type="owner",
        actor_ref=user.id,
        request=request,
        details={"action": "deleted", "contact_id": contact_id},
        result="success",
    )
    db.commit()


def _qr_row_to_status(qr: QrToken) -> QrStatusResponse:
    """Decrypt stored QR token and render QrStatusResponse."""
    if not qr.token_encrypted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    raw_token = decrypt_token(qr.token_encrypted)
    url = build_qr_url(raw_token)
    return QrStatusResponse(
        active=qr.is_active,
        created_at=_ensure_utc_iso(qr.created_at),
        last_scanned_at=_ensure_utc_iso(qr.last_scanned_at) if qr.last_scanned_at else None,
        scan_count=qr.scan_count,
        url=url,
        qr_png_base64=generate_qr_png_base64(url),
    )


def get_active_qr(
    db: Session,
    user: User,
    *,
    download: int | None,
    request: Request,
) -> QrStatusResponse:
    """Fetch the owner's active QR token; audit qr_downloaded when download=1."""
    qr = db.scalar(
        select(QrToken).where(QrToken.user_id == user.id, QrToken.is_active.is_(True))
    )
    if qr is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    response = _qr_row_to_status(qr)
    if download == 1:
        record_audit(
            db,
            user_id=user.id,
            event_type="qr_downloaded",
            actor_type="owner",
            actor_ref=user.id,
            request=request,
            result="success",
        )
        db.commit()
    return response


def create_qr_if_missing(
    db: Session,
    user: User,
    request: Request,
) -> QrStatusResponse:
    """Create a new active QR token if none exists; otherwise return the existing active QR."""
    existing = db.scalar(
        select(QrToken).where(QrToken.user_id == user.id, QrToken.is_active.is_(True))
    )
    if existing is not None:
        return _qr_row_to_status(existing)

    raw_token = generate_opaque_token()
    qr = QrToken(
        user_id=user.id,
        token_hash=hash_token(raw_token),
        token_encrypted=encrypt_token(raw_token),
        is_active=True,
    )
    try:
        db.add(qr)
        db.flush()
        record_audit(
            db,
            user_id=user.id,
            event_type="qr_generated",
            actor_type="owner",
            actor_ref=user.id,
            request=request,
            result="success",
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        winner = db.scalar(
            select(QrToken).where(QrToken.user_id == user.id, QrToken.is_active.is_(True))
        )
        if winner is not None:
            return _qr_row_to_status(winner)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="QR token conflict; please retry",
        ) from exc

    db.refresh(qr)
    return _qr_row_to_status(qr)


def rotate_qr(
    db: Session,
    user: User,
    request: Request,
) -> QrRotateResponse:
    """Deactivate old active QR tokens (deleting token_encrypted) and issue a new one."""
    raw_token = generate_opaque_token()
    encrypted = encrypt_token(raw_token)
    token_hash = hash_token(raw_token)

    for attempt in range(2):
        now = datetime.now(UTC)
        db.execute(
            update(QrToken)
            .where(QrToken.user_id == user.id, QrToken.is_active.is_(True))
            .values(is_active=False, rotated_at=now, token_encrypted=None)
        )
        new_qr = QrToken(
            user_id=user.id,
            token_hash=token_hash,
            token_encrypted=encrypted,
            is_active=True,
        )
        try:
            db.add(new_qr)
            db.flush()
            record_audit(
                db,
                user_id=user.id,
                event_type="qr_rotated",
                actor_type="owner",
                actor_ref=user.id,
                request=request,
                result="success",
            )
            db.commit()
            url = build_qr_url(raw_token)
            return QrRotateResponse(url=url, qr_png_base64=generate_qr_png_base64(url))
        except IntegrityError as exc:
            db.rollback()
            if attempt == 1:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="QR rotation conflict; please retry",
                ) from exc

    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail="QR rotation conflict; please retry",
    )


def build_public_emergency_response(db: Session, user: User) -> PublicEmergencyResponse:
    """Single fixed serializer for both /public/emergency/{token} and /emergency/preview."""
    first_name, surname_initial = _split_first_and_initial(user.full_name)
    age = _compute_age(user)

    profile = db.scalar(
        select(EmergencyProfile).where(EmergencyProfile.user_id == user.id)
    )
    contacts = list(
        db.scalars(
            select(EmergencyContact)
            .where(EmergencyContact.user_id == user.id)
            .order_by(EmergencyContact.position.asc())
        )
    )

    blood_group = profile.blood_group if profile else "unknown"
    allergies = list(profile.allergies) if profile else []
    conditions = (
        [EmergencyConditionItem.model_validate(c) for c in profile.conditions]
        if profile
        else []
    )
    medications = (
        [EmergencyMedicationItem.model_validate(m) for m in profile.critical_medications[:8]]
        if profile
        else []
    )
    notes = profile.notes if profile else ""
    updated_at = (
        _ensure_utc_iso(profile.profile_updated_at)
        if profile
        else _ensure_utc_iso(user.created_at)
    )

    headline: EmergencyHeadline | None = None
    if profile and profile.headline_condition_key:
        entry = get_guidance_entry(profile.headline_condition_key)
        if entry is not None:
            headline_text, guidance_item = entry
            headline = EmergencyHeadline(
                key=profile.headline_condition_key,
                title=guidance_item.display_name.upper(),
                text=headline_text,
            )

    guidance_items: list[EmergencyGuidanceItem] = []
    seen_keys: set[str] = set()
    for cond in conditions:
        if cond.guidance_key and cond.guidance_key not in seen_keys:
            entry = get_guidance_entry(cond.guidance_key)
            if entry is not None:
                _, guidance_item = entry
                guidance_items.append(guidance_item)
                seen_keys.add(cond.guidance_key)

    public_contacts = [
        PublicEmergencyContact(
            name=c.name,
            relation=c.relation,
            phone=c.phone or "",
        )
        for c in contacts
    ]

    return PublicEmergencyResponse(
        first_name=first_name,
        surname_initial=surname_initial,
        age=age,
        blood_group=blood_group,
        blood_group_note=BLOOD_GROUP_NOTE,
        headline=headline,
        allergies=allergies,
        conditions=conditions,
        medications=medications,
        guidance=guidance_items,
        contacts=public_contacts,
        notes=notes,
        emergency_numbers=EmergencyNumbers(general="112", ambulance="108"),
        updated_at=updated_at,
        entered_by="patient",
    )


def get_public_emergency_by_token(
    db: Session,
    raw_token: str,
    request: Request,
) -> PublicEmergencyResponse | None:
    """Resolve active QR token, audit emergency_viewed in same transaction, and serialize."""
    qr = db.scalar(
        select(QrToken).where(
            QrToken.token_hash == hash_token(raw_token),
            QrToken.is_active.is_(True),
            QrToken.rotated_at.is_(None),
        )
    )
    if qr is None:
        return None

    user = db.scalar(
        select(User).where(User.id == qr.user_id, User.is_active.is_(True))
    )
    if user is None:
        return None

    now = datetime.now(UTC)
    qr.last_scanned_at = now
    qr.scan_count += 1

    record_audit(
        db,
        user_id=user.id,
        event_type="emergency_viewed",
        actor_type="public_qr",
        actor_ref=qr.id,
        request=request,
        result="success",
    )
    response = build_public_emergency_response(db, user)
    db.commit()
    return response
