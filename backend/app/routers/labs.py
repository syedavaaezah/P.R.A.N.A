"""Confirmed lab trends routes."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db
from app.models.document import Document, LabValue
from app.models.user import User
from app.schemas.records_labs import (
    LabPointSummary,
    LabReportKeyTest,
    LabReportSummary,
    LabSeriesPoint,
    LabTestSummary,
    LabTrendResponse,
)

router = APIRouter(tags=["labs"])


# Static routes (/labs/tests, /labs/reports) MUST be registered before /labs/{test_key}.
@router.get("/labs/tests", response_model=list[LabTestSummary])
def list_lab_tests(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> list[LabTestSummary]:
    """List confirmed distinct lab tests for the owner."""
    keys = db.query(LabValue.test_key).filter(
        LabValue.user_id == current_user.id,
        LabValue.confirmed.is_(True),
        LabValue.test_key.is_not(None),
    ).distinct().all()
    summaries: list[LabTestSummary] = []
    for (test_key,) in keys:
        values = db.query(LabValue).filter(
            LabValue.user_id == current_user.id,
            LabValue.test_key == test_key,
            LabValue.confirmed.is_(True),
        ).order_by(LabValue.measured_on.desc()).all()
        if not values:
            continue
        latest = values[0]
        summaries.append(LabTestSummary(
            test_key=test_key,
            display_name=latest.test_name,
            count=len(values),
            latest_value=latest.value_numeric if latest.value_numeric is not None else latest.value_text,
            latest_unit=latest.unit,
            latest_flag=latest.flag,
            latest_date=latest.measured_on.isoformat(),
        ))
    return sorted(summaries, key=lambda item: item.latest_date, reverse=True)


@router.get("/labs/reports", response_model=list[LabReportSummary])
def list_lab_reports(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> list[LabReportSummary]:
    """List confirmed lab report documents."""
    documents = db.query(Document).filter(
        Document.user_id == current_user.id,
        Document.status == "confirmed",
        Document.doc_type == "lab_report",
    ).order_by(Document.uploaded_at.desc()).all()
    reports: list[LabReportSummary] = []
    for document in documents:
        lab_values = db.query(LabValue).filter(
            LabValue.document_id == document.id,
            LabValue.user_id == current_user.id,
            LabValue.confirmed.is_(True),
        ).all()
        key_tests = [
            LabReportKeyTest(name=item.test_name, value=item.value_text, unit=item.unit)
            for item in lab_values[:8]
        ]
        reports.append(LabReportSummary(
            document_id=document.id,
            date=(lab_values[0].measured_on.isoformat() if lab_values else document.uploaded_at.date().isoformat()),
            report_name="Lab report",
            key_tests=key_tests,
            status="confirmed",
        ))
    return reports


@router.get("/labs/{test_key}", response_model=LabTrendResponse)
def get_lab_trend(
    test_key: str,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> LabTrendResponse:
    """Return a confirmed lab test time series."""
    values = db.query(LabValue).filter(
        LabValue.user_id == current_user.id,
        LabValue.test_key == test_key,
        LabValue.confirmed.is_(True),
    ).order_by(LabValue.measured_on.asc()).all()
    if not values:
        raise HTTPException(status_code=404, detail="Not found")
    latest = values[-1]
    previous = values[-2] if len(values) > 1 else None
    latest_value = latest.value_numeric if latest.value_numeric is not None else latest.value_text
    previous_value = previous.value_numeric if previous and previous.value_numeric is not None else (previous.value_text if previous else None)
    delta = None
    if isinstance(latest_value, (int, float)) and isinstance(previous_value, (int, float)):
        delta = round(float(latest_value) - float(previous_value), 3)
    return LabTrendResponse(
        display_name=latest.test_name,
        unit=latest.unit,
        ref_low=latest.ref_low,
        ref_high=latest.ref_high,
        latest=LabPointSummary(value=latest_value, date=latest.measured_on.isoformat(), flag=latest.flag),
        previous=LabPointSummary(value=previous_value, date=previous.measured_on.isoformat(), flag=previous.flag) if previous and previous_value is not None else None,
        delta=delta,
        points=[
            LabSeriesPoint(
                date=item.measured_on.isoformat(),
                value=item.value_numeric if item.value_numeric is not None else item.value_text,
                flag=item.flag,
                document_id=item.document_id,
            )
            for item in values
        ],
    )
