"""Conservative formatting normalisation for OCR evaluation."""

from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation

_WHITESPACE_RE = re.compile(r"\s+")
_DASHES_RE = re.compile(r"[–—−]")
_DOSE_RE = re.compile(
    r"\b(\d+(?:\.\d+)?)\s*(mg|mcg|µg|ug|g|ml|iu|%)(?=/|\b)",
    re.IGNORECASE,
)
_DURATION_RE = re.compile(
    r"\b(\d+)\s*(days?|d|weeks?|wks?|months?|mos?)\b",
    re.IGNORECASE,
)
_NUMERIC_FREQ_RE = re.compile(
    r"^\s*([0-3])\s*-\s*([0-3])\s*-\s*([0-3])(?:\s*-\s*([0-3]))?\s*$"
)
_INEQUALITY_SPACE_RE = re.compile(r"^(<=|>=|<|>)\s+")
_REF_RANGE_DASH_RE = re.compile(r"(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)")
_PURE_DECIMAL_RE = re.compile(r"^[+-]?\d+(?:\.\d+)?$")


def normalise_text(value: str) -> str:
    """Lowercase, normalise dashes, and collapse whitespace."""
    cleaned = _DASHES_RE.sub("-", value.strip().lower())
    return _WHITESPACE_RE.sub(" ", cleaned)


def normalise_strength(value: str) -> str:
    """Normalise dose/strength spacing and unit casing without altering quantities."""
    text = normalise_text(value)
    return _DOSE_RE.sub(lambda m: f"{m.group(1)} {m.group(2).lower()}", text)


def normalise_frequency(value: str) -> str:
    """Apply formatting-only normalisation to prescription frequency.

    Normalises dashes and spacing in numeric schedules (e.g. `1 - 0 - 1` -> `1-0-1`)
    without mapping medical abbreviations (e.g. `BD`, `OD`, `TDS`) to numeric patterns.
    """
    text = normalise_text(value)
    match = _NUMERIC_FREQ_RE.match(text)
    if match:
        parts = [p for p in match.groups() if p is not None]
        return "-".join(parts)
    return text


def normalise_duration(value: str) -> str:
    """Normalise spacing between duration count and unit without changing unit words."""
    text = normalise_text(value)
    return _DURATION_RE.sub(lambda m: f"{m.group(1)} {m.group(2).lower()}", text)


def normalise_date(value: str) -> str:
    """Normalise date whitespace and dash formatting."""
    return normalise_text(value)


def normalise_lab_value(value: str) -> str:
    """Normalise spacing around inequalities while preserving decimal digits."""
    text = normalise_text(value)
    return _INEQUALITY_SPACE_RE.sub(r"\1", text)


def normalise_ref_range(value: str) -> str:
    """Normalise spacing around range dashes and inequalities."""
    text = normalise_text(value)
    text = _INEQUALITY_SPACE_RE.sub(r"\1", text)
    return _REF_RANGE_DASH_RE.sub(r"\1-\2", text)


def normalise_field(field_name: str, value: str) -> str:
    """Apply the field-appropriate conservative normaliser."""
    if field_name == "strength":
        return normalise_strength(value)
    if field_name == "frequency":
        return normalise_frequency(value)
    if field_name == "duration":
        return normalise_duration(value)
    if field_name in ("record_date", "sample_date"):
        return normalise_date(value)
    if field_name == "value":
        return normalise_lab_value(value)
    if field_name == "ref_range":
        return normalise_ref_range(value)
    return normalise_text(value)


def _try_decimal(value: str) -> Decimal | None:
    if not _PURE_DECIMAL_RE.match(value):
        return None
    try:
        return Decimal(value)
    except InvalidOperation:
        return None


def fields_match(field_name: str, expected: str, got: str) -> bool:
    """Compare expected and predicted values after conservative normalisation."""
    norm_expected = normalise_field(field_name, expected)
    norm_got = normalise_field(field_name, got)

    if field_name == "value":
        dec_expected = _try_decimal(norm_expected)
        dec_got = _try_decimal(norm_got)
        if dec_expected is not None and dec_got is not None:
            return dec_expected == dec_got

    return norm_expected == norm_got
