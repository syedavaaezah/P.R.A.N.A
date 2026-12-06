"""Create repeatable synthetic demo data for PRANA."""

from __future__ import annotations

import argparse
import sys
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select

from app.db import SessionLocal
from app.models.document import Document, LabValue, Record
from app.models.emergency import (
    EmergencyContact,
    EmergencyProfile,
    EmergencySuggestion,
    QrToken,
)
from app.models.reminder import DoseLog, ReminderPlan, ReminderTime
from app.models.user import User, UserSettings
from app.security import encrypt_token, generate_opaque_token, hash_password, hash_token

DEMO_ACCOUNTS = (
    ("demo.rohan@example.com", "Rohan Verma", date(1992, 3, 14), "O+", "Check blood sugar first"),
    ("demo.neha@example.com", "Neha Kulkarni", date(1997, 8, 21), "A+", "May have a seizure without warning"),
    ("demo.ananya@example.com", "Ananya Rao", date(2000, 12, 4), "unknown", ""),
)


def ensure_user(db, email: str, full_name: str, dob: date) -> User:
    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        user = User(
            email=email,
            password_hash=hash_password("Demo@Prana2026!"),
            full_name=full_name,
            date_of_birth=dob,
            phone="+91 90000 00001",
            is_active=True,
        )
        db.add(user)
        db.flush()
        db.add(UserSettings(user_id=user.id))
    return user


