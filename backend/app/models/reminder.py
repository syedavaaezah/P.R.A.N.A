"""ReminderPlan, ReminderTime, DoseLog, and PushSubscription models."""

from datetime import date, datetime

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, new_uuid, utc_now


class ReminderPlan(Base):
    """Medication reminder schedule plan."""

    __tablename__ = "reminder_plans"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    record_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("records.id", ondelete="SET NULL"),
        nullable=True,
    )
    drug_name: Mapped[str] = mapped_column(String(255), nullable=False)
    dose_text: Mapped[str] = mapped_column(String(255), nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    as_needed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    source: Mapped[str] = mapped_column(
        Enum("prescription", "manual", name="reminder_source_enum", native_enum=False),
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class ReminderTime(Base):
    """Scheduled dose slot attached to a ReminderPlan."""

    __tablename__ = "reminder_times"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    plan_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("reminder_plans.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    anchor: Mapped[str] = mapped_column(
        Enum("breakfast", "lunch", "dinner", "bedtime", "custom", name="reminder_anchor_enum", native_enum=False),
        nullable=False,
    )
    relation: Mapped[str] = mapped_column(
        Enum("before", "at", "after", name="reminder_relation_enum", native_enum=False),
        nullable=False,
    )
    offset_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    custom_time: Mapped[str | None] = mapped_column(String(5), nullable=True)
    days_of_week: Mapped[list[int] | None] = mapped_column(JSON, nullable=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class DoseLog(Base):
    """Individual scheduled dose occurrence and action status."""

    __tablename__ = "dose_logs"
    __table_args__ = (
        UniqueConstraint("reminder_time_id", "scheduled_for", name="uq_dose_logs_time_scheduled"),
        Index("ix_dose_logs_user_scheduled", "user_id", "scheduled_for"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    plan_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("reminder_plans.id", ondelete="CASCADE"),
        nullable=False,
    )
    reminder_time_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("reminder_times.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    scheduled_for: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(
        Enum("pending", "taken", "skipped", "missed", "snoozed", name="dose_status_enum", native_enum=False),
        nullable=False,
    )
    acted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    snoozed_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    snooze_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    push_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    push_claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    late: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class PushSubscription(Base):
    """Browser Web Push subscription for medication reminders."""

    __tablename__ = "push_subscriptions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    endpoint: Mapped[str] = mapped_column(String(1024), unique=True, nullable=False)
    p256dh: Mapped[str] = mapped_column(String(255), nullable=False)
    auth: Mapped[str] = mapped_column(String(255), nullable=False)
    user_agent: Mapped[str | None] = mapped_column(String(512), nullable=True)
    last_success_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    failed_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
