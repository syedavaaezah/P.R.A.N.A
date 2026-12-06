"""Truth JSON schema, prediction adapter, and evaluation comparison models."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.documents import DocumentDetailResponse

DocTypeLiteral = Literal["prescription", "lab_report", "unknown"]


class TruthHeader(BaseModel):
    """Ground-truth document header values (04_API.md + 05_OCR.md §4a whitelist)."""

    model_config = ConfigDict(extra="forbid")

    record_date: str = ""
    doctor_name: str = ""
    clinic_name: str = ""
    report_name: str = ""
    lab_name: str = ""
    sample_date: str = ""


class TruthPrescriptionFields(BaseModel):
    """Ground-truth prescription item field values (04_API.md + 05_OCR.md §4a whitelist)."""

    model_config = ConfigDict(extra="forbid")

    drug_name: str = ""
    strength: str = ""
    form: str = ""
    frequency: str = ""
    duration: str = ""
    timing: str = ""


class TruthPrescriptionItem(BaseModel):
    """Ground-truth prescription item."""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["prescription_item"] = "prescription_item"
    fields: TruthPrescriptionFields = Field(default_factory=TruthPrescriptionFields)


class TruthLabItem(BaseModel):
    """Ground-truth lab row values (04_API.md + 05_OCR.md §4a whitelist)."""

    model_config = ConfigDict(extra="forbid")

    test_name: str = ""
    value: str = ""
    unit: str = ""
    ref_range: str = ""
    flag: str = ""


class TruthDocument(BaseModel):
    """Ground-truth `.truth.json` schema matching GET /documents/{id} (values only)."""

    model_config = ConfigDict(extra="forbid")

    doc_type: DocTypeLiteral
    header: TruthHeader = Field(default_factory=TruthHeader)
    items: list[TruthPrescriptionItem] = Field(default_factory=list)
    lab_items: list[TruthLabItem] = Field(default_factory=list)


class PredictedField(BaseModel):
    """Normalized representation of a predicted OCR field for evaluation."""

    value: str = ""
    confidence: float = 0.0
    flagged: bool = False
    suggestion: str | None = None
    top3_suggestions: list[str] = Field(default_factory=list)
    raw_line: str = ""
    present: bool = False


class PredictedPrescriptionItem(BaseModel):
    """Normalized predicted prescription item."""

    kind: Literal["prescription_item"] = "prescription_item"
    fields: dict[str, PredictedField] = Field(default_factory=dict)


class PredictedLabItem(BaseModel):
    """Normalized predicted lab row."""

    test_name: PredictedField = Field(default_factory=PredictedField)
    value: PredictedField = Field(default_factory=PredictedField)
    unit: PredictedField = Field(default_factory=PredictedField)
    ref_range: PredictedField = Field(default_factory=PredictedField)
    flag: str = ""
    flag_present: bool = False


class PredictionDocument(BaseModel):
    """Normalized prediction payload adapted from DocumentDetailResponse or dict."""

    doc_type: str = "unknown"
    page_count: int = 1
    is_handwritten: bool = False
    header: dict[str, PredictedField] = Field(default_factory=dict)
    items: list[PredictedPrescriptionItem] = Field(default_factory=list)
    lab_items: list[PredictedLabItem] = Field(default_factory=list)


class FieldComparison(BaseModel):
    """Comparison outcome for a single evaluated field."""

    field_name: str
    field_path: str
    required: bool
    participates_in_flag_metrics: bool = True
    expected: str
    got: str
    matched: bool
    confidence: float = 0.0
    flagged: bool = False
    raw_line: str = ""
    in_top3_suggestions: bool | None = None


class DiffEntry(BaseModel):
    """Failing field details printed by `--diff`."""

    sample: str
    field: str
    expected: str
    got: str
    confidence: float
    flagged: bool
    raw_line: str = ""


class SampleEvalResult(BaseModel):
    """Evaluation output for a single document sample."""

    sample_id: str
    sample_path: str
    expected_doc_type: str
    predicted_doc_type: str
    doc_type_matched: bool
    page_count: int
    elapsed_seconds: float
    field_comparisons: list[FieldComparison] = Field(default_factory=list)


_HEADER_FIELD_NAMES = (
    "record_date",
    "doctor_name",
    "clinic_name",
    "report_name",
    "lab_name",
    "sample_date",
)
_PRESCRIPTION_FIELD_NAMES = (
    "drug_name",
    "strength",
    "form",
    "frequency",
    "duration",
    "timing",
)


def _extract_attr_or_key(obj: Any, key: str, default: Any = None) -> Any:
    if obj is None:
        return default
    if isinstance(obj, Mapping):
        return obj.get(key, default)
    return getattr(obj, key, default)


def _adapt_ocr_field(
    raw_field: Any,
    *,
    field_path: str,
    raw_lines: Mapping[str, str] | None = None,
    top3_map: Mapping[str, list[str]] | None = None,
) -> PredictedField:
    if raw_field is None:
        return PredictedField(
            raw_line=(raw_lines or {}).get(field_path, ""),
            top3_suggestions=list((top3_map or {}).get(field_path, [])),
            present=False,
        )

    if isinstance(raw_field, PredictedField):
        field = raw_field.model_copy()
        if not field.raw_line and raw_lines and field_path in raw_lines:
            field.raw_line = raw_lines[field_path]
        if not field.top3_suggestions and top3_map and field_path in top3_map:
            field.top3_suggestions = list(top3_map[field_path])
        return field

    value = str(_extract_attr_or_key(raw_field, "value", "") or "")
    confidence_raw = _extract_attr_or_key(raw_field, "confidence", 0.0)
    confidence = float(confidence_raw) if confidence_raw is not None else 0.0
    flagged = bool(_extract_attr_or_key(raw_field, "flagged", False))
    suggestion = _extract_attr_or_key(raw_field, "suggestion", None)
    top3_raw = _extract_attr_or_key(raw_field, "top3_suggestions", None)
    if top3_raw is not None:
        top3_suggestions = [str(s) for s in top3_raw]
    elif top3_map and field_path in top3_map:
        top3_suggestions = [str(s) for s in top3_map[field_path]]
    elif suggestion:
        top3_suggestions = [str(suggestion)]
    else:
        top3_suggestions = []

    raw_line = str(_extract_attr_or_key(raw_field, "raw_line", "") or "")
    if not raw_line and raw_lines and field_path in raw_lines:
        raw_line = raw_lines[field_path]
    if not raw_line:
        raw_val = _extract_attr_or_key(raw_field, "raw", None)
        if raw_val:
            raw_line = str(raw_val)

    return PredictedField(
        value=value,
        confidence=confidence,
        flagged=flagged,
        suggestion=str(suggestion) if suggestion is not None else None,
        top3_suggestions=top3_suggestions,
        raw_line=raw_line,
        present=True,
    )


def adapt_prediction(
    prediction: DocumentDetailResponse | Mapping[str, Any] | PredictionDocument,
    *,
    raw_lines: Mapping[str, str] | None = None,
    top3_suggestions: Mapping[str, list[str]] | None = None,
) -> PredictionDocument:
    """Safely adapt a DocumentDetailResponse or dict into PredictionDocument.

    Fields defined in 05_OCR.md §4a (`form`, `report_name`, `lab_name`, `sample_date`)
    that are not yet on the strict API schema are read if present and treated as missing
    (`present=False`, `value=""`) when absent.
    """
    if isinstance(prediction, PredictionDocument):
        return prediction

    doc_type = str(_extract_attr_or_key(prediction, "doc_type", "unknown") or "unknown")
    page_count_raw = _extract_attr_or_key(prediction, "page_count", 1)
    page_count = int(page_count_raw) if page_count_raw else 1
    is_handwritten = bool(_extract_attr_or_key(prediction, "is_handwritten", False))

    raw_header = _extract_attr_or_key(prediction, "header", None)
    header: dict[str, PredictedField] = {}
    for name in _HEADER_FIELD_NAMES:
        raw_field = _extract_attr_or_key(raw_header, name, None)
        header[name] = _adapt_ocr_field(
            raw_field,
            field_path=f"header.{name}",
            raw_lines=raw_lines,
            top3_map=top3_suggestions,
        )

    raw_items = _extract_attr_or_key(prediction, "items", []) or []
    items: list[PredictedPrescriptionItem] = []
    for idx, raw_item in enumerate(raw_items):
        raw_fields = _extract_attr_or_key(raw_item, "fields", None)
        adapted_fields: dict[str, PredictedField] = {}
        for name in _PRESCRIPTION_FIELD_NAMES:
            raw_field = _extract_attr_or_key(raw_fields, name, None)
            adapted_fields[name] = _adapt_ocr_field(
                raw_field,
                field_path=f"items[{idx}].{name}",
                raw_lines=raw_lines,
                top3_map=top3_suggestions,
            )
        items.append(PredictedPrescriptionItem(fields=adapted_fields))

    raw_lab_items = _extract_attr_or_key(prediction, "lab_items", []) or []
    lab_items: list[PredictedLabItem] = []
    for idx, raw_lab in enumerate(raw_lab_items):
        raw_flag = _extract_attr_or_key(raw_lab, "flag", None)
        lab_items.append(
            PredictedLabItem(
                test_name=_adapt_ocr_field(
                    _extract_attr_or_key(raw_lab, "test_name", None),
                    field_path=f"lab_items[{idx}].test_name",
                    raw_lines=raw_lines,
                    top3_map=top3_suggestions,
                ),
                value=_adapt_ocr_field(
                    _extract_attr_or_key(raw_lab, "value", None),
                    field_path=f"lab_items[{idx}].value",
                    raw_lines=raw_lines,
                    top3_map=top3_suggestions,
                ),
                unit=_adapt_ocr_field(
                    _extract_attr_or_key(raw_lab, "unit", None),
                    field_path=f"lab_items[{idx}].unit",
                    raw_lines=raw_lines,
                    top3_map=top3_suggestions,
                ),
                ref_range=_adapt_ocr_field(
                    _extract_attr_or_key(raw_lab, "ref_range", None),
                    field_path=f"lab_items[{idx}].ref_range",
                    raw_lines=raw_lines,
                    top3_map=top3_suggestions,
                ),
                flag=str(raw_flag or ""),
                flag_present=raw_flag is not None and str(raw_flag) != "",
            )
        )

    return PredictionDocument(
        doc_type=doc_type,
        page_count=max(page_count, 1),
        is_handwritten=is_handwritten,
        header=header,
        items=items,
        lab_items=lab_items,
    )
