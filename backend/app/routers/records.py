"""Confirmed medical timeline routes."""

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db
from app.models.user import User
from app.schemas.common import PaginatedResponse
from app.schemas.records_labs import RecordItem, RecordUpdateRequest

router = APIRouter(tags=["records"])


from app.models.document import Document
from app.models.document import Record as RecordModel


def _record_item(record: RecordModel, document: Document) -> RecordItem:
    return RecordItem(
        id=record.id,
        document_id=record.document_id,
        record_type=record.record_type,
        record_date=record.record_date.isoformat() if record.record_date else None,
        doctor_name=record.doctor_name,
        clinic_name=record.clinic_name,
        fields=record.fields,
        confirmed=record.confirmed,
        edited_by_user=record.edited_by_user,
        original_retained=document.original_retained,
    )


@router.get("/records", response_model=PaginatedResponse[RecordItem])
def list_records(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    record_type: str | None = Query(default=None, alias="type"),
    from_date: str | None = Query(default=None, alias="from"),
    to_date: str | None = Query(default=None, alias="to"),
    q: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
) -> PaginatedResponse[RecordItem]:
    """List confirmed records owned by the current user."""
    query = db.query(RecordModel, Document).join(
        Document, Document.id == RecordModel.document_id
    ).filter(
        RecordModel.user_id == current_user.id,
        RecordModel.confirmed.is_(True),
    )
    if record_type:
        query = query.filter(RecordModel.record_type == record_type)
    if from_date:
        query = query.filter(RecordModel.record_date >= date.fromisoformat(from_date))
    if to_date:
        query = query.filter(RecordModel.record_date <= date.fromisoformat(to_date))
    if q:
        pattern = f"%{q.lower()}%"
        query = query.filter(or_(RecordModel.fields["drug_name"].as_string().ilike(pattern),
                                 RecordModel.doctor_name.ilike(pattern),
                                 RecordModel.clinic_name.ilike(pattern)))
    total = query.count()
    rows = query.order_by(RecordModel.record_date.desc(), RecordModel.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    items = [_record_item(record, document) for record, document in rows]
    return PaginatedResponse[RecordItem](
        items=items,
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/records/{record_id}", response_model=RecordItem)
def get_record(
    record_id: str,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> RecordItem:
    row = db.query(RecordModel, Document).join(Document, Document.id == RecordModel.document_id).filter(
        RecordModel.id == record_id,
        RecordModel.user_id == current_user.id,
        RecordModel.confirmed.is_(True),
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Not found")
    record, document = row
    return _record_item(record, document)


@router.put("/records/{record_id}", response_model=RecordItem)
def update_record(
    record_id: str,
    payload: RecordUpdateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> RecordItem:
    row = db.query(RecordModel, Document).join(Document, Document.id == RecordModel.document_id).filter(
        RecordModel.id == record_id,
        RecordModel.user_id == current_user.id,
        RecordModel.confirmed.is_(True),
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Not found")
    record, document = row
    allowed_fields = (
        {"drug_name", "strength", "form", "frequency_code", "frequency_text", "duration_text", "timing"}
        if record.record_type == "prescription_item"
        else {"report_name", "lab_name", "sample_date"}
    )
    if set(payload.fields) - allowed_fields:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Fields are outside the medical record whitelist",
        )
    record.record_date = date.fromisoformat(payload.record_date) if payload.record_date else record.record_date
    record.doctor_name = payload.doctor_name
    record.clinic_name = payload.clinic_name
    record.fields = payload.fields
    record.edited_by_user = True
    db.commit()
    db.refresh(record)
    return _record_item(record, document)


@router.delete("/records/{record_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_record(
    record_id: str,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    record = db.query(RecordModel).filter(
        RecordModel.id == record_id,
        RecordModel.user_id == current_user.id,
        RecordModel.confirmed.is_(True),
    ).first()
    if record is None:
        raise HTTPException(status_code=404, detail="Not found")
    db.delete(record)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
