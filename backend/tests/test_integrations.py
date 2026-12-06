"""Production integration configuration and delivery unit tests."""

from datetime import UTC, date, datetime, time, timedelta
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from sqlalchemy import select

from app.models.document import Document
from app.models.reminder import DoseLog, PushSubscription, ReminderPlan, ReminderTime
from app.models.user import User, UserSettings
from app.notifiers.email_smtp import EmailSmtpNotifier
from app.security import hash_password
from app.services import documents_service, push_service


def test_smtp_starttls_delivery(monkeypatch) -> None:
    calls: dict[str, object] = {}

    class FakeSMTP:
        def __init__(self, host, port, timeout):
            calls["host"] = host
            calls["port"] = port
            calls["timeout"] = timeout

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def starttls(self, *, context):
            calls["starttls"] = True

        def login(self, user, password):
            calls["login"] = (user, password)

        def send_message(self, message):
            calls["recipient"] = message["To"]

    monkeypatch.setattr(
        "app.notifiers.email_smtp.smtplib.SMTP",
        FakeSMTP,
    )
    monkeypatch.setattr(
        "app.notifiers.email_smtp.get_settings",
        lambda: SimpleNamespace(
            SMTP_HOST="smtp.example",
            SMTP_PORT=587,
            SMTP_FROM="prana@example.com",
            SMTP_USER="smtp-user",
            SMTP_PASSWORD="smtp-password",
            SMTP_USE_SSL=False,
            SMTP_USE_TLS=True,
            SMTP_TIMEOUT_SECONDS=10,
        ),
    )

    result = EmailSmtpNotifier().send(
        "family@example.com",
        "PRANA test",
        "No location is included.",
    )
    assert result.ok is True
    assert calls["host"] == "smtp.example"
    assert calls["starttls"] is True
    assert calls["recipient"] == "family@example.com"


def test_push_test_deletes_dead_subscription(monkeypatch, isolated_db) -> None:
    db = isolated_db()
    try:
        monkeypatch.setattr(
            "app.services.push_service.get_settings",
            lambda: SimpleNamespace(
                VAPID_PUBLIC_KEY="public",
                VAPID_PRIVATE_KEY="private",
                VAPID_SUBJECT="mailto:ops@example.com",
            ),
        )

        db.add(
            User(
                id="owner",
                email="push-owner@example.com",
                password_hash=hash_password("ValidPassword123!"),
                full_name="Push Owner",
                date_of_birth=date(1995, 1, 1),
            )
        )
        db.commit()

        subscription = PushSubscription(
            user_id="owner",
            endpoint="https://push.example/dead",
            p256dh="p256dh",
            auth="auth",
        )
        db.add(subscription)
        db.commit()

        class _Response:
            status_code = 410

        class _WebPushException(Exception):
            response = _Response()

        import pywebpush

        monkeypatch.setattr(
            pywebpush,
            "webpush",
            lambda **kwargs: (_ for _ in ()).throw(_WebPushException()),
        )
        monkeypatch.setattr(
            pywebpush,
            "WebPushException",
            _WebPushException,
        )

        result = push_service.send_test_push(db, "owner")
        assert result == 0
        assert db.query(PushSubscription).count() == 0
    finally:
        db.close()


def _create_due_push_fixture(db):
    user = User(
        id="scheduler-owner",
        email="scheduler@example.com",
        password_hash=hash_password("ValidPassword123!"),
        full_name="Scheduler Owner",
        date_of_birth=date(1995, 1, 1),
    )
    db.add(user)
    db.add(
        UserSettings(
            user_id=user.id,
            timezone="Asia/Kolkata",
            meal_times={
                "breakfast": "08:00",
                "lunch": "13:00",
                "dinner": "20:00",
                "bedtime": "22:00",
            },
            push_show_names=True,
            lab_stale_months=6,
        )
    )
    db.flush()
    plan = ReminderPlan(
        user_id=user.id,
        record_id=None,
        drug_name="Metformin",
        dose_text="500 mg",
        start_date=date.today() - timedelta(days=1),
        end_date=None,
        as_needed=False,
        active=True,
        source="manual",
    )
    db.add(plan)
    db.flush()
    slot = ReminderTime(
        plan_id=plan.id,
        anchor="custom",
        relation="at",
        offset_minutes=0,
        custom_time="08:00",
        days_of_week=None,
        enabled=True,
    )
    db.add(slot)
    db.flush()
    scheduled = datetime.combine(
        date.today(),
        time(8, 0),
        tzinfo=ZoneInfo("Asia/Kolkata"),
    ).astimezone(UTC)
    dose = DoseLog(
        plan_id=plan.id,
        reminder_time_id=slot.id,
        user_id=user.id,
        scheduled_for=scheduled,
        status="pending",
    )
    db.add(dose)
    db.add(
        PushSubscription(
            user_id=user.id,
            endpoint="https://push.example/scheduler",
            p256dh="p256dh",
            auth="auth",
        )
    )
    db.commit()
    return dose, plan, slot