def seed_rohan(db, user: User) -> None:
    profile = db.scalar(select(EmergencyProfile).where(EmergencyProfile.user_id == user.id))
    if profile is None:
        now = datetime.now(UTC)
        profile = EmergencyProfile(
            user_id=user.id,
            blood_group="O+",
            allergies=["Penicillin", "Peanuts"],
            conditions=[
                {"label": "Type 2 Diabetes", "guidance_key": "diabetes"},
                {"label": "Hypertension", "guidance_key": "heart_disease"},
            ],
            headline_condition_key="diabetes",
            critical_medications=[{"name": "Metformin", "dose": "500 mg"}, {"name": "Telmisartan", "dose": "40 mg"}],
            notes="Check blood sugar first",
            notify_on_scan=True,
            profile_updated_at=now,
        )
        db.add(profile)

    if db.scalar(select(EmergencyContact).where(EmergencyContact.user_id == user.id)) is None:
        db.add_all([
            EmergencyContact(user_id=user.id, name="Meera Verma", relation="Mother", email="meera@example.com", phone="+91 90000 00002", position=1),
            EmergencyContact(user_id=user.id, name="Arjun Verma", relation="Brother", email="arjun@example.com", phone="+91 90000 00003", position=2),
        ])

    if db.scalar(select(QrToken).where(QrToken.user_id == user.id, QrToken.is_active.is_(True))) is None:
        raw = generate_opaque_token()
        db.add(QrToken(
            user_id=user.id,
            token_hash=hash_token(raw),
            token_encrypted=encrypt_token(raw),
            is_active=True,
            created_at=datetime.now(UTC),
        ))

    if db.scalar(select(Document).where(Document.user_id == user.id)) is None:
        now = datetime.now(UTC)
        lab_values = [
            ("HbA1c", "hba1c", "%", [8.1, 7.8, 7.4, 7.1, 6.8]),
            ("Creatinine", "creatinine", "mg/dL", [0.9, 0.9, 1.0, 0.9, 1.0]),
        ]
        for index, (test_name, test_key, unit, series) in enumerate(lab_values):
            document = Document(
                user_id=user.id,
                doc_type="lab_report",
                original_filename=f"synthetic-{test_key}.png",
                stored_path=f"synthetic/{user.id}/{test_key}.bin",
                mime_type="image/png",
                size_bytes=1024,
                page_count=1,
                sha256="0" * 64,
                status="confirmed",
                is_handwritten=False,
                ocr_method="tesseract",
                original_retained=True,
                uploaded_at=now - timedelta(days=300 - index * 20),
                processed_at=now,
            )
            db.add(document)
            db.flush()
            record = Record(
                user_id=user.id,
                document_id=document.id,
                record_type="lab_report",
                record_date=date(2026, 1, 1),
                fields={"report_name": "Synthetic Diabetes Panel", "lab_name": "Synthetic Lab"},
                field_confidence={},
                field_boxes={},
                flagged_fields=[],
                confirmed=True,
                confirmed_at=now,
                edited_by_user=False,
            )
            db.add(record)
            db.flush()
            for point_index, value in enumerate(series):
                measured = date(2026, 1, 1) + timedelta(days=point_index * 60)
                flag = "high" if test_key == "hba1c" and value > 5.6 else "normal"
                db.add(LabValue(
                    user_id=user.id,
                    record_id=record.id,
                    document_id=document.id,
                    test_name=test_name,
                    test_key=test_key,
                    value_numeric=value,
                    value_text=str(value),
                    unit=unit,
                    ref_low=4.0 if test_key == "hba1c" else 0.7,
                    ref_high=5.6 if test_key == "hba1c" else 1.3,
                    ref_text="Synthetic reference range",
                    flag=flag,
                    measured_on=measured,
                    confidence=0.95,
                    confirmed=True,
                    flagged=False,
                ))

        prescription = Document(
            user_id=user.id,
            doc_type="prescription",
            original_filename="synthetic-prescription.png",
            stored_path=f"synthetic/{user.id}/prescription.bin",
            mime_type="image/png",
            size_bytes=1024,
            page_count=1,
            sha256="1" * 64,
            status="confirmed",
            is_handwritten=False,
            ocr_method="tesseract",
            original_retained=True,
            uploaded_at=now,
            processed_at=now,
        )
        db.add(prescription)
        db.flush()
        record = Record(
            user_id=user.id,
            document_id=prescription.id,
            record_type="prescription_item",
            record_date=date(2026, 10, 14),
            doctor_name="Dr. Synthetic Rao",
            clinic_name="Synthetic Clinic",
            fields={"drug_name": "Metformin", "strength": "500 mg", "frequency": "1-0-1", "duration": "30 days", "timing": "After food"},
            field_confidence={"drug_name": 0.98},
            field_boxes={},
            flagged_fields=[],
            confirmed=True,
            confirmed_at=now,
            edited_by_user=False,
        )
        db.add(record)
        db.flush()

        if db.scalar(select(ReminderPlan).where(ReminderPlan.user_id == user.id)) is None:
            plan = ReminderPlan(
                user_id=user.id,
                record_id=record.id,
                drug_name="Metformin",
                dose_text="500 mg",
                start_date=date.today() - timedelta(days=30),
                end_date=None,
                as_needed=False,
                active=True,
                source="prescription",
            )
            db.add(plan)
            db.flush()
            slot = ReminderTime(
                plan_id=plan.id,
                anchor="breakfast",
                relation="after",
                offset_minutes=15,
                custom_time=None,
                days_of_week=None,
                enabled=True,
            )
            db.add(slot)
            db.flush()
            db.add(DoseLog(
                plan_id=plan.id,
                reminder_time_id=slot.id,
                user_id=user.id,
                scheduled_for=datetime.now(UTC).replace(hour=8, minute=15, second=0, microsecond=0),
                status="pending",
            ))

    if db.scalar(select(EmergencySuggestion).where(EmergencySuggestion.user_id == user.id)) is None:
        db.add(EmergencySuggestion(
            user_id=user.id,
            kind="add_medication",
            payload={"name": "Levothyroxine", "dose": "50 mcg"},
            payload_hash=hash_token("synthetic-add-medication"),
            status="pending",
        ))


def seed_neha(db, user: User) -> None:
    if db.scalar(select(EmergencyProfile).where(EmergencyProfile.user_id == user.id)) is None:
        db.add(EmergencyProfile(
            user_id=user.id,
            blood_group="A+",
            allergies=[],
            conditions=[{"label": "Epilepsy", "guidance_key": "epilepsy"}],
            headline_condition_key="epilepsy",
            critical_medications=[{"name": "Levetiracetam", "dose": "500 mg"}],
            notes="",
            notify_on_scan=True,
            profile_updated_at=datetime.now(UTC),
        ))


def main(reset: bool = False) -> None:
    db = SessionLocal()
    try:
        if reset:
            for email, *_ in DEMO_ACCOUNTS:
                user = db.scalar(select(User).where(User.email == email))
                if user is not None:
                    db.delete(user)
            db.commit()

        for email, full_name, dob, _blood, _notes in DEMO_ACCOUNTS:
            user = ensure_user(db, email, full_name, dob)
            if email == "demo.rohan@example.com":
                seed_rohan(db, user)
            elif email == "demo.neha@example.com":
                seed_neha(db, user)
        db.commit()
    finally:
        db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Seed synthetic PRANA demo data")
    parser.add_argument("--reset", action="store_true", help="Delete and recreate the three synthetic demo accounts")
    args = parser.parse_args()
    main(reset=args.reset)
