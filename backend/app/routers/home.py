"""Owner home summary and rule-based insights."""

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db
from app.models.document import Document, LabValue, Record
from app.models.emergency import (
    EmergencyContact,
    EmergencyProfile,
    EmergencySuggestion,
    QrToken,
)
from app.models.reminder import ReminderPlan
from app.models.user import User
from app.schemas.home import (
    HomeCounts,
    HomeSummaryResponse,
    InsightItem,
    LabOverview,
    ReadinessSummary,
)

router = APIRouter(tags=["home"])


@router.get("/home/summary", response_model=HomeSummaryResponse)
def get_home_summary(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> HomeSummaryResponse:
    """Return persisted home dashboard summary and readiness."""
    documents = db.query(Document).filter(Document.user_id == current_user.id).count()
    confirmed = db.query(Record).filter(Record.user_id == current_user.id, Record.confirmed.is_(True)).count()
    needs_review = db.query(Document).filter(Document.user_id == current_user.id, Document.status == "needs_review").count()
    lab_values = db.query(LabValue).filter(LabValue.user_id == current_user.id, LabValue.confirmed.is_(True)).all()
    within = sum(item.flag == "normal" for item in lab_values)
    out = sum(item.flag in ("low", "high", "critical") for item in lab_values)
    tests_with_history = len({item.test_key for item in lab_values if item.test_key})
    profile = db.query(EmergencyProfile).filter(EmergencyProfile.user_id == current_user.id).first() is not None
    contact = db.query(EmergencyContact).filter(EmergencyContact.user_id == current_user.id).first() is not None
    qr = db.query(QrToken).filter(QrToken.user_id == current_user.id, QrToken.is_active.is_(True)).first() is not None
    medications = db.query(ReminderPlan).filter(ReminderPlan.user_id == current_user.id, ReminderPlan.active.is_(True)).first() is not None
    flags = [profile, contact, qr, medications]
    pending = db.query(EmergencySuggestion).filter(
        EmergencySuggestion.user_id == current_user.id,
        EmergencySuggestion.status == "pending",
    ).count()
    return HomeSummaryResponse(
        counts=HomeCounts(documents=documents, confirmed_records=confirmed, needs_review=needs_review),
        lab_overview=LabOverview(within_range=within, out_of_range=out, tests_with_history=tests_with_history),
        readiness=ReadinessSummary(
            profile=profile,
            contact=contact,
            qr=qr,
            medications=medications,
            done=sum(flags),
            total=4,
        ),
        pending_suggestions=pending,
    )


@router.get("/insights", response_model=list[InsightItem])
def get_insights(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> list[InsightItem]:
    """Return at most five neutral, source-linked rule-based insights."""
    insights: list[InsightItem] = []
    keys = db.query(LabValue.test_key).filter(
        LabValue.user_id == current_user.id,
        LabValue.confirmed.is_(True),
        LabValue.test_key.is_not(None),
    ).distinct().all()
    for (test_key,) in keys:
        values = db.query(LabValue).filter(
            LabValue.user_id == current_user.id,
            LabValue.test_key == test_key,
            LabValue.confirmed.is_(True),
        ).order_by(LabValue.measured_on.desc()).limit(2).all()
        if not values:
            continue
        latest = values[0]
        if latest.flag in ("high", "low", "critical"):
            severity = "attention"
            direction = "above" if latest.flag in ("high", "critical") else "below"
            text = f"{latest.test_name} is {direction} the reported reference range."
        else:
            severity = "info"
            text = f"{latest.test_name} is within the reported reference range."
        insights.append(InsightItem(id=f"lab-{test_key}", severity=severity, text=text, link=f"/labs?test={test_key}"))
        if len(insights) >= 5:
            break
    return insights
