"""Query and CSV export service for the owner's append-only audit history."""

import csv
import io
import json
from datetime import UTC, date, datetime, time

from fastapi import HTTPException, status
from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session

from app.deps import list_owned
from app.models.audit import AuditLog
from app.models.user import User
from app.schemas.audit import AuditLogItem
from app.schemas.common import PaginatedResponse

ACTOR_LABELS: dict[str, str] = {
    "owner": "Owner",
    "public_qr": "Emergency QR scan",
    "doctor_link": "Doctor share link",
    "system": "System",
}

_FORMULA_PREFIXES = ("=", "+", "-", "@")


def _ensure_utc_iso(dt: datetime) -> str:
    """Format a datetime as an ISO-8601 UTC string."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_date_bound(raw_value: str, *, is_end: bool) -> datetime:
    """Parse an ISO date (YYYY-MM-DD) or ISO datetime into a UTC datetime."""
    cleaned = raw_value.strip()
    if not cleaned:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Date filter must not be blank",
        )

    # Date-only format: YYYY-MM-DD
    if len(cleaned) == 10:
        try:
            parsed_date = date.fromisoformat(cleaned)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Invalid date format: {raw_value}",
            ) from exc
        bound_time = time.max if is_end else time.min
        return datetime.combine(parsed_date, bound_time, tzinfo=UTC)

    try:
        parsed_dt = datetime.fromisoformat(cleaned)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Invalid datetime format: {raw_value}",
        ) from exc

    if parsed_dt.tzinfo is None:
        parsed_dt = parsed_dt.replace(tzinfo=UTC)
    return parsed_dt.astimezone(UTC)


def _build_filtered_audit_query(
    db: Session,
    current_user: User,
    *,
    event_type: str | None,
    from_date: str | None,
    to_date: str | None,
) -> Select[tuple[AuditLog]]:
    """Build a user-isolated, filtered, newest-first AuditLog query."""
    from_dt = _parse_date_bound(from_date, is_end=False) if from_date is not None else None
    to_dt = _parse_date_bound(to_date, is_end=True) if to_date is not None else None

    if from_dt is not None and to_dt is not None and from_dt > to_dt:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="'from' date must not be after 'to' date",
        )

    stmt = list_owned(db, AuditLog, current_user)
    if event_type:
        stmt = stmt.where(AuditLog.event_type == event_type)
    if from_dt is not None:
        stmt = stmt.where(AuditLog.created_at >= from_dt)
    if to_dt is not None:
        stmt = stmt.where(AuditLog.created_at <= to_dt)

    return stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc())


def _to_audit_item(row: AuditLog) -> AuditLogItem:
    """Map an AuditLog ORM row to AuditLogItem."""
    return AuditLogItem(
        id=row.id,
        created_at=_ensure_utc_iso(row.created_at),
        event_type=row.event_type,
        actor_type=row.actor_type,
        actor_label=ACTOR_LABELS.get(row.actor_type, row.actor_type),
        details=dict(row.details) if row.details else {},
        ip_prefix=row.ip_prefix,
        result=row.result,
    )


def list_audit_history(
    db: Session,
    current_user: User,
    *,
    event_type: str | None,
    from_date: str | None,
    to_date: str | None,
    page: int,
    page_size: int,
) -> PaginatedResponse[AuditLogItem]:
    """Return paginated audit log items for current_user."""
    filtered_stmt = _build_filtered_audit_query(
        db,
        current_user,
        event_type=event_type,
        from_date=from_date,
        to_date=to_date,
    )
    total = db.scalar(select(func.count()).select_from(filtered_stmt.subquery())) or 0
    rows = list(
        db.scalars(filtered_stmt.offset((page - 1) * page_size).limit(page_size))
    )
    return PaginatedResponse[AuditLogItem](
        items=[_to_audit_item(row) for row in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


def escape_csv_cell(value: str) -> str:
    """Prefix cells starting with =, +, -, or @ with a single quote to prevent formula injection."""
    if value and value[0] in _FORMULA_PREFIXES:
        return f"'{value}"
    return value


def export_audit_history_csv(
    db: Session,
    current_user: User,
    *,
    event_type: str | None,
    from_date: str | None,
    to_date: str | None,
) -> str:
    """Export all matching audit log entries for current_user as an escaped CSV string."""
    filtered_stmt = _build_filtered_audit_query(
        db,
        current_user,
        event_type=event_type,
        from_date=from_date,
        to_date=to_date,
    )
    rows = list(db.scalars(filtered_stmt))

    buf = io.StringIO(newline="")
    writer = csv.writer(buf)
    writer.writerow(
        [
            "id",
            "created_at",
            "event_type",
            "actor_type",
            "actor_label",
            "ip_prefix",
            "result",
            "details",
        ]
    )
    for row in rows:
        item = _to_audit_item(row)
        details_json = json.dumps(item.details, sort_keys=True) if item.details else "{}"
        writer.writerow(
            [
                escape_csv_cell(item.id),
                escape_csv_cell(item.created_at),
                escape_csv_cell(item.event_type),
                escape_csv_cell(item.actor_type),
                escape_csv_cell(item.actor_label),
                escape_csv_cell(item.ip_prefix),
                escape_csv_cell(item.result),
                escape_csv_cell(details_json),
            ]
        )
    return buf.getvalue()
