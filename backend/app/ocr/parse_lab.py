"""Whitelist-only lab report parser with OCR numeric fix, sanity checks, and column fallback (05_OCR.md §2.6, §4a)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime

from dateutil import parser as dateutil_parser

from app.ocr.confidence import ParsedField, filter_minimised_lines, score_and_flag_field
from app.ocr.dictionaries import (
    LabTestDictionary,
    LabTestEntry,
    get_lab_test_dictionary,
)
from app.ocr.engine import OcrLine, PageOcrResult
from app.ocr.schema import WordRecord

_TEST_ROW_RE = re.compile(
    r"^(?P<test>[A-Za-z][A-Za-z0-9 \(\)\-/%\.,]+?)\s+"
    r"(?P<value>[<>]?\s*[OolIS0-9,\.]+?)\s*"
    r"(?P<flag>[HLhl\*]|(?i:High|Low|Critical))?\s*"
    r"(?P<unit>[A-Za-z%µ/\^0-9\.]+(?:/[A-Za-z0-9µ\.]+)?)?\s*"
    r"(?P<ref>(?:\d+(?:\.\d+)?\s?(?:[-–—]|(?i:to))\s?\d+(?:\.\d+)?)|(?:[<>]=?\s?\d+(?:\.\d+)?))?\s*$"
)
_STRICT_VALUE_RE = re.compile(r"^[<>]?\d+(?:\.\d+)?$")
_HEADER_TEST_RE = re.compile(r"\b(?:test|investigation|parameter)\b", re.IGNORECASE)
_HEADER_RESULT_RE = re.compile(r"\b(?:result|value)\b", re.IGNORECASE)
_FOOTER_RE = re.compile(r"^\s*(?:end\s+of\s+report|interpretation|note\s*:|page\s+\d+)\b", re.IGNORECASE)

_LAB_NAME_RE = re.compile(
    r"\b(?:Laboratory|Lab|Diagnostics|Pathology|Diagnostic\s+Centre|Diagnostic\s+Center|Medical\s+Centre)\b",
    re.IGNORECASE,
)
_REPORT_NAME_RE = re.compile(
    r"\b(?:Panel|Profile|Report|Complete\s+Blood|CBC|Lipid|Thyroid|Liver|Kidney|Renal|Diabetes|Biochemistry)\b",
    re.IGNORECASE,
)
_COLLECTION_DATE_RE = re.compile(
    r"\b(?:collected|sample\s*date|collection\s*date|drawn)\b",
    re.IGNORECASE,
)
_ANY_DATE_LABEL_RE = re.compile(
    r"\b(?:collected|sample\s*date|collection\s*date|reported|report\s*date|date)\b",
    re.IGNORECASE,
)
_ISO_DATE_RE = re.compile(r"\b((?:199\d|20\d{2})[-/](?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01]))\b")
_DMY_NUMERIC_DATE_RE = re.compile(r"\b(\d{1,2})([/\.\-])(\d{1,2})\2((?:199\d|20\d{2}))\b")
_TEXT_DATE_RE = re.compile(
    r"\b(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*[\s,]+\d{4}"
    r"|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4})\b",
    re.IGNORECASE,
)
_REF_RANGE_BOTH_RE = re.compile(
    r"^\s*(\d+(?:\.\d+)?)\s*(?:[-–—]|to)\s*(\d+(?:\.\d+)?)\s*$",
    re.IGNORECASE,
)
_REF_RANGE_UPPER_RE = re.compile(r"^\s*<=?\s*(\d+(?:\.\d+)?)\s*$")
_REF_RANGE_LOWER_RE = re.compile(r"^\s*>=?\s*(\d+(?:\.\d+)?)\s*$")


@dataclass
class ParsedLabItem:
    """Whitelisted lab result item."""

    item_id: str
    test_name: ParsedField
    value: ParsedField
    unit: ParsedField
    ref_range: ParsedField
    flag: str
    test_key: str | None = None
    value_numeric: float | None = None
    ref_low: float | None = None
    ref_high: float | None = None
    ref_text: str = ""
    raw_line: str = ""


@dataclass
class ParsedLabReport:
    """Structured lab report parse output."""

    header: dict[str, ParsedField]
    lab_items: list[ParsedLabItem]
    warnings: list[str]


def clean_ocr_numeric_value(raw_val: str) -> tuple[str, float | None, bool]:
    """Fix common OCR confusions in numeric lab values only (05_OCR.md §2.6)."""
    s = raw_val.strip()
    if not s:
        return "", None, False

    prefix = ""
    if s[0] in ("<", ">"):
        prefix = s[0]
        s = s[1:].strip()

    # Replace comma decimal separator between digits
    fixed = re.sub(r"(?<=\d),(?=\d)", ".", s)
    fixed = (
        fixed.replace("O", "0")
        .replace("o", "0")
        .replace("l", "1")
        .replace("I", "1")
        .replace("S", "5")
        .replace("B", "8")
    )
    fixed = re.sub(r"\s+", "", fixed)
    try:
        num = float(fixed)
    except ValueError:
        return raw_val.strip(), None, False

    was_modified = fixed != s
    return f"{prefix}{fixed}", num, not was_modified


def _parse_ref_bounds(ref_str: str) -> tuple[float | None, float | None]:
    if not ref_str:
        return None, None
    m_both = _REF_RANGE_BOTH_RE.match(ref_str)
    if m_both:
        return float(m_both.group(1)), float(m_both.group(2))
    m_upper = _REF_RANGE_UPPER_RE.match(ref_str)
    if m_upper:
        return None, float(m_upper.group(1))
    m_lower = _REF_RANGE_LOWER_RE.match(ref_str)
    if m_lower:
        return float(m_lower.group(1)), None
    return None, None


def _compute_range_flag(
    num: float | None,
    ref_low: float | None,
    ref_high: float | None,
) -> str:
    if num is None or (ref_low is None and ref_high is None):
        return "unknown"
    if ref_low is not None and num < ref_low:
        return "low"
    if ref_high is not None and num > ref_high:
        return "high"
    return "normal"


def _normalise_printed_flag(raw_flag: str | None) -> str | None:
    if not raw_flag:
        return None
    f = raw_flag.strip().lower()
    if f in ("h", "high"):
        return "high"
    if f in ("l", "low"):
        return "low"
    if f == "critical":
        return "critical"
    return None


def _extract_sample_date(
    lines_with_pages: list[tuple[OcrLine, PageOcrResult]],
    *,
    handwriting: bool,
) -> ParsedField:
    today = datetime.now(UTC).date()
    candidates: list[tuple[int, int, str, bool, OcrLine, PageOcrResult]] = []

    for idx, (ln, page_res) in enumerate(lines_with_pages):
        txt = ln.text
        prio = 2 if _COLLECTION_DATE_RE.search(txt) else (1 if _ANY_DATE_LABEL_RE.search(txt) else 0)

        for m in _ISO_DATE_RE.finditer(txt):
            try:
                dt = dateutil_parser.parse(m.group(1), yearfirst=True).date()
            except (ValueError, OverflowError):
                continue
            if 1990 <= dt.year and dt <= today:
                candidates.append((prio, -idx, dt.isoformat(), False, ln, page_res))

        for m in _DMY_NUMERIC_DATE_RE.finditer(txt):
            d_s, _, m_s, _ = m.groups()
            try:
                dt = dateutil_parser.parse(m.group(0), dayfirst=True).date()
            except (ValueError, OverflowError):
                continue
            if 1990 <= dt.year and dt <= today:
                d_int, m_int = int(d_s), int(m_s)
                ambiguous = (1 <= d_int <= 12) and (1 <= m_int <= 12) and (d_int != m_int)
                candidates.append((prio, -idx, dt.isoformat(), ambiguous, ln, page_res))

        for m in _TEXT_DATE_RE.finditer(txt):
            try:
                dt = dateutil_parser.parse(m.group(1), dayfirst=True).date()
            except (ValueError, OverflowError):
                continue
            if 1990 <= dt.year and dt <= today:
                candidates.append((prio, -idx, dt.isoformat(), False, ln, page_res))

    if not candidates:
        return score_and_flag_field(
            value="",
            words=[],
            page_result=None,
            parse_factor=0.0,
            handwriting=handwriting,
        )

    candidates.sort(key=lambda item: (item[0], item[1]), reverse=True)
    prio, _, iso_date, ambiguous, ln, page_res = candidates[0]
    return score_and_flag_field(
        value=iso_date,
        words=ln.words,
        page_result=page_res,
        parse_factor=1.0 if prio > 0 else 0.9,
        handwriting=handwriting,
        ambiguous_date=ambiguous,
        raw_line=ln.text,
    )


def _extract_lab_header(
    lines_with_pages: list[tuple[OcrLine, PageOcrResult]],
    *,
    handwriting: bool,
) -> dict[str, ParsedField]:
    sample_date = _extract_sample_date(lines_with_pages, handwriting=handwriting)
    lab_name = score_and_flag_field(value="", words=[], page_result=None, parse_factor=0.0, handwriting=handwriting)
    report_name = score_and_flag_field(value="", words=[], page_result=None, parse_factor=0.0, handwriting=handwriting)

    top_slice = lines_with_pages[: max(8, len(lines_with_pages) // 2)]
    lab_candidates: list[tuple[float, int, OcrLine, PageOcrResult]] = []
    for idx, (ln, page_res) in enumerate(top_slice):
        if _LAB_NAME_RE.search(ln.text):
            lab_candidates.append((ln.height, -idx, ln, page_res))
    if lab_candidates:
        lab_candidates.sort(reverse=True)
        _, _, ln, page_res = lab_candidates[0]
        lab_name = score_and_flag_field(
            value=re.sub(r"\s+", " ", ln.text).strip(" ,.-"),
            words=ln.words,
            page_result=page_res,
            parse_factor=0.95,
            handwriting=handwriting,
            raw_line=ln.text,
        )

    for ln, page_res in top_slice:
        if _REPORT_NAME_RE.search(ln.text) and ln.text.strip() != lab_name.value:
            report_name = score_and_flag_field(
                value=re.sub(r"\s+", " ", ln.text).strip(" ,.-"),
                words=ln.words,
                page_result=page_res,
                parse_factor=0.9,
                handwriting=handwriting,
                raw_line=ln.text,
            )
            break

    return {
        "sample_date": sample_date,
        "lab_name": lab_name,
        "report_name": report_name,
    }


def _extract_header_columns(header_line: OcrLine) -> dict[str, float]:
    cols: dict[str, float] = {}
    for w in header_line.words:
        low = w.text.lower().strip(":")
        if low in ("test", "investigation", "parameter", "description"):
            cols.setdefault("test", w.left)
        elif low in ("result", "results", "value", "observed"):
            cols.setdefault("value", w.left)
        elif low in ("unit", "units"):
            cols.setdefault("unit", w.left)
        elif low in ("reference", "ref", "range", "normal", "biological"):
            cols.setdefault("ref", w.left)
    return cols


def _split_row_by_columns(
    line: OcrLine,
    col_x: dict[str, float],
) -> tuple[str, str, str, str, str] | None:
    if not line.words or "test" not in col_x or "value" not in col_x:
        return None
    val_x = col_x["value"]
    unit_x = col_x.get("unit")
    ref_x = col_x.get("ref")

    # Group contiguous word clusters separated by large horizontal gaps when header spans shift slightly
    test_tokens: list[str] = []
    value_tokens: list[str] = []
    unit_tokens: list[str] = []
    ref_tokens: list[str] = []

    val_cutoff = (col_x["test"] + val_x) / 2.0
    unit_cutoff = ((val_x + unit_x) / 2.0) if unit_x else (val_x + 120.0)
    ref_cutoff = ((unit_x + ref_x) / 2.0) if (unit_x and ref_x) else ((val_x + ref_x) / 2.0 if ref_x else 1e9)

    for w in line.words:
        cx = w.left + (w.width / 2.0)
        if cx < val_cutoff:
            test_tokens.append(w.text)
        elif cx < unit_cutoff:
            value_tokens.append(w.text)
        elif cx < ref_cutoff:
            unit_tokens.append(w.text)
        else:
            ref_tokens.append(w.text)

    test_s = " ".join(test_tokens).strip()
    val_s = " ".join(value_tokens).strip()
    if not test_s or not val_s:
        return None

    # Peel trailing H/L flag if stuck inside value_tokens
    flag_s = ""
    parts = val_s.split()
    if len(parts) >= 2 and _normalise_printed_flag(parts[-1]) is not None:
        flag_s = parts[-1]
        val_s = " ".join(parts[:-1])

    return test_s, val_s, flag_s, " ".join(unit_tokens).strip(), " ".join(ref_tokens).strip()


def _words_for_text(words: list[WordRecord], text: str) -> list[WordRecord]:
    if not text or not words:
        return []
    tokens = [t.lower() for t in text.split() if t]
    matched = [w for w in words if any(tok in w.text.lower() or w.text.lower() in tok for tok in tokens)]
    return matched or words


def parse_lab_report(
    page_results: list[PageOcrResult],
    *,
    handwriting: bool = False,
    account_name: str | None = None,
    lab_dict: LabTestDictionary | None = None,
) -> ParsedLabReport:
    """Parse whitelisted lab report header and test rows (05_OCR.md §2.6)."""
    active_dict = lab_dict or get_lab_test_dictionary()
    raw_pairs: list[tuple[OcrLine, PageOcrResult]] = []
    warnings: list[str] = []

    for page_res in page_results:
        kept, page_warnings = filter_minimised_lines(page_res.lines, account_name=account_name)
        for ln in kept:
            raw_pairs.append((ln, page_res))
        for w in page_warnings:
            if w not in warnings:
                warnings.append(w)

    header = _extract_lab_header(raw_pairs, handwriting=handwriting)
    lab_items: list[ParsedLabItem] = []

    # Locate table regions per page or across lines
    header_idx: int | None = None
    col_x: dict[str, float] = {}
    for idx, (ln, _) in enumerate(raw_pairs):
        if _HEADER_TEST_RE.search(ln.text) and _HEADER_RESULT_RE.search(ln.text):
            header_idx = idx
            col_x = _extract_header_columns(ln)
            break

    start_idx = (header_idx + 1) if header_idx is not None else 0
    candidate_pairs = raw_pairs[start_idx:]

    for ln, page_res in candidate_pairs:
        txt = re.sub(r"\s+", " ", ln.text.strip())
        if not txt:
            continue
        if header_idx is not None and _FOOTER_RE.match(txt):
            break
        if _HEADER_TEST_RE.search(txt) and _HEADER_RESULT_RE.search(txt):
            col_x = _extract_header_columns(ln)
            continue

        parse_factor = 1.0
        m = _TEST_ROW_RE.match(txt)
        col_split = _split_row_by_columns(ln, col_x) if col_x else None
        use_regex = m is not None
        if m is not None and col_split is not None:
            candidate_test = (m.group("test") or "").strip(" :-")
            # Avoid regex backtracking where `test` swallows an earlier value/unit
            if re.search(r"\s\d+(?:\.\d+)?\s", candidate_test):
                use_regex = False

        if use_regex and m is not None:
            raw_test = (m.group("test") or "").strip(" :-")
            raw_val = (m.group("value") or "").strip()
            printed_flag_raw = m.group("flag")
            raw_unit = (m.group("unit") or "").strip()
            raw_ref = (m.group("ref") or "").strip()
            # Peel trailing H/L flag if attached to numeric value (e.g. "10.9L")
            if not printed_flag_raw:
                m_hl = re.match(r"^([<>]?\s*[OolIS0-9,\.]+?)\s*([HLhl])$", raw_val)
                if m_hl:
                    raw_val = m_hl.group(1).strip()
                    printed_flag_raw = m_hl.group(2)
            # Ensure value actually contains digits or OCR-confused numeric chars, not pure words
            if not re.search(r"[\dOolIS]", raw_val):
                continue
        else:
            if col_split is None:
                col_split = _split_row_by_columns(ln, col_x)
            if col_split is None:
                continue
            raw_test, raw_val, printed_flag_raw, raw_unit, raw_ref = col_split
            parse_factor = 0.85

        test_match = active_dict.match(raw_test)
        # Skip non-test lines that happen to end in numbers (e.g. dates/page numbers) if not strict regex
        if parse_factor < 1.0 and test_match.entry is None and not re.search(r"\d", raw_val):
            continue

        canonical_test_name = test_match.display_name if test_match.display_name else raw_test
        cleaned_val, num_val, was_clean_numeric = clean_ocr_numeric_value(raw_val)
        if num_val is None:
            # Not a valid numeric row if even OCR confusion cleaning fails and regex wasn't strict
            if parse_factor < 1.0:
                continue
            val_parse_factor = 0.0
        else:
            val_parse_factor = parse_factor if (was_clean_numeric and _STRICT_VALUE_RE.match(cleaned_val)) else min(parse_factor, 0.85)

        entry: LabTestEntry | None = test_match.entry
        sanity_failed = False
        if num_val is not None and entry is not None:
            if entry.plausible_min is not None and num_val < entry.plausible_min:
                sanity_failed = True
            if entry.plausible_max is not None and num_val > entry.plausible_max:
                sanity_failed = True

        # Reference range: printed preferred; fallback to dictionary default labelled "default range"
        ref_text = ""
        if raw_ref:
            ref_val = re.sub(r"\s*(?:[-–—]|to)\s*", "-", raw_ref, flags=re.IGNORECASE)
            ref_low, ref_high = _parse_ref_bounds(ref_val)
            ref_text = ref_val
            ref_pf = parse_factor
        elif entry is not None and (entry.default_ref_low is not None or entry.default_ref_high is not None):
            low_s = f"{entry.default_ref_low:g}" if entry.default_ref_low is not None else ""
            high_s = f"{entry.default_ref_high:g}" if entry.default_ref_high is not None else ""
            ref_val = f"{low_s}-{high_s}".strip("-")
            ref_low, ref_high = entry.default_ref_low, entry.default_ref_high
            ref_text = "default range"
            ref_pf = 0.7
        else:
            ref_val = ""
            ref_low, ref_high = None, None
            ref_pf = 0.0

        computed_flag = _compute_range_flag(num_val, ref_low, ref_high)
        printed_flag = _normalise_printed_flag(printed_flag_raw)
        flag_disagreement = False
        if printed_flag is not None:
            if computed_flag in ("low", "high") and printed_flag in ("low", "high") and printed_flag != computed_flag or computed_flag == "normal" and printed_flag in ("low", "high", "critical"):
                flag_disagreement = True
            final_flag = printed_flag
        else:
            final_flag = computed_flag

        if not raw_unit and entry is not None:
            unit_val = ""
            unit_pf = 0.0
        else:
            unit_val = raw_unit
            unit_pf = parse_factor if raw_unit else 0.0

        test_field = score_and_flag_field(
            value=canonical_test_name,
            words=_words_for_text(ln.words, raw_test),
            page_result=page_res,
            parse_factor=parse_factor,
            required=True,
            handwriting=handwriting,
            raw=raw_test if raw_test != canonical_test_name else None,
            raw_line=txt,
        )
        value_field = score_and_flag_field(
            value=cleaned_val,
            words=_words_for_text(ln.words, raw_val),
            page_result=page_res,
            parse_factor=val_parse_factor,
            required=True,
            handwriting=handwriting,
            sanity_failed=sanity_failed,
            flag_disagreement=flag_disagreement,
            raw=raw_val if raw_val != cleaned_val else None,
            raw_line=txt,
        )
        unit_field = score_and_flag_field(
            value=unit_val,
            words=_words_for_text(ln.words, unit_val) if unit_val else [],
            page_result=page_res,
            parse_factor=unit_pf,
            required=False,
            handwriting=handwriting,
            raw_line=txt,
        )
        ref_field = score_and_flag_field(
            value=ref_val,
            words=_words_for_text(ln.words, raw_ref) if raw_ref else [],
            page_result=page_res,
            parse_factor=ref_pf,
            required=False,
            handwriting=handwriting,
            text=ref_text if ref_text == "default range" else None,
            raw_line=txt,
        )

        lab_items.append(
            ParsedLabItem(
                item_id=f"tmp-{len(lab_items) + 1}",
                test_name=test_field,
                value=value_field,
                unit=unit_field,
                ref_range=ref_field,
                flag=final_flag,
                test_key=entry.test_key if entry is not None else None,
                value_numeric=num_val,
                ref_low=ref_low,
                ref_high=ref_high,
                ref_text=ref_text,
                raw_line=txt,
            )
        )

    return ParsedLabReport(
        header=header,
        lab_items=lab_items,
        warnings=warnings,
    )
