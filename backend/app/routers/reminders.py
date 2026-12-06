"""Medication reminder plans and dose actions."""

from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db
from app.models.document import Record as RecordModel
from app.models.reminder import DoseLog, ReminderPlan, ReminderTime
from app.models.user import User, UserSettings
from app.schemas.common import ReminderTimeOut
from app.schemas.reminders import (
    AdherenceResponse,
    AsNeededItem,
    DoseActionRequest,
    DoseActionResponse,
    ReminderPlanIn,
    ReminderPlanOut,
    RemindersTodayResponse,
    TodayDoseItem,
)

router = APIRouter(tags=["reminders"])


def _resolved_time(db: Session, user_id: str, slot: ReminderTime) -> str:
    if slot.anchor == "custom":
        return slot.custom_time or "09:00"
    settings = db.query(UserSettings).filter(UserSettings.user_id == user_id).first()
    meal = (settings.meal_times if settings else {}).get(slot.anchor, {
        "breakfast": "08:00", "lunch": "13:00", "dinner": "20:00", "bedtime": "22:00"
    }.get(slot.anchor, "09:00"))
    hour, minute = (int(part) for part in meal.split(":"))
    resolved = datetime.combine(date.today(), time(hour, minute))
    if slot.relation == "before":
        resolved -= timedelta(minutes=slot.offset_minutes)
    elif slot.relation == "after":
        resolved += timedelta(minutes=slot.offset_minutes)
    return resolved.strftime("%H:%M")


def _plan_out(db: Session, plan: ReminderPlan) -> ReminderPlanOut:
    slots = db.query(ReminderTime).filter(ReminderTime.plan_id == plan.id).all()
    return ReminderPlanOut(
        id=plan.id,
        record_id=plan.record_id,
        drug_name=plan.drug_name,
        dose_text=plan.dose_text,
        start_date=plan.start_date.isoformat(),
        end_date=plan.end_date.isoformat() if plan.end_date else None,
        as_needed=plan.as_needed,
        active=plan.active,
        source=plan.source,
        times=[
            ReminderTimeOut(
                id=slot.id,
                anchor=slot.anchor,
                relation=slot.relation,
                offset_minutes=slot.offset_minutes,
                custom_time=slot.custom_time,
                days_of_week=slot.days_of_week,
                enabled=slot.enabled,
                resolved_time=_resolved_time(db, plan.user_id, slot),
            )
            for slot in slots
        ],
    )


