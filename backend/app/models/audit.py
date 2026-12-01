"""Append-only AuditLog model."""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, Enum, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, new_uuid, utc_now


class AuditLog(Base):
    """Append-only security and access audit log."""

    __tablename__ = "audit_logs"
    __table_args__ = (
        Index("ix_audit_logs_user_created", "user_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    actor_type: Mapped[str] = mapped_column(
        Enum("owner", "public_qr", "doctor_link", "system", name="audit_actor_type_enum", native_enum=False),
        nullable=False,
    )
    actor_ref: Mapped[str | None] = mapped_column(String(255), nullable=True)
    ip_prefix: Mapped[str] = mapped_column(String(64), nullable=False)
    user_agent_short: Mapped[str] = mapped_column(String(255), nullable=False)
    details: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    result: Mapped[str] = mapped_column(
        Enum("success", "denied", "error", name="audit_result_enum", native_enum=False),
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
