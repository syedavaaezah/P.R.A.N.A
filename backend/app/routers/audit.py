"""Audit history router matching spec 04_API.md."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db
from app.models.user import User
from app.schemas.audit import AuditLogItem
from app.schemas.common import PaginatedResponse
from app.services import audit_query_service

router = APIRouter(tags=["audit"])


@router.get("/audit", response_model=PaginatedResponse[AuditLogItem])
def list_audit_logs(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    event_type: str | None = Query(default=None),
    from_date: str | None = Query(default=None, alias="from"),
    to_date: str | None = Query(default=None, alias="to"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
) -> PaginatedResponse[AuditLogItem]:
    """List owner's audit history entries."""
    return audit_query_service.list_audit_history(
        db,
        current_user,
        event_type=event_type,
        from_date=from_date,
        to_date=to_date,
        page=page,
        page_size=page_size,
    )


@router.get(
    "/audit/export.csv",
    responses={200: {"content": {"text/csv": {}}}},
)
def export_audit_csv(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    event_type: str | None = Query(default=None),
    from_date: str | None = Query(default=None, alias="from"),
    to_date: str | None = Query(default=None, alias="to"),
) -> Response:
    """Export owner's audit history as CSV."""
    csv_body = audit_query_service.export_audit_history_csv(
        db,
        current_user,
        event_type=event_type,
        from_date=from_date,
        to_date=to_date,
    )
    return Response(
        content=csv_body,
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="audit.csv"'},
    )