@router.get("/reminders/plans", response_model=list[ReminderPlanOut])
def list_reminder_plans(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> list[ReminderPlanOut]:
    """List active reminder plans for the owner."""
    plans = db.query(ReminderPlan).filter(
        ReminderPlan.user_id == current_user.id,
        ReminderPlan.active.is_(True),
    ).all()
    return [_plan_out(db, plan) for plan in plans]


@router.post(
    "/reminders/plans",
    response_model=list[ReminderPlanOut],
    status_code=status.HTTP_201_CREATED,
)
def create_reminder_plans(
    payload: list[ReminderPlanIn],
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> list[ReminderPlanOut]:
    """Create one or more persisted reminder plans."""
    created: list[ReminderPlan] = []
    for item in payload:
        if item.record_id:
            source_record = db.query(RecordModel).filter(
                RecordModel.id == item.record_id,
                RecordModel.user_id == current_user.id,
                RecordModel.confirmed.is_(True),
            ).first()
            if source_record is None:
                raise HTTPException(status_code=404, detail="Not found")
        plan = ReminderPlan(
            user_id=current_user.id,
            record_id=item.record_id,
            drug_name=item.drug_name,
            dose_text=item.dose_text,
            start_date=date.fromisoformat(item.start_date),
            end_date=date.fromisoformat(item.end_date) if item.end_date else None,
            as_needed=item.as_needed,
            active=True,
            source="prescription" if item.record_id else "manual",
        )
        db.add(plan)
        db.flush()
        for time_item in item.times:
            slot = ReminderTime(
                plan_id=plan.id,
                anchor=time_item.anchor,
                relation=time_item.relation,
                offset_minutes=time_item.offset_minutes,
                custom_time=time_item.custom_time,
                days_of_week=time_item.days_of_week,
                enabled=time_item.enabled,
            )
            db.add(slot)
        created.append(plan)
    db.commit()
    return [_plan_out(db, plan) for plan in created]


@router.put("/reminders/plans/{plan_id}", response_model=ReminderPlanOut)
def update_reminder_plan(
    plan_id: str,
    payload: ReminderPlanIn,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> ReminderPlanOut:
    """Replace a reminder plan and its time slots."""
    plan = db.query(ReminderPlan).filter(
        ReminderPlan.id == plan_id,
        ReminderPlan.user_id == current_user.id,
    ).first()
    if plan is None:
        raise HTTPException(status_code=404, detail="Not found")
    if payload.record_id:
        source_record = db.query(RecordModel).filter(
            RecordModel.id == payload.record_id,
            RecordModel.user_id == current_user.id,
            RecordModel.confirmed.is_(True),
        ).first()
        if source_record is None:
            raise HTTPException(status_code=404, detail="Not found")
    plan.record_id = payload.record_id
    plan.drug_name = payload.drug_name
    plan.dose_text = payload.dose_text
    plan.start_date = date.fromisoformat(payload.start_date)
    plan.end_date = date.fromisoformat(payload.end_date) if payload.end_date else None
    plan.as_needed = payload.as_needed
    db.query(ReminderTime).filter(ReminderTime.plan_id == plan.id).delete()
    for time_item in payload.times:
        db.add(ReminderTime(
            plan_id=plan.id,
            anchor=time_item.anchor,
            relation=time_item.relation,
            offset_minutes=time_item.offset_minutes,
            custom_time=time_item.custom_time,
            days_of_week=time_item.days_of_week,
            enabled=time_item.enabled,
        ))
    db.commit()
    db.refresh(plan)
    return _plan_out(db, plan)


@router.delete("/reminders/plans/{plan_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_reminder_plan(
    plan_id: str,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    """Soft-stop an owner's reminder plan."""
    plan = db.query(ReminderPlan).filter(
        ReminderPlan.id == plan_id,
        ReminderPlan.user_id == current_user.id,
    ).first()
    if plan is None:
        raise HTTPException(status_code=404, detail="Not found")
    plan.active = False
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/reminders/today", response_model=RemindersTodayResponse)
def get_today_reminders(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    target_date: str | None = Query(default=None, alias="date"),
) -> RemindersTodayResponse:
    """Return persisted/synthesized scheduled doses for the target date."""
    settings_row = db.query(UserSettings).filter(UserSettings.user_id == current_user.id).first()
    try:
        zone = ZoneInfo(settings_row.timezone if settings_row else "Asia/Kolkata")
    except ZoneInfoNotFoundError:
        try:
            zone = ZoneInfo("Asia/Kolkata")
        except ZoneInfoNotFoundError:
            zone = ZoneInfo("UTC")
    target = datetime.now(zone).date() if target_date is None else date.fromisoformat(target_date)
    plans = db.query(ReminderPlan).filter(
        ReminderPlan.user_id == current_user.id,
        ReminderPlan.active.is_(True),
        ReminderPlan.start_date <= target,
        (ReminderPlan.end_date.is_(None) | (ReminderPlan.end_date >= target)),
    ).all()
    meals = settings_row.meal_times if settings_row else {"breakfast":"08:00","lunch":"13:00","dinner":"20:00","bedtime":"22:00"}
    doses: list[TodayDoseItem] = []
    as_needed: list[AsNeededItem] = []
    for plan in plans:
        if plan.as_needed:
            as_needed.append(AsNeededItem(plan_id=plan.id, drug_name=plan.drug_name, dose_text=plan.dose_text))
            continue
        for slot in db.query(ReminderTime).filter(ReminderTime.plan_id == plan.id, ReminderTime.enabled.is_(True)).all():
            weekday = target.weekday()
            if slot.days_of_week is not None and weekday not in slot.days_of_week:
                continue
            if slot.anchor == "custom":
                resolved = slot.custom_time or "09:00"
            else:
                resolved = meals.get(slot.anchor, "09:00")
                resolved_time = datetime.strptime(resolved, "%H:%M")
                resolved_time -= timedelta(minutes=slot.offset_minutes) if slot.relation == "before" else timedelta(minutes=0)
                resolved_time += timedelta(minutes=slot.offset_minutes) if slot.relation == "after" else timedelta(minutes=0)
                resolved = resolved_time.strftime("%H:%M")
            hour, minute = (int(v) for v in resolved.split(":"))
            local_scheduled = datetime(target.year, target.month, target.day, hour, minute, tzinfo=zone)
            scheduled = local_scheduled.astimezone(UTC)
            dose = db.query(DoseLog).filter(
                DoseLog.reminder_time_id == slot.id,
                DoseLog.scheduled_for == scheduled,
            ).first()
            if dose is None:
                dose = DoseLog(
                    plan_id=plan.id,
                    reminder_time_id=slot.id,
                    user_id=current_user.id,
                    scheduled_for=scheduled,
                    status="pending",
                )
                db.add(dose)
                db.flush()
            label = f"{slot.relation} {slot.anchor}".capitalize()
            doses.append(TodayDoseItem(
                dose_id=dose.id,
                plan_id=plan.id,
                drug_name=plan.drug_name,
                dose_text=plan.dose_text,
                label=label,
                scheduled_for=scheduled.isoformat(),
                status=dose.status,
                snoozed_until=dose.snoozed_until.isoformat() if dose.snoozed_until else None,
            ))
    db.commit()
    return RemindersTodayResponse(doses=doses, as_needed=as_needed)


@router.post("/reminders/doses/{dose_id}/action", response_model=DoseActionResponse)
def act_on_dose(
    dose_id: str,
    payload: DoseActionRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> DoseActionResponse:
    """Mark an owner's dose taken, snoozed, or skipped."""
    dose = db.query(DoseLog).filter(
        DoseLog.id == dose_id,
        DoseLog.user_id == current_user.id,
    ).first()
    if dose is None:
        raise HTTPException(status_code=404, detail="Not found")
    if payload.action == "taken":
        dose.status = "taken"
        dose.acted_at = datetime.now(UTC)
        dose.snoozed_until = None
    elif payload.action == "skip":
        dose.status = "skipped"
        dose.acted_at = datetime.now(UTC)
        dose.snoozed_until = None
    else:
        if dose.snooze_count >= 3:
            raise HTTPException(status_code=409, detail="Maximum snoozes reached")
        dose.status = "snoozed"
        dose.snooze_count += 1
        dose.snoozed_until = datetime.now(UTC) + timedelta(minutes=15)
    db.commit()
    db.refresh(dose)
    return DoseActionResponse(
        dose_id=dose.id,
        status=dose.status,
        snoozed_until=dose.snoozed_until.isoformat() if dose.snoozed_until else None,
    )


@router.get("/reminders/adherence", response_model=AdherenceResponse)
def get_adherence(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    days: int = Query(default=7, ge=1, le=90),
) -> AdherenceResponse:
    """Return dose adherence counts over the requested window."""
    cutoff = datetime.now(UTC).replace(tzinfo=None) - timedelta(days=days)
    doses = db.query(DoseLog).filter(
        DoseLog.user_id == current_user.id,
        DoseLog.scheduled_for >= cutoff,
    ).all()
    taken = sum(d.status == "taken" for d in doses)
    now_naive = datetime.now(UTC).replace(tzinfo=None)
    due = sum(
        d.status in ("pending", "snoozed", "missed")
        and (
            d.scheduled_for.replace(tzinfo=None)
            if d.scheduled_for.tzinfo is not None
            else d.scheduled_for
        ) <= now_naive
        for d in doses
    )
    return AdherenceResponse(taken=taken, due=due, days=days)
