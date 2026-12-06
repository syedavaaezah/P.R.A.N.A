"""Documents and OCR Pydantic schemas matching spec 04_API.md."""

from typing import Literal

from pydantic import BaseModel

from app.schemas.common import ReminderTimeOut


class PrecheckIssue(BaseModel):
    """Image quality pre-check issue."""

    code: Literal["blurry", "dark", "glare", "small", "cut_off", "skewed"]
    message: str


class DocumentPrecheckResponse(BaseModel):
    """POST /api/documents/precheck response."""

    ok: bool
    issues: list[PrecheckIssue]
    tips: list[str]


class DocumentUploadResponse(BaseModel):
    """POST /api/documents and POST /api/documents/{id}/retry accepted response."""

    id: str
    status: str
    ocr_method: str


class DocumentListItem(BaseModel):
    """GET /api/documents item."""

    id: str
    filename: str
    doc_type: str
    status: str
    uploaded_at: str
    flagged_count: int
    original_retained: bool


class NormalizedBox(BaseModel):
    """Normalized 0-1 bounding box on a document page."""

    page: int | None = None
    x: float | None = None
    y: float | None = None
    w: float | None = None
    h: float | None = None


class OcrFieldValue(BaseModel):
    """OCR-extracted field with confidence, flag, and optional bounding box."""

    value: str
    raw: str | None = None
    text: str | None = None
    confidence: float | None
    flagged: bool
    status: Literal["extracted", "needs_review", "not_specified"] = "extracted"
    suggestion: str | None = None
    box: NormalizedBox


class OcrHeader(BaseModel):
    """Document header fields."""

    record_date: OcrFieldValue
    doctor_name: OcrFieldValue
    clinic_name: OcrFieldValue


class OcrPrescriptionFields(BaseModel):
    """Whitelisted prescription item fields."""

    drug_name: OcrFieldValue
    strength: OcrFieldValue
    frequency: OcrFieldValue
    duration: OcrFieldValue
    timing: OcrFieldValue


class OcrPrescriptionItem(BaseModel):
    """Extracted prescription item."""

    item_id: str
    kind: Literal["prescription_item"]
    fields: OcrPrescriptionFields


class OcrLabItem(BaseModel):
    """Extracted lab result item."""

    item_id: str
    test_name: OcrFieldValue
    value: OcrFieldValue
    unit: OcrFieldValue
    ref_range: OcrFieldValue
    flag: str


class DocumentDetailResponse(BaseModel):
    """GET /api/documents/{id} and POST /api/documents/{id}/manual response."""

    id: str
    status: str
    doc_type: str
    page_count: int
    ocr_method: str
    is_handwritten: bool
    header: OcrHeader
    items: list[OcrPrescriptionItem]
    lab_items: list[OcrLabItem]
    warnings: list[str]


class DocumentConfirmRequest(DocumentDetailResponse):
    """PUT /api/documents/{id}/confirm request body."""

    checked_all: bool | None = None


class DocumentRetryRequest(BaseModel):
    """POST /api/documents/{id}/retry optional request body."""

    handwritten: bool = False
    handwriting_consent: bool = False


class ReminderDefaultItem(BaseModel):
    """Reminder default returned upon confirming a prescription document."""

    record_id: str
    drug_name: str
    dose_text: str
    start_date: str
    end_date: str | None = None
    as_needed: bool
    times: list[ReminderTimeOut]


class ConfirmedRecordSummary(BaseModel):
    """Confirmed record summary returned by PUT /api/documents/{id}/confirm (PROVISIONAL)."""

    id: str
    record_type: str
    record_date: str | None = None


class DocumentConfirmResponse(BaseModel):
    """PUT /api/documents/{id}/confirm response."""

    records: list[ConfirmedRecordSummary]
    reminder_defaults: list[ReminderDefaultItem]
    suggestions_created: int
