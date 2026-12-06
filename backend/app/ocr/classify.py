"""Document type classification: prescription, lab_report, or unknown (05_OCR.md §2.4)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

from rapidfuzz import fuzz

from app.ocr.engine import OcrLine

DocType = Literal["prescription", "lab_report", "unknown"]

CLASSIFY_FUZZY_THRESHOLD = 88.0
MIN_CLASSIFICATION_SCORE = 3

_RX_SINGLE_KEYWORDS = (
    "rx",
    "tab",
    "tablet",
    "cap",
    "capsule",
    "syp",
    "syrup",
    "inj",
    "injection",
    "dr",
    "od",
    "bd",
    "tds",
    "bid",
    "tid",
    "qid",
    "sig",
    "advice",
)
_RX_PHRASES = ("after food", "before food", "with food", "empty stomach")

_LAB_KEYWORDS = (
    "reference",
    "range",
    "result",
    "units",
    "specimen",
    "sample",
    "haemoglobin",
    "hemoglobin",
    "hba1c",
    "glucose",
    "creatinine",
    "lipid",
    "cbc",
    "pathology",
    "laboratory",
)

_DOSE_RE = re.compile(r"\b\d+(?:\.\d+)?\s?(?:mg|mcg|µg|ug|ml|g|iu|%)\b", re.IGNORECASE)
_FREQ_DASH_RE = re.compile(r"\b[0-3]\s?[-–]\s?[0-3]\s?[-–]\s?[0-3](?:\s?[-–]\s?[0-3])?\b")
_TEST_ROW_RE = re.compile(
    r"^[A-Za-z][A-Za-z0-9 \(\)\-/%\.,]+?\s+[<>]?\d+(?:\.\d+)?\s*"
    r"(?:[HLhl\*]|High|Low|Critical)?\s*"
    r"(?:[A-Za-z%µ/\^0-9\.]+(?:/[A-Za-z0-9µ\.]+)?)?\s*"
    r"(?:(?:\d+(?:\.\d+)?\s?[-–]\s?\d+(?:\.\d+)?)|(?:[<>]=?\s?\d+(?:\.\d+)?))?\s*$"
)
_TOKEN_RE = re.compile(r"[A-Za-z0-9]+")


@dataclass(frozen=True)
class ClassificationResult:
    """Document classification output with cue scores."""

    doc_type: DocType
    prescription_score: int
    lab_score: int
    overridden: bool = False


def _token_hits(tokens: list[str], keywords: tuple[str, ...]) -> int:
    hits = 0
    for kw in keywords:
        if len(kw) <= 3:
            # Short medical abbreviations (Rx, Tab, OD, BD, CBC) require exact token match
            if kw in tokens:
                hits += 1
            continue
        if any(t == kw or (len(t) >= 4 and fuzz.WRatio(t, kw) >= CLASSIFY_FUZZY_THRESHOLD) for t in tokens):
            hits += 1
    return hits


def classify_document(
    lines: list[OcrLine],
    *,
    requested_doc_type: str = "auto",
) -> ClassificationResult:
    """Classify OCR lines into `prescription`, `lab_report`, or `unknown`."""
    if requested_doc_type in ("prescription", "lab_report"):
        return ClassificationResult(
            doc_type=requested_doc_type,  # type: ignore[arg-type]
            prescription_score=0,
            lab_score=0,
            overridden=True,
        )

    all_text = "\n".join(ln.text for ln in lines)
    lower_text = all_text.lower()
    tokens = _TOKEN_RE.findall(lower_text)

    rx_score = _token_hits(tokens, _RX_SINGLE_KEYWORDS)
    for phrase in _RX_PHRASES:
        if phrase in lower_text or fuzz.partial_ratio(phrase, lower_text) >= CLASSIFY_FUZZY_THRESHOLD:
            rx_score += 1

    has_dose = bool(_DOSE_RE.search(all_text))
    has_freq = bool(_FREQ_DASH_RE.search(all_text))
    if has_dose and has_freq:
        rx_score += 2

    lab_score = _token_hits(tokens, _LAB_KEYWORDS)
    test_row_matches = sum(1 for ln in lines if _TEST_ROW_RE.match(ln.text.strip()))
    if test_row_matches >= 3:
        lab_score += 2

    if rx_score < MIN_CLASSIFICATION_SCORE and lab_score < MIN_CLASSIFICATION_SCORE:
        return ClassificationResult(
            doc_type="unknown",
            prescription_score=rx_score,
            lab_score=lab_score,
        )

    if rx_score >= lab_score:
        return ClassificationResult(
            doc_type="prescription",
            prescription_score=rx_score,
            lab_score=lab_score,
        )
    return ClassificationResult(
        doc_type="lab_report",
        prescription_score=rx_score,
        lab_score=lab_score,
    )
