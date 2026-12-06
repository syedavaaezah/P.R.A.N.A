"""Confidence scoring, data-minimisation filtering, and flagging rules (05_OCR.md §3, §4a, §10.4)."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Literal

from rapidfuzz import fuzz

from app.config import get_settings
from app.ocr.engine import OcrLine, PageOcrResult, map_words_to_original_box
from app.ocr.schema import WordRecord

HANDWRITING_MAX_CONFIDENCE = 0.79
FieldStatus = Literal["extracted", "needs_review", "not_specified"]

# Data-minimisation filters (05_OCR.md §4a): exclude PII/billing/ads before parsing
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_URL_RE = re.compile(r"(?:https?://|www\.)\S+", re.IGNORECASE)
_PHONE_LINE_RE = re.compile(
    r"(?:\+?\d[\d\s\-]{8,}\d)|\b(?:ph|phone|tel|mob|mobile|contact|helpline|whatsapp)\b\s*[:\-]?\s*\+?\d",
    re.IGNORECASE,
)
_LONG_ID_RE = re.compile(r"(?:\b\d{4}\s+\d{4}\s+\d{4}\b|\b\d{10,}\b)")
_ID_LABEL_RE = re.compile(
    r"\b(?:aadhaar|aadhar|uhid|mrn|patient\s*id|bill\s*no|invoice|barcode|gstin|pan\s*no)\b",
    re.IGNORECASE,
)
_ADDRESS_RE = re.compile(
    r"\b(?:address|addr|street|road|rd\.|lane|nagar|colony|sector|pin\s*code|pincode|opp\.|floor)\b",
    re.IGNORECASE,
)
_BILLING_AD_RE = re.compile(
    r"\b(?:total\s*amount|amount\s*paid|fees?|charges?|discount|gst|thank\s*you\s*for|visit\s*again|"
    r"powered\s*by|download\s*our\s*app|follow\s*us)\b|(?:rs\.?|inr)\s*\d+",
    re.IGNORECASE,
)
_CLINIC_KEEP_RE = re.compile(
    r"\b(?:clinic|hospital|centre|center|nursing\s*home|medical|laboratory|diagnostics|pathology)\b",
    re.IGNORECASE,
)
_PATIENT_NAME_RE = re.compile(
    r"^(?:patient\s*name|pt\.?\s*name|name\s*of\s*patient|patient|pt\.?|name)\s*[:\-]\s*(.+)$",
    re.IGNORECASE,
)


@dataclass
class ParsedField:
    """Internal representation of an extracted, scored, and flagged field."""

    value: str = ""
    raw: str | None = None
    text: str | None = None
    confidence: float | None = None
    flagged: bool = False
    status: FieldStatus = "not_specified"
    suggestion: str | None = None
    top3_suggestions: list[str] = field(default_factory=list)
    box: dict[str, Any] = field(default_factory=dict)
    raw_line: str = ""

    def to_api_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "value": self.value,
            "confidence": round(self.confidence, 4) if self.confidence is not None else None,
            "flagged": self.flagged,
            "status": self.status,
            "box": self.box,
        }
        if self.raw is not None:
            payload["raw"] = self.raw
        if self.text is not None:
            payload["text"] = self.text
        if self.suggestion is not None:
            payload["suggestion"] = self.suggestion
        return payload


def get_flag_threshold() -> float:
    """Return configured FLAG_THRESHOLD (default 0.80)."""
    return float(get_settings().FLAG_THRESHOLD)


def compute_ocr_conf(words: list[WordRecord]) -> float:
    """Return mean word confidence normalized to [0.0, 1.0]."""
    if not words:
        return 0.0
    return max(0.0, min(1.0, sum(w.conf for w in words) / (len(words) * 100.0)))


def score_and_flag_field(
    *,
    value: str,
    words: list[WordRecord],
    page_result: PageOcrResult | None,
    parse_factor: float,
    required: bool = False,
    handwriting: bool = False,
    dict_score: float | None = None,
    drug_unmatched: bool = False,
    sanity_failed: bool = False,
    flag_disagreement: bool = False,
    ambiguous_date: bool = False,
    raw: str | None = None,
    text: str | None = None,
    suggestion: str | None = None,
    top3_suggestions: list[str] | None = None,
    raw_line: str = "",
    flag_threshold: float | None = None,
) -> ParsedField:
    """Compute field confidence and apply PRANA flagging rules (05_OCR.md §3, §10.4)."""
    threshold = flag_threshold if flag_threshold is not None else get_flag_threshold()

    missing = not value.strip()
    if missing and not words:
        conf = None
    else:
        ocr_conf = compute_ocr_conf(words) if words else 0.0
        conf = ocr_conf * parse_factor
        if dict_score is not None and dict_score < 92.0:
            conf = min(conf, dict_score / 100.0)
        if handwriting:
            conf = min(conf, HANDWRITING_MAX_CONFIDENCE)
        conf = max(0.0, min(1.0, conf))

    flagged = (
        (handwriting and not missing)
        or (conf is not None and conf < threshold)
        or (required and missing)
        or sanity_failed
        or flag_disagreement
        or drug_unmatched
        or ambiguous_date
    )
    field_status: FieldStatus = (
        "needs_review" if flagged else ("extracted" if not missing else "not_specified")
    )

    box: dict[str, Any] = {}
    if words and page_result is not None:
        mapped = map_words_to_original_box(
            words,
            page_number=page_result.page_number,
            transform=page_result.transform,
        )
        if mapped is not None:
            box = mapped

    return ParsedField(
        value=value,
        raw=raw,
        text=text,
        confidence=conf,
        flagged=flagged,
        status=field_status,
        suggestion=suggestion,
        top3_suggestions=list(top3_suggestions or []),
        box=box,
        raw_line=raw_line,
    )


def filter_minimised_lines(
    lines: list[OcrLine],
    *,
    account_name: str | None = None,
) -> tuple[list[OcrLine], list[str]]:
    """Drop PII/phone/ID/address/billing/ad lines and check transient patient-name match."""
    kept: list[OcrLine] = []
    warnings: list[str] = []
    checked_patient_name = False

    for ln in lines:
        txt = ln.text.strip()
        if not txt:
            continue

        # Transient patient-name mismatch check (never stored or logged)
        pt_match = _PATIENT_NAME_RE.match(txt)
        if pt_match and not checked_patient_name:
            checked_patient_name = True
            candidate_name = re.split(
                r"\b(?:age|sex|gender|dob|date|collected|reported|sample|uhid|mrn)\b",
                pt_match.group(1),
                maxsplit=1,
                flags=re.IGNORECASE,
            )[0].strip(" ,:-")
            if account_name and candidate_name and len(candidate_name) >= 2:
                ratio = fuzz.token_set_ratio(candidate_name.lower(), account_name.lower())
                if ratio < 60.0:
                    warnings.append("This prescription may belong to someone else.")
            # If the same line also has a date/collection label, preserve only the date tail
            date_tail = re.search(
                r"\b((?:collected|reported|sample\s*date|date)\s*[:\-].+)$",
                txt,
                re.IGNORECASE,
            )
            if date_tail:
                tail_str = date_tail.group(1).strip()
                tail_words = [w for w in ln.words if w.text in tail_str.split()] or ln.words[-2:]
                kept.append(
                    OcrLine(
                        words=tail_words,
                        text=tail_str,
                        left=tail_words[0].left,
                        top=ln.top,
                        width=ln.width,
                        height=ln.height,
                        mean_conf=ln.mean_conf,
                    )
                )
            continue

        if _EMAIL_RE.search(txt) or _URL_RE.search(txt):
            continue
        if _ID_LABEL_RE.search(txt) or _LONG_ID_RE.search(txt):
            continue
        if _BILLING_AD_RE.search(txt):
            continue
        # Keep clinic/lab header lines even if they mention a road/sector; drop standalone address lines
        if _ADDRESS_RE.search(txt) and not _CLINIC_KEEP_RE.search(txt):
            continue
        if _PHONE_LINE_RE.search(txt) and not _CLINIC_KEEP_RE.search(txt):
            continue

        kept.append(ln)

    return kept, warnings
