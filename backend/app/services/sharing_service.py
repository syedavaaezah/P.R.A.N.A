"""Doctor sharing service (create, list, revoke, and public scoped share view)."""

from collections import defaultdict
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, Request, status
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.document import Document, LabValue, Record
from app.models.emergency import ShareLink
from app.models.user import User
from app.schemas.records_labs import LabSeriesPoint, RecordItem
from app.schemas.sharing import (
    PublicShareLabSeries,
    PublicShareResponse,
    ShareCreateRequest,
    ShareCreateResponse,
    ShareListItem,
)
from app.security import generate_opaque_token, hash_token
from app.services.audit_service import record_audit
from app.services.emergency_service import (
    _compute_age,
    _ensure_utc_iso,
    _split_first_and_initial,
)


def _compute_share_status(share: ShareLink, now: datetime) -> str:
    if share.revoked:
        return "revoked"
    expires_at = share.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    if expires_at <= now:
        return "expired"
    return "active"


def create_share_link(
    db: Session,
    user: User,
    payload: ShareCreateRequest,
    request: Request,
) -> ShareCreateResponse:
    """Create a scoped, expiring doctor share link for confirmed owner records."""
    unique_ids = list(dict.fromkeys(payload.record_ids))
    if not unique_ids:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="At least one record_id is required",
        )

    records = db.scalars(
        select(Record).where(
            Record.id.in_(unique_ids),
            Record.user_id == user.id,
            Record.confirmed.is_(True),
        )
    ).all()
    if len(records) != len(unique_ids):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="One or more confirmed records were not found",
        )

    now = datetime.now(UTC)
    expires_at = now + timedelta(hours=payload.expires_in_hours)
    raw_token = generate_opaque_token()

    share = ShareLink(
        user_id=user.id,
        token_hash=hash_token(raw_token),
        label=payload.label.strip(),
        record_ids=unique_ids,
        expires_at=expires_at,
        revoked=False,
        view_count=0,
        created_at=now,
    )
    db.add(share)
    db.flush()

    record_audit(
        db,
        user_id=user.id,
        event_type="share_created",
        actor_type="owner",
        actor_ref=user.id,
        request=request,
        result="success",
        details={"share_id": share.id, "record_count": len(unique_ids)},
    )
    db.commit()

    base_url = get_settings().PUBLIC_BASE_URL.rstrip("/")
    return ShareCreateResponse(id=share.id, url=f"{base_url}/s/{raw_token}")


def list_share_links(db: Session, user: User) -> list[ShareListItem]:
    """List owner's share links with derived active/expired/revoked status."""
    now = datetime.now(UTC)
    shares = db.scalars(
        select(ShareLink)
        .where(ShareLink.user_id == user.id)
        .order_by(desc(ShareLink.created_at))
    ).all()

    return [
        ShareListItem(
            id=share.id,
            label=share.label,
            record_count=len(share.record_ids or []),
            created_at=_ensure_utc_iso(share.created_at),
            expires_at=_ensure_utc_iso(share.expires_at),
            view_count=share.view_count,
            status=_compute_share_status(share, now),
        )
        for share in shares
    ]


def revoke_share_link(
    db: Session,
    user: User,
    share_id: str,
    request: Request,
) -> None:
    """Revoke an owned share link immediately."""
    share = db.scalar(
        select(ShareLink).where(
            ShareLink.id == share_id,
            ShareLink.user_id == user.id,
        )
    )
    if share is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Share link not found",
        )

    now = datetime.now(UTC)
    if not share.revoked:
        share.revoked = True
        share.revoked_at = now
        record_audit(
            db,
            user_id=user.id,
            event_type="share_revoked",
            actor_type="owner",
            actor_ref=user.id,
            request=request,
            result="success",
            details={"share_id": share.id},
        )
        db.commit()


def get_public_share_by_token(
    db: Session,
    raw_token: str,
    request: Request,
) -> PublicShareResponse | None:
    """Resolve an active, unrevoked, unexpired share link and return scoped records."""
    now = datetime.now(UTC)
    share = db.scalar(
        select(ShareLink).where(ShareLink.token_hash == hash_token(raw_token))
    )
    if share is None:
        return None
    if _compute_share_status(share, now) != "active":
        record_audit(
            db,
            user_id=share.user_id,
            event_type="share_denied",
            actor_type="doctor_link",
            actor_ref=share.id,
            request=request,
            result="denied",
            details={"share_id": share.id, "reason": "revoked_or_expired"},
        )
        db.commit()
        return None

    user = db.scalar(select(User).where(User.id == share.user_id, User.is_active.is_(True)))
    if user is None:
        return None

    scoped_ids = list(share.record_ids or [])
    records: list[Record] = []
    if scoped_ids:
        records = list(
            db.scalars(
                select(Record).where(
                    Record.id.in_(scoped_ids),
                    Record.user_id == user.id,
                    Record.confirmed.is_(True),
                )
            ).all()
        )

    doc_ids = {r.document_id for r in records}
    doc_retained_map: dict[str, bool] = {}
    if doc_ids:
        docs = db.scalars(select(Document).where(Document.id.in_(doc_ids))).all()
        doc_retained_map = {d.id: d.original_retained for d in docs}

    record_items = [
        RecordItem(
            id=r.id,
            document_id=r.document_id,
            record_type=r.record_type,
            record_date=r.record_date.isoformat() if r.record_date else None,
            doctor_name=r.doctor_name,
            clinic_name=r.clinic_name,
            fields=r.fields or {},
            confirmed=r.confirmed,
            edited_by_user=r.edited_by_user,
            original_retained=doc_retained_map.get(r.document_id, True),
        )
        for r in records
    ]

    lab_series: list[PublicShareLabSeries] = []
    if scoped_ids:
        labs = db.scalars(
            select(LabValue)
            .where(
                LabValue.record_id.in_(scoped_ids),
                LabValue.user_id == user.id,
                LabValue.confirmed.is_(True),
            )
            .order_by(LabValue.measured_on.asc())
        ).all()
        grouped: dict[str, list[LabValue]] = defaultdict(list)
        for lv in labs:
            if lv.value_numeric is None:
                continue
            key = lv.test_key or lv.test_name.strip().lower()
            grouped[key].append(lv)

        for key, items in grouped.items():
            latest = items[-1]
            lab_series.append(
                PublicShareLabSeries(
                    test_key=key,
                    display_name=latest.test_name,
                    unit=latest.unit,
                    ref_low=latest.ref_low,
                    ref_high=latest.ref_high,
                    points=[
                        LabSeriesPoint(
                            date=lv.measured_on.isoformat(),
                            value=float(lv.value_numeric),
                            flag=lv.flag,
                            document_id=lv.document_id,
                        )
                        for lv in items
                        if lv.value_numeric is not None
                    ],
                )
            )

    share.view_count += 1
    share.last_viewed_at = now

    record_audit(
        db,
        user_id=user.id,
        event_type="share_viewed",
        actor_type="doctor_link",
        actor_ref=share.id,
        request=request,
        result="success",
        details={"share_id": share.id},
    )
    db.commit()

    first_name, _ = _split_first_and_initial(user.full_name)
    return PublicShareResponse(
        first_name=first_name,
        age=_compute_age(user),
        expires_at=_ensure_utc_iso(share.expires_at),
        records=record_items,
        lab_series=lab_series,
    )