def test_scheduler_duplicate_prevention(monkeypatch, isolated_db) -> None:
    db = isolated_db()
    try:
        dose, _plan, _slot = _create_due_push_fixture(db)
        monkeypatch.setattr(
            "app.services.push_service.get_settings",
            lambda: SimpleNamespace(
                VAPID_PUBLIC_KEY="public",
                VAPID_PRIVATE_KEY="private",
                VAPID_SUBJECT="mailto:ops@example.com",
            ),
        )
        calls = 0

        def fake_send(subscription, payload):
            nonlocal calls
            calls += 1
            return True, None

        monkeypatch.setattr(push_service, "send_to_subscription", fake_send)
        assert push_service.deliver_due_reminders(db) == 1
        assert push_service.deliver_due_reminders(db) == 0
        assert calls == 1
        db.refresh(dose)
        assert dose.push_sent_at is not None
        assert dose.push_claimed_at is None
    finally:
        db.close()


def test_scheduler_restart_recovers_stale_claim(monkeypatch, isolated_db) -> None:
    db = isolated_db()
    try:
        dose, _plan, _slot = _create_due_push_fixture(db)
        dose.push_claimed_at = datetime.now(UTC) - timedelta(
            minutes=push_service.PUSH_DELIVERY_LEASE_MINUTES + 1
        )
        db.commit()
        monkeypatch.setattr(
            "app.services.push_service.get_settings",
            lambda: SimpleNamespace(
                VAPID_PUBLIC_KEY="public",
                VAPID_PRIVATE_KEY="private",
                VAPID_SUBJECT="mailto:ops@example.com",
            ),
        )
        monkeypatch.setattr(
            push_service,
            "send_to_subscription",
            lambda subscription, payload: (True, None),
        )
        assert push_service.deliver_due_reminders(db) == 1
        db.refresh(dose)
        assert dose.push_sent_at is not None
        assert dose.push_claimed_at is None
    finally:
        db.close()


def test_scheduler_failed_delivery_retries_and_clears_claim(monkeypatch, isolated_db) -> None:
    db = isolated_db()
    try:
        dose, _plan, _slot = _create_due_push_fixture(db)
        monkeypatch.setattr(
            "app.services.push_service.get_settings",
            lambda: SimpleNamespace(
                VAPID_PUBLIC_KEY="public",
                VAPID_PRIVATE_KEY="private",
                VAPID_SUBJECT="mailto:ops@example.com",
            ),
        )
        calls = 0

        def fake_send(subscription, payload):
            nonlocal calls
            calls += 1
            return False, 503

        monkeypatch.setattr(push_service, "send_to_subscription", fake_send)
        assert push_service.deliver_due_reminders(db) == 0
        assert push_service.deliver_due_reminders(db) == 0
        assert calls == 2
        db.refresh(dose)
        assert dose.push_sent_at is None
        assert dose.push_claimed_at is None
        subscription = db.scalar(
            select(PushSubscription).where(PushSubscription.user_id == "scheduler-owner")
        )
        assert subscription is not None
        assert subscription.failed_count == 2
    finally:
        db.close()


def test_scheduler_concurrent_claim_is_single_winner(isolated_db) -> None:
    seed_db = isolated_db()
    try:
        dose, _plan, _slot = _create_due_push_fixture(seed_db)
        dose_id = dose.id
    finally:
        seed_db.close()

    db1 = isolated_db()
    db2 = isolated_db()
    try:
        dose1 = db1.get(DoseLog, dose_id)
        dose2 = db2.get(DoseLog, dose_id)
        now = datetime.now(UTC)
        assert dose1 is not None and dose2 is not None
        assert push_service._claim_due_delivery(db1, dose1, now) is True
        assert push_service._claim_due_delivery(db2, dose2, now) is False
    finally:
        db1.close()
        db2.close()


def test_timezone_resolution_returns_utc_instant() -> None:
    slot = ReminderTime(
        anchor="custom",
        relation="at",
        offset_minutes=0,
        custom_time="09:30",
        days_of_week=None,
        enabled=True,
    )
    zone = push_service._zone(
        SimpleNamespace(
            timezone="Asia/Kolkata",
            meal_times={
                "breakfast": "08:00",
                "lunch": "13:00",
                "dinner": "20:00",
                "bedtime": "22:00",
            },
        )
    )
    scheduled = push_service._resolve_scheduled_for(date(2026, 12, 4), slot, None, zone)
    assert scheduled.isoformat() == "2026-12-04T04:00:00+00:00"


def test_stuck_document_recovery_marks_old_processing_failed(isolated_db) -> None:
    db = isolated_db()
    try:
        db.add(
            User(
                id="ocr-owner",
                email="ocr-owner@example.com",
                password_hash=hash_password("ValidPassword123!"),
                full_name="OCR Owner",
                date_of_birth=date(1995, 1, 1),
            )
        )
        db.flush()
        document = Document(
            user_id="ocr-owner",
            doc_type="unknown",
            original_filename="old.png",
            stored_path="ocr-owner/old.bin",
            mime_type="image/png",
            size_bytes=100,
            page_count=1,
            sha256="0" * 64,
            status="processing",
            is_handwritten=False,
            ocr_method="tesseract",
            original_retained=True,
            uploaded_at=datetime.now(UTC) - timedelta(hours=1),
        )
        db.add(document)
        db.commit()

        recovered = documents_service.recover_stuck_document_processing(db)
        assert recovered == 1
        db.refresh(document)
        assert document.status == "failed"
        assert "timed out" in (document.failure_reason or "").lower()
    finally:
        db.close()
