"""Whitelist-only prescription parser (05_OCR.md §2.5, §4a, §10.3)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime

from dateutil import parser as dateutil_parser
from rapidfuzz import fuzz

from app.ocr.confidence import ParsedField, filter_minimised_lines, score_and_flag_field
from app.ocr.dictionaries import DrugDictionary, get_drug_dictionary
from app.ocr.engine import OcrLine, PageOcrResult
from app.ocr.schema import WordRecord

_MONTH_NAME_RE = re.compile(
    r"\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|"
    r"january|february|march|april|june|july|august|september|october|november|december)\b",
    re.IGNORECASE,
)
_ISO_DATE_RE = re.compile(r"\b((?:199\d|20\d{2})[-/](?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01]))\b")
_DMY_NUMERIC_DATE_RE = re.compile(
    r"\b(\d{1,2})([/\.\-])(\d{1,2})\2((?:199\d|20\d{2}))\b"
)
_TEXT_DATE_RE = re.compile(
    r"\b(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*[\s,]+\d{4}"
    r"|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4})\b",
    re.IGNORECASE,
)
_DATE_LABEL_RE = re.compile(r"\b(?:date|dt)\b", re.IGNORECASE)

_DOCTOR_RE = re.compile(
    r"^\s*(?P<doc>(?:Dr\.?|Doctor)\s+[A-Z][A-Za-z\.\s]{1,50}?)(?=\s+(?:MBBS|MD|MS|DNB|DM|BAMS|BHMS|Reg\.?\s*No|MCI)\b|,|$)",
    re.IGNORECASE,
)
_CLINIC_RE = re.compile(
    r"\b(?:Clinic|Hospital|Centre|Center|Nursing\s+Home|Medical(?:\s+(?:Centre|Center|Clinic|Care|Trust))?)\b",
    re.IGNORECASE,
)

_RX_MARKER_RE = re.compile(r"^\s*(?:Rx|℞|R/)\b", re.IGNORECASE)
_MED_PREFIX_LINE_RE = re.compile(
    r"^\s*(?:(?P<bullet>\d+[\.\)])\s*)?"
    r"(?P<prefix>Tab|Tablet|Tablets|Cap|Capsule|Capsules|Syp|Syrup|Inj|Injection|Oint|Ointment|Drops?|Gel|Cream|Inhaler|Susp)\.?\s+"
    r"(?P<body>.+)$",
    re.IGNORECASE,
)
_NUMBERED_LINE_RE = re.compile(r"^\s*\d+[\.\)]\s+(?P<body>[A-Za-z].+)$")

_STRENGTH_RE = re.compile(
    r"\b\d+(?:\.\d+)?\s?(?:mg|mcg|µg|ug|g|ml|iu|%)(?:\s*/\s*\d+\s?ml)?(?=$|[\s,;\)])",
    re.IGNORECASE,
)
_FREQ_DASH_RE = re.compile(r"\b([0-3])\s?[-–—]\s?([0-3])\s?[-–—]\s?([0-3])(?:\s?[-–—]\s?([0-3]))?\b")
_FREQ_CODE_RE = re.compile(r"\b(OD|QD|BD|BID|TDS|TID|QID|HS|SOS|PRN|STAT)\b", re.IGNORECASE)
_FREQ_PHRASE_RE = re.compile(
    r"\b(once\s+(?:daily|a\s+day|per\s+day)|one\s+(?:daily|a\s+day|per\s+day)|"
    r"twice\s+(?:daily|a\s+day|per\s+day)|two\s+times\s+(?:daily|a\s+day|per\s+day)|"
    r"thrice\s+(?:daily|a\s+day|per\s+day)|three\s+times\s+(?:daily|a\s+day|per\s+day)|"
    r"four\s+times\s+(?:daily|a\s+day|per\s+day)|(?:1|one)\s+tab(?:let)?\s+thrice|"
    r"at\s+bedtime|as\s+needed|if\s+needed)\b",
    re.IGNORECASE,
)
_FREQ_UNPARSED_HINT_RE = re.compile(
    r"\b(?:daily|every\s+(?:other\s+day|day|\d+\s*hours?)|"
    r"(?:once|twice|thrice|one|two|three)\s+times?(?:\s+(?:a\s+day|per\s+day|weekly))?)\b",
    re.IGNORECASE,
)
_DURATION_RE = re.compile(
    r"(?:(?:x|for)\s*)?\b(\d+)\s*(days?|d|weeks?|wks?|months?|mos?)\b",
    re.IGNORECASE,
)
_DURATION_UNPARSED_HINT_RE = re.compile(
    r"\b(?:for|x)\s+\w+(?:\s+\w+)?\s+(?:days?|weeks?|months?)\b",
    re.IGNORECASE,
)
_TIMING_CANDIDATES = (
    ("Before food", "before food"),
    ("Before food", "before meals"),
    ("After food", "after food"),
    ("After food", "after meals"),
    ("With food", "with food"),
    ("With food", "with meals"),
    ("Empty stomach", "empty stomach"),
    ("Before breakfast", "before breakfast"),
    ("Bedtime", "bedtime"),
    ("Morning", "morning"),
    ("Night", "night"),
)
_NON_MED_LINE_RE = re.compile(
    r"^\s*(?:advice|diagnosis|c/o|h/o|k/c/o|o/e|bp|pulse|temp|spo2|weight|height|"
    r"follow\s*(?:up|these\s+instructions|instructions)|review\s+after|return\s+for|"
    r"instructions?|signature|reg\.?\s*no|page\s+\d+|end\s+of\s+(?:prescription|report))\b",
    re.IGNORECASE,
)
_INSTRUCTION_START_RE = re.compile(
    r"^\s*(?:take|use|apply|continue|stop|avoid|return|review|follow|please|do\s+not)\b",
    re.IGNORECASE,
)
_TIMING_RE = re.compile(
    r"\b(?:before\s+food|after\s+food|with\s+food|empty\s+stomach|at\s+bedtime|bedtime|"
    r"before\s+breakfast|morning|night)\b",
    re.IGNORECASE,
)
_TIMING_UNPARSED_HINT_RE = re.compile(
    r"\b(?:before|after|with|without)\s+(?:food|meals?|breakfast|lunch|dinner|sleep)\b|"
    r"\bempty\s+stomach\b",
    re.IGNORECASE,
)
_TABLE_LABELS = {
    "medicine": "drug_name",
    "medication": "drug_name",
    "drug": "drug_name",
    "name": "drug_name",
    "sno": "_ignore",
    "serial": "_ignore",
    "number": "_ignore",
    "no": "_ignore",
    "qty": "_ignore",
    "quantity": "_ignore",
    "note": "_ignore",
    "notes": "_ignore",
    "remark": "_ignore",
    "remarks": "_ignore",
    "strength": "strength",
    "dose": "strength",
    "dosage": "strength",
    "frequency": "frequency",
    "freq": "frequency",
    "duration": "duration",
    "period": "duration",
    "timing": "timing",
    "time": "timing",
    "when": "timing",
    "instruction": "timing",
    "instructions": "timing",
}

_FORM_MAP = {
    "tab": "tablet",
    "tablet": "tablet",
    "tablets": "tablet",
    "cap": "capsule",
    "capsule": "capsule",
    "capsules": "capsule",
    "syp": "syrup",
    "syrup": "syrup",
    "susp": "syrup",
    "inj": "injection",
    "injection": "injection",
    "oint": "ointment",
    "ointment": "ointment",
    "drop": "drops",
    "drops": "drops",
    "gel": "gel",
    "cream": "cream",
    "inhaler": "inhaler",
}

_FREQ_CODE_TO_TEXT = {
    "OD": "Once daily",
    "QD": "Once daily",
    "BD": "Twice daily",
    "BID": "Twice daily",
    "TDS": "Thrice daily",
    "TID": "Thrice daily",
    "QID": "Four times daily",
    "HS": "At bedtime",
    "SOS": "If needed",
    "PRN": "If needed",
    "STAT": "Immediately",
}

_DASH_FREQ_TO_TEXT = {
    "1-0-0": "Morning",
    "0-1-0": "Afternoon",
    "0-0-1": "Night",
    "1-0-1": "Morning and night",
    "1-1-0": "Morning and afternoon",
    "0-1-1": "Afternoon and night",
    "1-1-1": "Morning, afternoon and night",
    "1-1-1-1": "Four times daily",
}


@dataclass
class ParsedPrescriptionItem:
    """Whitelisted prescription item fields plus `form` for evaluation/records."""

    item_id: str
    fields: dict[str, ParsedField]
    raw_line: str


@dataclass
class ParsedPrescription:
    """Structured prescription parse output before API/eval adaptation."""

    header: dict[str, ParsedField]
    items: list[ParsedPrescriptionItem]
    warnings: list[str]


def _words_matching_substring(words: list[WordRecord], substring: str) -> list[WordRecord]:
    if not substring.strip() or not words:
        return []
    tokens = [t.lower() for t in re.findall(r"[A-Za-z0-9\.\-/]+", substring)]
    if not tokens:
        return []
    matched: list[WordRecord] = []
    for w in words:
        w_norm = re.sub(r"[^A-Za-z0-9\.\-/]", "", w.text).lower()
        if w_norm and any(tok in w_norm or w_norm in tok for tok in tokens):
            matched.append(w)
    return matched or words


def _extract_date(
    lines_with_pages: list[tuple[OcrLine, PageOcrResult]],
    *,
    handwriting: bool,
) -> ParsedField:
    today = datetime.now(UTC).date()
    candidates: list[tuple[int, int, str, bool, OcrLine, PageOcrResult]] = []

    for idx, (ln, page_res) in enumerate(lines_with_pages):
        txt = ln.text
        has_label = 1 if _DATE_LABEL_RE.search(txt) else 0

        for match in _ISO_DATE_RE.finditer(txt):
            raw_s = match.group(1)
            try:
                dt = dateutil_parser.parse(raw_s, yearfirst=True).date()
            except (ValueError, OverflowError):
                continue
            if 1990 <= dt.year and dt <= today:
                candidates.append((has_label, -idx, dt.isoformat(), False, ln, page_res))

        for match in _DMY_NUMERIC_DATE_RE.finditer(txt):
            d_s, _, m_s, _y_s = match.groups()
            raw_s = match.group(0)
            try:
                dt = dateutil_parser.parse(raw_s, dayfirst=True).date()
            except (ValueError, OverflowError):
                continue
            if 1990 <= dt.year and dt <= today:
                d_int, m_int = int(d_s), int(m_s)
                ambiguous = (1 <= d_int <= 12) and (1 <= m_int <= 12) and (d_int != m_int)
                candidates.append((has_label, -idx, dt.isoformat(), ambiguous, ln, page_res))

        for match in _TEXT_DATE_RE.finditer(txt):
            raw_s = match.group(1)
            try:
                dt = dateutil_parser.parse(raw_s, dayfirst=True).date()
            except (ValueError, OverflowError):
                continue
            if 1990 <= dt.year and dt <= today:
                candidates.append((has_label, -idx, dt.isoformat(), False, ln, page_res))

    if not candidates:
        return score_and_flag_field(
            value="",
            words=[],
            page_result=None,
            parse_factor=0.0,
            required=False,
            handwriting=handwriting,
        )

    # Prefer line with "Date" label, then topmost line
    candidates.sort(key=lambda item: (item[0], item[1]), reverse=True)
    has_label, _, iso_date, ambiguous, ln, page_res = candidates[0]
    return score_and_flag_field(
        value=iso_date,
        words=ln.words,
        page_result=page_res,
        parse_factor=1.0 if has_label else 0.9,
        required=False,
        handwriting=handwriting,
        ambiguous_date=ambiguous,
        raw_line=ln.text,
    )


def _extract_doctor_and_clinic(
    lines_with_pages: list[tuple[OcrLine, PageOcrResult]],
    *,
    handwriting: bool,
) -> tuple[ParsedField, ParsedField]:
    doc_field = score_and_flag_field(
        value="",
        words=[],
        page_result=None,
        parse_factor=0.0,
        handwriting=handwriting,
    )
    clinic_field = score_and_flag_field(
        value="",
        words=[],
        page_result=None,
        parse_factor=0.0,
        handwriting=handwriting,
    )

    total_lines = max(1, len(lines_with_pages))
    reg_line_idx = next(
        (i for i, (ln, _) in enumerate(lines_with_pages) if re.search(r"\b(?:Reg\.?\s*No|MBBS|MD|MS)\b", ln.text, re.IGNORECASE)),
        None,
    )

    for idx, (ln, page_res) in enumerate(lines_with_pages):
        is_top_quarter = (idx < max(3, int(total_lines * 0.25))) or (
            page_res.transform.orig_height > 0 and (ln.top / max(1, page_res.transform.proc_height)) <= 0.28
        )
        before_reg = reg_line_idx is not None and idx <= reg_line_idx
        if doc_field.value == "" and (is_top_quarter or before_reg):
            m = _DOCTOR_RE.match(ln.text.strip())
            if m:
                doc_name = re.sub(r"\s+", " ", m.group("doc")).strip(" ,.-")
                doc_words = _words_matching_substring(ln.words, doc_name)
                doc_field = score_and_flag_field(
                    value=doc_name,
                    words=doc_words,
                    page_result=page_res,
                    parse_factor=1.0,
                    handwriting=handwriting,
                    raw_line=ln.text,
                )

    # Clinic/hospital: largest/topmost matching line
    clinic_candidates: list[tuple[float, int, OcrLine, PageOcrResult]] = []
    for idx, (ln, page_res) in enumerate(lines_with_pages[: max(8, int(total_lines * 0.45))]):
        if _CLINIC_RE.search(ln.text):
            clinic_candidates.append((ln.height, -idx, ln, page_res))
    if clinic_candidates:
        clinic_candidates.sort(reverse=True)
        _, _, ln, page_res = clinic_candidates[0]
        clinic_val = re.sub(r"\s+", " ", ln.text).strip(" ,.-")
        clinic_field = score_and_flag_field(
            value=clinic_val,
            words=ln.words,
            page_result=page_res,
            parse_factor=0.95,
            handwriting=handwriting,
            raw_line=ln.text,
        )

    return doc_field, clinic_field


def _extract_timing(text: str, *, fuzzy_threshold: float = 85.0) -> str:
    lower = text.lower()
    for canonical, needle in _TIMING_CANDIDATES:
        if needle in lower:
            return canonical

    words = re.findall(r"[a-z]+", lower)
    bigrams = [" ".join(words[i : i + 2]) for i in range(len(words) - 1)] + words
    best_label = ""
    best_score = 0.0
    for canonical, needle in _TIMING_CANDIDATES:
        for cand in bigrams:
            score = fuzz.WRatio(cand, needle)
            if score >= fuzzy_threshold and score > best_score:
                best_score = score
                best_label = canonical
    return best_label


def _extract_frequency(text: str) -> tuple[str, str | None, float, str]:
    m_dash = _FREQ_DASH_RE.search(text)
    if m_dash:
        parts = [p for p in m_dash.groups() if p is not None]
        code = "-".join(parts)
        return code, _DASH_FREQ_TO_TEXT.get(code), 1.0, m_dash.group(0)

    m_code = _FREQ_CODE_RE.search(text)
    if m_code:
        code = m_code.group(1).upper()
        return code, _FREQ_CODE_TO_TEXT.get(code), 1.0, m_code.group(0)

    m_phrase = _FREQ_PHRASE_RE.search(text)
    if m_phrase:
        phrase = re.sub(r"\s+", " ", m_phrase.group(1).strip())
        low = phrase.lower()
        if "once" in low or re.match(r"one\s+(?:daily|a\s+day)", low):
            return "1-0-0", _DASH_FREQ_TO_TEXT["1-0-0"], 0.9, m_phrase.group(1)
        if "twice" in low or "two times" in low:
            return "1-0-1", _DASH_FREQ_TO_TEXT["1-0-1"], 0.9, m_phrase.group(1)
        if "thrice" in low or "three times" in low:
            return "1-1-1", _DASH_FREQ_TO_TEXT["1-1-1"], 0.9, m_phrase.group(1)
        if "four times" in low:
            return "1-1-1-1", _DASH_FREQ_TO_TEXT["1-1-1-1"], 0.9, m_phrase.group(1)
        if "bedtime" in low:
            return "HS", "At bedtime", 0.9, m_phrase.group(1)
        if "needed" in low:
            return "SOS", "If needed", 0.9, m_phrase.group(1)
        return phrase, phrase.capitalize(), 0.85, m_phrase.group(1)

    return "", None, 0.0, ""


def _normalise_duration(raw_match: re.Match[str]) -> str:
    count = raw_match.group(1)
    unit_raw = raw_match.group(2).lower()
    if unit_raw in ("d", "day", "days"):
        unit = "day" if count == "1" else "days"
    elif unit_raw in ("wk", "wks", "week", "weeks"):
        unit = "week" if count == "1" else "weeks"
    else:
        unit = "month" if count == "1" else "months"
    return f"{count} {unit}"


def _extract_drug_candidate_text(body: str) -> str:
    # Stop before strength, dash frequency, frequency code, or duration
    cut_positions: list[int] = []
    for regex in (
        _STRENGTH_RE,
        _FREQ_DASH_RE,
        _FREQ_CODE_RE,
        _FREQ_PHRASE_RE,
        _FREQ_UNPARSED_HINT_RE,
        _DURATION_RE,
        _DURATION_UNPARSED_HINT_RE,
        _TIMING_RE,
        _TIMING_UNPARSED_HINT_RE,
    ):
        m = regex.search(body)
        if m:
            cut_positions.append(m.start())
    raw_name = body[: min(cut_positions)] if cut_positions else body
    return re.sub(r"\s+", " ", raw_name).strip(" ,.-:;")


def _table_header_columns(line: OcrLine) -> dict[str, float] | None:
    """Return x anchors for medicine table columns, or None for ordinary text."""
    anchors: dict[str, float] = {}
    has_medicine_label = False
    for word in line.words:
        token = re.sub(r"[^a-z]", "", word.text.lower())
        if token in {"medicine", "medication", "drug"}:
            has_medicine_label = True
        field_name = _TABLE_LABELS.get(token)
        if field_name is not None:
            if field_name == "_ignore":
                field_name = f"_ignore_{token}_{word.left:g}"
            anchors[field_name] = min(anchors.get(field_name, word.left), word.left)
    if not has_medicine_label or "drug_name" not in anchors or len(anchors) < 3:
        return None
    return anchors


def _split_table_columns(
    line: OcrLine,
    anchors: dict[str, float],
) -> dict[str, tuple[str, list[WordRecord]]]:
    ordered = sorted(anchors.items(), key=lambda item: item[1])
    cells: dict[str, list[WordRecord]] = {field_name: [] for field_name in anchors}
    for word in line.words:
        word_center = word.left + (word.width / 2.0)
        col_index = 0
        for idx in range(len(ordered) - 1):
            boundary = (ordered[idx][1] + ordered[idx + 1][1]) / 2.0
            if word_center >= boundary:
                col_index = idx + 1
        cells[ordered[col_index][0]].append(word)
    return {
        field_name: (
            " ".join(word.text for word in sorted(words, key=lambda word: word.left)),
            sorted(words, key=lambda word: word.left),
        )
        for field_name, words in cells.items()
    }


def _line_body(text: str) -> str:
    body = text.strip()
    prefix = _MED_PREFIX_LINE_RE.match(body)
    if prefix:
        return prefix.group("body")
    numbered = _NUMBERED_LINE_RE.match(body)
    if numbered:
        return numbered.group("body")
    return body


def _has_medicine_details(text: str) -> bool:
    return any(
        regex.search(text)
        for regex in (
            _STRENGTH_RE,
            _FREQ_DASH_RE,
            _FREQ_CODE_RE,
            _FREQ_PHRASE_RE,
            _FREQ_UNPARSED_HINT_RE,
            _DURATION_RE,
            _DURATION_UNPARSED_HINT_RE,
            _TIMING_RE,
            _TIMING_UNPARSED_HINT_RE,
        )
    )


def _is_non_medicine_line(text: str) -> bool:
    body = _line_body(text)
    return bool(
        _NON_MED_LINE_RE.match(body)
        or _INSTRUCTION_START_RE.match(body)
        or _CLINIC_RE.search(text)
    )


def _looks_like_medicine_line(
    line: OcrLine,
    *,
    after_rx: bool,
    drug_dict: DrugDictionary,
    table_cells: dict[str, tuple[str, list[WordRecord]]] | None = None,
) -> tuple[bool, str, float]:
    txt = line.text.strip()
    if not txt:
        return False, "", 0.0

    medicine_cell = table_cells.get("drug_name", ("", []))[0] if table_cells else txt
    candidate_text = medicine_cell if table_cells else txt
    if _is_non_medicine_line(candidate_text):
        return False, "", 0.0
    if table_cells is None and _CLINIC_RE.search(txt):
        return False, "", 0.0

    m_prefix = _MED_PREFIX_LINE_RE.match(medicine_cell.strip())
    if m_prefix:
        prefix_key = m_prefix.group("prefix").lower()
        body = m_prefix.group("body")
        if _INSTRUCTION_START_RE.match(body) or not re.search(r"[A-Za-z]", _extract_drug_candidate_text(body)):
            return False, "", 0.0
        return True, _FORM_MAP.get(prefix_key, ""), 1.0

    m_num = _NUMBERED_LINE_RE.match(txt)
    if m_num:
        numbered_body = m_num.group("body")
        if _INSTRUCTION_START_RE.match(numbered_body):
            return False, "", 0.0
        name_candidate = _extract_drug_candidate_text(numbered_body)
        details_present = _has_medicine_details(numbered_body)
        match = drug_dict.match(name_candidate)
        if (details_present and re.search(r"[A-Za-z]", name_candidate)) or match.score >= 92.0:
            return True, "", 0.9

    if table_cells:
        cell_name = _line_body(medicine_cell)
        name_candidate = _extract_drug_candidate_text(cell_name)
        details_present = _has_medicine_details(txt)
        match = drug_dict.match(name_candidate)
        if re.search(r"[A-Za-z]", name_candidate) and (match.score >= 85.0 or details_present):
            return True, "", 0.85

    if after_rx:
        candidate = _extract_drug_candidate_text(_line_body(txt))
        if candidate and drug_dict.match(candidate).score >= 92.0:
            return True, "", 0.85

    return False, "", 0.0


def parse_prescription(
    page_results: list[PageOcrResult],
    *,
    handwriting: bool = False,
    account_name: str | None = None,
    drug_dict: DrugDictionary | None = None,
) -> ParsedPrescription:
    """Parse whitelisted prescription header and medicine items from OCR pages."""
    active_dict = drug_dict or get_drug_dictionary()

    raw_pairs: list[tuple[OcrLine, PageOcrResult]] = []
    all_warnings: list[str] = []
    for page_res in page_results:
        kept_lines, page_warnings = filter_minimised_lines(
            page_res.lines,
            account_name=account_name,
        )
        for ln in kept_lines:
            raw_pairs.append((ln, page_res))
        for w in page_warnings:
            if w not in all_warnings:
                all_warnings.append(w)

    table_context_by_index: dict[int, dict[str, float]] = {}
    active_columns: dict[str, float] | None = None
    active_page: int | None = None
    for idx, (ln, page_res) in enumerate(raw_pairs):
        if page_res.page_number != active_page:
            active_page = page_res.page_number
            active_columns = None
        header_columns = _table_header_columns(ln)
        if header_columns is not None:
            active_columns = header_columns
            continue
        if _is_non_medicine_line(ln.text) and not _has_medicine_details(ln.text):
            active_columns = None
            continue
        if active_columns is not None:
            table_context_by_index[idx] = active_columns

    record_date = _extract_date(raw_pairs, handwriting=handwriting)
    doctor_name, clinic_name = _extract_doctor_and_clinic(raw_pairs, handwriting=handwriting)

    items: list[ParsedPrescriptionItem] = []
    after_rx = any(_RX_MARKER_RE.match(ln.text) for ln, _ in raw_pairs)
    seen_rx = not after_rx

    i = 0
    while i < len(raw_pairs):
        ln, page_res = raw_pairs[i]
        if _RX_MARKER_RE.match(ln.text):
            seen_rx = True
            i += 1
            continue

        table_cells = (
            _split_table_columns(ln, table_context_by_index[i])
            if i in table_context_by_index
            else None
        )
        if table_cells is not None:
            table_name = _extract_drug_candidate_text(
                _line_body(table_cells.get("drug_name", ("", []))[0])
            )
            table_name_tokens = re.findall(r"[A-Za-z0-9]+", table_name.lower())
            if not any(token not in _FORM_MAP for token in table_name_tokens):
                table_cells = None
        is_med, form_val, parse_factor = _looks_like_medicine_line(
            ln,
            after_rx=seen_rx,
            drug_dict=active_dict,
            table_cells=table_cells,
        )
        if not is_med:
            i += 1
            continue

        combined_lines = [ln]
        next_index = i + 1
        while next_index < len(raw_pairs):
            next_ln, next_page = raw_pairs[next_index]
            if next_page.page_number != page_res.page_number or _RX_MARKER_RE.match(next_ln.text):
                break

            next_table_cells = (
                _split_table_columns(next_ln, table_context_by_index[next_index])
                if next_index in table_context_by_index
                else None
            )
            next_is_med, _, _ = _looks_like_medicine_line(
                next_ln,
                after_rx=seen_rx,
                drug_dict=active_dict,
                table_cells=next_table_cells,
            )
            if next_is_med:
                break

            has_med_detail = _has_medicine_details(next_ln.text) or bool(_extract_timing(next_ln.text))
            explicit_dose_instruction = bool(
                re.match(r"^\s*(?:take|use|apply|continue|stop|avoid)\b", next_ln.text, re.IGNORECASE)
            ) and has_med_detail
            if _is_non_medicine_line(next_ln.text) and not explicit_dose_instruction:
                break

            is_indented = next_ln.left > ln.left + 15.0
            lacks_bullet = not _NUMBERED_LINE_RE.match(next_ln.text) and not _MED_PREFIX_LINE_RE.match(next_ln.text)
            if has_med_detail or (len(combined_lines) == 1 and is_indented and lacks_bullet):
                combined_lines.append(next_ln)
                i = next_index
                next_index += 1
                continue
            break

        combined_text = " ".join(l.text for l in combined_lines)
        combined_words = [w for l in combined_lines for w in l.words]

        # Strip numbering/prefix for body extraction
        body = combined_text
        m_prefix = _MED_PREFIX_LINE_RE.match(combined_text)
        if m_prefix:
            body = m_prefix.group("body")
        else:
            m_num = _NUMBERED_LINE_RE.match(combined_text)
            if m_num:
                body = m_num.group("body")

        if table_cells is not None:
            name_text, name_words = table_cells.get("drug_name", ("", []))
            raw_drug_str = _extract_drug_candidate_text(_line_body(name_text))
            drug_source_words = name_words
            field_sources = {
                field_name: cell_text
                for field_name, (cell_text, _) in table_cells.items()
            }
        else:
            raw_drug_str = _extract_drug_candidate_text(body)
            drug_source_words = combined_words
            field_sources = {}
        drug_match = active_dict.match(raw_drug_str, handwritten=handwriting)

        if handwriting:
            drug_value = raw_drug_str
            drug_raw = raw_drug_str if drug_match.suggestion else None
            drug_suggestion = drug_match.suggestion
            drug_unmatched = True
        elif drug_match.accepted and drug_match.matched_name:
            drug_value = drug_match.matched_name
            drug_raw = raw_drug_str if raw_drug_str.lower() != drug_value.lower() else None
            drug_suggestion = None
            drug_unmatched = False
        elif drug_match.suggestion:
            drug_value = raw_drug_str
            drug_raw = raw_drug_str
            drug_suggestion = drug_match.suggestion
            drug_unmatched = True
        else:
            drug_value = raw_drug_str
            drug_raw = raw_drug_str if raw_drug_str else None
            drug_suggestion = None
            drug_unmatched = True
            if raw_drug_str:
                note = f"'{raw_drug_str}' not in drug list; please verify."
                if note not in all_warnings:
                    all_warnings.append(note)

        drug_words = _words_matching_substring(drug_source_words, raw_drug_str)
        drug_field = score_and_flag_field(
            value=drug_value,
            words=drug_words,
            page_result=page_res,
            parse_factor=parse_factor,
            required=True,
            handwriting=handwriting,
            dict_score=drug_match.score,
            drug_unmatched=drug_unmatched,
            raw=drug_raw,
            suggestion=drug_suggestion,
            top3_suggestions=drug_match.top3_suggestions,
            raw_line=combined_text,
        )

        # Strength
        strength_source = field_sources.get("strength", body)
        m_strength = _STRENGTH_RE.search(strength_source)
        if m_strength is None and table_cells is not None:
            m_strength = _STRENGTH_RE.search(body)
            strength_source = body
        strength_val = re.sub(r"\s+", " ", m_strength.group(0).strip()) if m_strength else ""
        strength_word_source = (
            table_cells.get("strength", ("", []))[1]
            if table_cells is not None and strength_source != body
            else combined_words
        )
        strength_words = _words_matching_substring(strength_word_source, strength_val) if strength_val else []
        strength_field = score_and_flag_field(
            value=strength_val,
            words=strength_words,
            page_result=page_res,
            parse_factor=1.0 if strength_val else 0.0,
            required=True,
            handwriting=handwriting,
            raw_line=combined_text,
        )

        # Form (from prefix or empty; never invent)
        form_field = score_and_flag_field(
            value=form_val,
            words=combined_words[:1] if form_val else [],
            page_result=page_res,
            parse_factor=1.0 if form_val else 0.0,
            required=False,
            handwriting=handwriting,
            raw_line=combined_text,
        )

        # Frequency
        frequency_source = field_sources.get("frequency", body)
        freq_val, freq_text, freq_pf, freq_raw = _extract_frequency(frequency_source)
        if not freq_val and table_cells is not None:
            frequency_source = body
            freq_val, freq_text, freq_pf, freq_raw = _extract_frequency(frequency_source)
        frequency_word_source = (
            table_cells.get("frequency", ("", []))[1]
            if table_cells is not None and frequency_source != body
            else combined_words
        )
        freq_hint = _FREQ_UNPARSED_HINT_RE.search(frequency_source) if not freq_val else None
        freq_words = (
            _words_matching_substring(frequency_word_source, freq_raw)
            if freq_val
            else _words_matching_substring(frequency_word_source, freq_hint.group(0))
            if freq_hint
            else []
        )
        freq_field = score_and_flag_field(
            value=freq_val,
            words=freq_words,
            page_result=page_res,
            parse_factor=freq_pf,
            required=False,
            handwriting=handwriting,
            text=freq_text,
            raw_line=combined_text,
        )

        # Duration
        duration_source = field_sources.get("duration", body)
        m_dur = _DURATION_RE.search(duration_source)
        if m_dur is None and table_cells is not None:
            duration_source = body
            m_dur = _DURATION_RE.search(duration_source)
        dur_val = _normalise_duration(m_dur) if m_dur else ""
        duration_word_source = (
            table_cells.get("duration", ("", []))[1]
            if table_cells is not None and duration_source != body
            else combined_words
        )
        duration_hint = _DURATION_UNPARSED_HINT_RE.search(duration_source) if m_dur is None else None
        dur_words = (
            _words_matching_substring(duration_word_source, m_dur.group(0))
            if m_dur
            else _words_matching_substring(duration_word_source, duration_hint.group(0))
            if duration_hint
            else []
        )
        dur_field = score_and_flag_field(
            value=dur_val,
            words=dur_words,
            page_result=page_res,
            parse_factor=1.0 if dur_val else 0.0,
            required=False,
            handwriting=handwriting,
            raw_line=combined_text,
        )

        # Timing
        timing_source = field_sources.get("timing", body)
        timing_val = _extract_timing(timing_source)
        if not timing_val and table_cells is not None:
            timing_source = body
            timing_val = _extract_timing(timing_source)
        timing_word_source = (
            table_cells.get("timing", ("", []))[1]
            if table_cells is not None and timing_source != body
            else combined_words
        )
        timing_hint = _TIMING_UNPARSED_HINT_RE.search(timing_source) if not timing_val else None
        timing_words = (
            _words_matching_substring(timing_word_source, timing_val)
            if timing_val
            else _words_matching_substring(timing_word_source, timing_hint.group(0))
            if timing_hint
            else []
        )
        timing_field = score_and_flag_field(
            value=timing_val,
            words=timing_words,
            page_result=page_res,
            parse_factor=0.95 if timing_val else 0.0,
            required=False,
            handwriting=handwriting,
            raw_line=combined_text,
        )

        items.append(
            ParsedPrescriptionItem(
                item_id=f"tmp-{len(items) + 1}",
                fields={
                    "drug_name": drug_field,
                    "strength": strength_field,
                    "form": form_field,
                    "frequency": freq_field,
                    "duration": dur_field,
                    "timing": timing_field,
                },
                raw_line=combined_text,
            )
        )
        i += 1

    return ParsedPrescription(
        header={
            "record_date": record_date,
            "doctor_name": doctor_name,
            "clinic_name": clinic_name,
        },
        items=items,
        warnings=all_warnings,
    )
