"""Document, Record, and LabValue models."""

from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, new_uuid, utc_now


class Document(Base):
    """Uploaded medical document metadata and OCR processing state."""

    __tablename__ = "documents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    doc_type: Mapped[str] = mapped_column(
        Enum("prescription", "lab_report", "unknown", name="doc_type_enum", native_enum=False),
        nullable=False,
    )
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    stored_path: Mapped[str] = mapped_column(String(512), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(128), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    page_count: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(
        Enum("processing", "needs_review", "confirmed", "failed", name="document_status_enum", native_enum=False),
        nullable=False,
    )
    failure_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    quality_report: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    is_handwritten: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    ocr_method: Mapped[str] = mapped_column(
        Enum("tesseract", "cloud_vision", "manual", name="ocr_method_enum", native_enum=False),
        nullable=False,
    )
    handwriting_consent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    original_retained: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    ocr_engine_version: Mapped[str | None] = mapped_column(String(64), nullable=True)
    ocr_debug_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class Record(Base):
    """Extracted medical record item linked to a document."""

    __tablename__ = "records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    document_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("documents.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    record_type: Mapped[str] = mapped_column(
        Enum("prescription_item", "lab_report", name="record_type_enum", native_enum=False),
        nullable=False,
    )
    record_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    doctor_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    clinic_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    fields: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    field_confidence: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    field_boxes: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    flagged_fields: Mapped[list[Any] | dict[str, Any]] = mapped_column(JSON, nullable=False)
    confirmed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    edited_by_user: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class LabValue(Base):
    """Structured lab test measurement extracted from a lab report."""

    __tablename__ = "lab_values"
    __table_args__ = (
        Index("ix_lab_values_user_test_measured", "user_id", "test_key", "measured_on"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    record_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("records.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    document_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("documents.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    test_name: Mapped[str] = mapped_column(String(255), nullable=False)
    test_key: Mapped[str | None] = mapped_column(String(128), nullable=True)
    value_numeric: Mapped[float | None] = mapped_column(Float, nullable=True)
    value_text: Mapped[str] = mapped_column(String(128), nullable=False)
    unit: Mapped[str] = mapped_column(String(64), nullable=False)
    ref_low: Mapped[float | None] = mapped_column(Float, nullable=True)
    ref_high: Mapped[float | None] = mapped_column(Float, nullable=True)
    ref_text: Mapped[str] = mapped_column(String(255), nullable=False)
    flag: Mapped[str] = mapped_column(
        Enum("normal", "low", "high", "critical", "unknown", name="lab_flag_enum", native_enum=False),
        nullable=False,
    )
    measured_on: Mapped[date] = mapped_column(Date, nullable=False)
    confidence: Mapped[float] = mapped_column(Float, nullable=False)
    confirmed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    flagged: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
