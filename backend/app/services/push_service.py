"""Web Push delivery for test notifications and medication dose reminders."""

import json
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.reminder import DoseLog, PushSubscription, ReminderPlan, ReminderTime
from app.models.user import UserSettings

PUSH_DELIVERY_LEASE_MINUTES = 5


def _claim_due_delivery(db: Session, dose: DoseLog, now: datetime) -> bool:
    """Atomically claim a dose delivery; stale claims recover after a process restart."""
    lease_cutoff = now - timedelta(minutes=PUSH_DELIVERY_LEASE_MINUTES)
    result = db.execute(
        update(DoseLog)
        .where(
            DoseLog.id == dose.id,
            DoseLog.push_sent_at.is_(None),
            DoseLog.status.in_(("pending", "snoozed")),
            or_(
                DoseLog.push_claimed_at.is_(None),
                DoseLog.push_claimed_at < lease_cutoff,
            ),
        )
        .values(push_claimed_at=now)
    )
    db.commit()
    return result.rowcount == 1


def _resolve_scheduled_for(
    local_today,
    slot: ReminderTime,
    settings: UserSettings | None,
    zone: ZoneInfo,
) -> datetime:
    """Resolve a reminder slot in the user's timezone and return its UTC instant."""
    if slot.anchor == "custom":
        resolved = slot.custom_time or "09:00"
    else:
        meal = (settings.meal_times if settings else {}).get(slot.anchor, "09:00")
        resolved_time = datetime.strptime(meal, "%H:%M")
        if slot.relation == "before":
            resolved_time -= timedelta(minutes=slot.offset_minutes)
        elif slot.relation == "after":
            resolved_time += timedelta(minutes=slot.offset_minutes)
        resolved = resolved_time.strftime("%H:%M")
    hour, minute = (int(part) for part in resolved.split(":"))
    local_scheduled = datetime.combine(
        local_today,
        datetime.min.time().replace(hour=hour, minute=minute),
        tzinfo=zone,
    )
    return local_scheduled.astimezone(UTC)


def _zone(settings: UserSettings | None):
    if settings:
        try:
            return ZoneInfo(settings.timezone)
        except ZoneInfoNotFoundError:
            pass
    try:
        return ZoneInfo("Asia/Kolkata")
    except ZoneInfoNotFoundError:
        return ZoneInfo("UTC")


def send_to_subscription(subscription: PushSubscription, payload: dict[str, object]) -> tuple[bool, int | None]:
    """Send one encrypted Web Push payload and report success/dead-subscription status."""
    settings = get_settings()
    if not settings.VAPID_PUBLIC_KEY or not settings.VAPID_PRIVATE_KEY:
        raise RuntimeError("Web Push VAPID keys are not configured")
    try:
        from pywebpush import WebPushException, webpush
    except ImportError as exc:
        raise RuntimeError("pywebpush is not installed") from exc

    try:
        webpush(
            subscription_info={
                "endpoint": subscription.endpoint,
                "keys": {"p256dh": subscription.p256dh, "auth": subscription.auth},
            },
            data=json.dumps(payload),
            vapid_private_key=settings.VAPID_PRIVATE_KEY,
            vapid_claims={"sub": settings.VAPID_SUBJECT or "mailto:noreply@prana.local"},
            ttl=60,
        )
        return True, None
    except WebPushException as exc:
        status_code = getattr(getattr(exc, "response", None), "status_code", None)
        return False, status_code
    except (OSError, TimeoutError):
        return False, None


def send_test_push(db: Session, user_id: str) -> int:
    """Send a test notification to all subscriptions owned by a user."""
    subscriptions = db.scalars(
        select(PushSubscription).where(PushSubscription.user_id == user_id)
    ).all()
    sent = 0
    for subscription in subscriptions:
        ok, status_code = send_to_subscription(
            subscription,
            {"title": "PRANA", "body": "Test reminder notification", "tag": "prana-test"},
        )
        if ok:
            subscription.last_success_at = datetime.now(UTC)
            subscription.failed_count = 0
            sent += 1
        else:
            subscription.failed_count += 1
            if status_code in (404, 410):
                db.delete(subscription)
    db.commit()
    return sent


def deliver_due_reminders(db: Session) -> int:
    """Generate and deliver due dose pushes once, using the user's configured timezone."""
    now = datetime.now(UTC)
    delivered = 0
    plans = db.scalars(
        select(ReminderPlan).where(ReminderPlan.active.is_(True), ReminderPlan.as_needed.is_(False))
    ).all()

    for plan in plans:
        settings = db.get(UserSettings, plan.user_id)
        zone = _zone(settings)
        local_today = now.astimezone(zone).date()
        if plan.start_date > local_today or (plan.end_date and plan.end_date < local_today):
            continue
        slots = db.scalars(
            select(ReminderTime).where(ReminderTime.plan_id == plan.id, ReminderTime.enabled.is_(True))
        ).all()
        for slot in slots:
            if slot.days_of_week is not None and local_today.weekday() not in slot.days_of_week:
                continue
            scheduled = _resolve_scheduled_for(local_today, slot, settings, zone)

            dose = db.scalar(
                select(DoseLog).where(
                    DoseLog.reminder_time_id == slot.id,
                    DoseLog.scheduled_for == scheduled,
                )
            )
            if dose is None:
                dose = DoseLog(
                    plan_id=plan.id,
                    reminder_time_id=slot.id,
                    user_id=plan.user_id,
                    scheduled_for=scheduled,
                    status="pending",
                )
                db.add(dose)
                db.flush()

            due = scheduled <= now
            if dose.status == "snoozed" and dose.snoozed_until:
                snoozed_until = dose.snoozed_until
                if snoozed_until.tzinfo is None:
                    snoozed_until = snoozed_until.replace(tzinfo=UTC)
                due = snoozed_until <= now
            if dose.push_sent_at is not None or dose.status in ("taken", "skipped", "missed") or not due:
                continue
            subscriptions = db.scalars(
                select(PushSubscription).where(PushSubscription.user_id == plan.user_id)
            ).all()
            if not subscriptions:
                continue
            if not _claim_due_delivery(db, dose, now):
                continue
            show_names = bool(settings and settings.push_show_names)
            body = f"{plan.drug_name} {plan.dose_text} is due." if show_names else "A medicine dose is due."
            payload = {"title": "PRANA reminder", "body": body, "tag": f"prana-dose-{dose.id}"}
            sent_any = False
            for subscription in subscriptions:
                try:
                    ok, status_code = send_to_subscription(subscription, payload)
                except RuntimeError:
                    db.execute(
                        update(DoseLog)
                        .where(DoseLog.id == dose.id)
                        .values(push_claimed_at=None)
                    )
                    db.commit()
                    return delivered
                if ok:
                    subscription.last_success_at = now
                    subscription.failed_count = 0
                    sent_any = True
                else:
                    subscription.failed_count += 1
                    if status_code in (404, 410):
                        db.delete(subscription)
            if sent_any:
                db.execute(
                    update(DoseLog)
                    .where(DoseLog.id == dose.id)
                    .values(push_sent_at=now, push_claimed_at=None)
                )
            else:
                db.execute(
                    update(DoseLog)
                    .where(DoseLog.id == dose.id)
                    .values(push_claimed_at=None)
                )
            db.commit()
            if sent_any:
                delivered += 1
    return delivered
