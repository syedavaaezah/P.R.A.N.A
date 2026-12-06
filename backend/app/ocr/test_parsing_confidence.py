"""Positive and negative unit tests for prescription/lab parsing, confidence, flagging, and data minimisation."""

from __future__ import annotations

import io
import json
from datetime import UTC, datetime, timedelta

import fitz
import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageFont

from app.ocr.engine import OcrLine, PageOcrResult
from app.ocr.parse_lab import clean_ocr_numeric_value, parse_lab_report
from app.ocr.parse_prescription import parse_prescription
from app.ocr.pipeline import run_ocr_pipeline
from app.ocr.schema import BoxTransform, WordRecord


def _line(text: str, *, y: float = 100.0, left: float = 50.0, conf: float = 95.0, height: float = 24.0) -> OcrLine:
    words: list[WordRecord] = []
    cur_x = left
    for tok in text.split():
        w = max(12.0, len(tok) * 10.0)
        words.append(
            WordRecord(
                text=tok,
                conf=conf,
                left=cur_x,
                top=y,
                width=w,
                height=height,
                block=1,
                par=1,
                line=int(y),
            )
        )
        cur_x += w + 10.0
    return OcrLine(
        words=words,
        text=text,
        left=left,
        top=y,
        width=max(10.0, cur_x - left),
        height=height,
        mean_conf=conf,
    )


def _positioned_line(cells: list[tuple[str, float]], *, y: float) -> OcrLine:
    words: list[WordRecord] = []
    for cell_text, start_x in cells:
        cur_x = start_x
        for token in cell_text.split():
            width = max(12.0, len(token) * 10.0)
            words.append(
                WordRecord(
                    text=token,
                    conf=95.0,
                    left=cur_x,
                    top=y,
                    width=width,
                    height=24.0,
                    block=1,
                    par=1,
                    line=int(y),
                )
            )
            cur_x += width + 10.0
    words.sort(key=lambda word: word.left)
    return OcrLine(
        words=words,
        text=" ".join(word.text for word in words),
        left=words[0].left,
        top=y,
        width=words[-1].left + words[-1].width - words[0].left,
        height=24.0,
        mean_conf=95.0,
    )


def _page(lines: list[OcrLine], *, width: int = 1000, height: int = 1400) -> PageOcrResult:
    words = [w for ln in lines for w in ln.words]
    return PageOcrResult(
        page_number=1,
        words=words,
        lines=lines,
        mean_conf=95.0,
        score=95.0 * len(words),
        transform=BoxTransform.identity(width, height),
    )


def test_prescription_dates_validation_and_ambiguity() -> None:
    # Unambiguous date 24/10/2026 -> 2026-10-24, not flagged
    p1 = _page([_line("Date: 24/10/2026", y=80), _line("Tab Metformin 500 mg 1-0-1", y=200)])
    rx1 = parse_prescription([p1])
    assert rx1.header["record_date"].value == "2026-10-24"
    assert rx1.header["record_date"].flagged is False

    # Ambiguous date 05/06/2026 (day<=12 and month<=12, no month name) -> flagged=True
    p2 = _page([_line("Date: 05/06/2026", y=80), _line("Tab Metformin 500 mg 1-0-1", y=200)])
    rx2 = parse_prescription([p2])
    assert rx2.header["record_date"].value == "2026-06-05"
    assert rx2.header["record_date"].flagged is True

    # Month name removes ambiguity: 05 Oct 2026 -> flagged=False
    p3 = _page([_line("05 Oct 2026", y=80), _line("Tab Metformin 500 mg 1-0-1", y=200)])
    rx3 = parse_prescription([p3])
    assert rx3.header["record_date"].value == "2026-10-05"
    assert rx3.header["record_date"].flagged is False

    # Future date and pre-1990 date must be rejected
    future = (datetime.now(UTC).date() + timedelta(days=30)).strftime("%d/%m/%Y")
    p_bad = _page([_line(f"Date: {future}", y=80), _line("12/05/1985", y=120)])
    rx_bad = parse_prescription([p_bad])
    assert rx_bad.header["record_date"].value == ""


def test_prescription_drug_matching_rules_and_continuation_lines() -> None:
    lines = [
        _line("Apollo Care Clinic", y=40, height=34),
        _line("Dr. Ananya Sharma MBBS", y=80),
        _line("Date: 14-10-2026", y=120),
        _line("Rx", y=170),
        # Exact/high match >=92 -> accepted silently
        _line("1. Tab Metformin 500 mg 1-0-1", y=220),
        _line("after food for 30 days", y=250, left=85),
        # Near miss (75 <= score < 92) -> keep OCR text, set suggestion, flag!
        _line("2. Cap Omeprazl 20 mg OD", y=300),
        # Unknown brand (< 75) -> keep OCR text, flag, no silent replacement
        _line("3. Syp Xyzqwertyl 10 ml BD", y=350),
        # Missing required strength -> flagged=True, value=""
        _line("4. Tab Aspirin HS", y=400),
    ]
    rx = parse_prescription([_page(lines)])

    assert rx.header["clinic_name"].value == "Apollo Care Clinic"
    assert rx.header["doctor_name"].value == "Dr. Ananya Sharma"
    assert len(rx.items) == 4

    # Item 1: continuation line attached
    it1 = rx.items[0].fields
    assert it1["drug_name"].value == "Metformin"
    assert it1["drug_name"].flagged is False
    assert it1["strength"].value == "500 mg"
    assert it1["form"].value == "tablet"
    assert it1["frequency"].value == "1-0-1"
    assert it1["frequency"].text == "Morning and night"
    assert it1["timing"].value == "After food"
    assert it1["duration"].value == "30 days"

    # Item 2: never silently corrected below 92
    it2 = rx.items[1].fields
    assert it2["drug_name"].value == "Omeprazl"
    assert it2["drug_name"].suggestion == "Omeprazole"
    assert it2["drug_name"].flagged is True
    assert it2["form"].value == "capsule"
    assert it2["frequency"].value == "OD"
    assert it2["frequency"].text == "Once daily"

    # Item 3: unknown drug kept & flagged
    it3 = rx.items[2].fields
    assert it3["drug_name"].value == "Xyzqwertyl"
    assert it3["drug_name"].flagged is True
    assert any("not in drug list" in w.lower() for w in rx.warnings)

    # Item 4: missing strength flagged & empty
    it4 = rx.items[3].fields
    assert it4["strength"].value == ""
    assert it4["strength"].confidence is None
    assert it4["strength"].flagged is True
    assert it4["strength"].status == "needs_review"
    assert it4["frequency"].value == "HS"


def test_prescription_table_headers_and_instructions_are_not_medicine_rows() -> None:
    lines = [
        _line("Rx", y=150),
        _line("1. Medicine Name Strength Frequency Duration Timing", y=185),
        _line("1. Tab Metformin 500 mg 1-0-1 for 30 days after food", y=230),
        _line("2. Tab Atorvastatin 10 mg 0-0-1 x 14 days at night", y=280),
        _line("3. Tab Xyzqwertyl 20 mg 1-0-0", y=330),
        _line("4. Follow these instructions and return for review after 7 days", y=390),
        _line("5. 500 mg 1-0-0", y=430),
        _line("6. Tab 500 mg BD", y=470),
    ]

    parsed = parse_prescription([_page(lines)])

    assert len(parsed.items) == 3
    first, second, unknown = [item.fields for item in parsed.items]
    assert first["drug_name"].value == "Metformin"
    assert first["strength"].value == "500 mg"
    assert first["frequency"].value == "1-0-1"
    assert first["duration"].value == "30 days"
    assert first["timing"].value == "After food"
    assert second["drug_name"].value == "Atorvastatin"
    assert second["strength"].value == "10 mg"
    assert second["frequency"].value == "0-0-1"
    assert second["duration"].value == "14 days"
    assert second["timing"].value == "Night"
    assert unknown["drug_name"].value == "Xyzqwertyl"
    assert unknown["drug_name"].flagged is True
    assert unknown["drug_name"].suggestion is None


@pytest.mark.parametrize(
    ("instruction", "expected"),
    [
        ("Twice daily", "1-0-1"),
        ("Two times a day", "1-0-1"),
        ("Once daily", "1-0-0"),
        ("Once a day", "1-0-0"),
        ("Three times daily", "1-1-1"),
        ("Thrice daily", "1-1-1"),
        ("At bedtime", "HS"),
        ("As needed", "SOS"),
    ],
)
def test_prescription_natural_frequency_normalisation(instruction: str, expected: str) -> None:
    parsed = parse_prescription(
        [
            _page(
                [
                    _line("Rx", y=150),
                    _line(f"Tab Metformin 500 mg {instruction}", y=200),
                ]
            )
        ]
    )

    assert parsed.items[0].fields["frequency"].value == expected


def test_prescription_duration_and_timing_normalisation() -> None:
    parsed = parse_prescription(
        [
            _page(
                [
                    _line("Rx", y=150),
                    _line("Tab Metformin 500 mg", y=200),
                    _line("For 5 days", y=230),
                    _line("Before breakfast", y=260),
                ]
            )
        ]
    )

    fields = parsed.items[0].fields
    assert fields["duration"].value == "5 days"
    assert fields["timing"].value == "Before breakfast"


def test_prescription_instructions_on_multiple_lines_stay_with_each_medicine() -> None:
    parsed = parse_prescription(
        [
            _page(
                [
                    _line("Rx", y=150),
                    _line("Tab Metformin 500 mg", y=200),
                    _line("Take 1 tablet twice daily after food", y=230),
                    _line("For 30 days", y=260),
                    _line("Tab Atorvastatin 10 mg", y=310),
                    _line("Once daily at bedtime", y=340),
                    _line("For 5 days", y=370),
                ]
            )
        ]
    )

    assert len(parsed.items) == 2
    first, second = [item.fields for item in parsed.items]
    assert first["drug_name"].value == "Metformin"
    assert first["strength"].value == "500 mg"
    assert first["frequency"].value == "1-0-1"
    assert first["timing"].value == "After food"
    assert first["duration"].value == "30 days"
    assert second["drug_name"].value == "Atorvastatin"
    assert second["frequency"].value == "1-0-0"
    assert second["timing"].value == "Bedtime"
    assert second["duration"].value == "5 days"


def test_prescription_missing_optional_fields_are_not_specified() -> None:
    parsed = parse_prescription(
        [
            _page(
                [
                    _line("Rx", y=150),
                    _line("Tab Aspirin 500 mg", y=200),
                ]
            )
        ]
    )

    fields = parsed.items[0].fields
    for name in ("frequency", "duration", "timing"):
        assert fields[name].value == ""
        assert fields[name].confidence is None
        assert fields[name].flagged is False
        assert fields[name].status == "not_specified"
        assert fields[name].to_api_dict()["confidence"] is None
        assert fields[name].to_api_dict()["status"] == "not_specified"


def test_unrecognised_instruction_text_is_flagged_instead_of_marked_absent() -> None:
    parsed = parse_prescription(
        [
            _page(
                [
                    _line("Rx", y=150),
                    _line("Tab Metformin 500 mg", y=200),
                    _line("Every other day", y=230),
                    _line("For several days", y=260),
                    _line("After meals", y=290),
                ]
            )
        ]
    )

    fields = parsed.items[0].fields
    for name in ("frequency", "duration"):
        assert fields[name].value == ""
        assert fields[name].flagged is True
        assert fields[name].status == "needs_review"
    assert fields["timing"].value == "After food"


def test_prescription_unknown_and_missing_fields_remain_flagged() -> None:
    parsed = parse_prescription(
        [
            _page(
                [
                    _line("Rx", y=150),
                    _line("1. Tab Unlistedcompound 500 mg", y=200, conf=55),
                    _line("2. Tab Aspirin", y=250),
                ]
            )
        ]
    )

    assert len(parsed.items) == 2
    low_confidence = parsed.items[0].fields
    assert low_confidence["drug_name"].value == "Unlistedcompound"
    assert low_confidence["drug_name"].flagged is True
    assert low_confidence["drug_name"].confidence < 0.8
    assert low_confidence["drug_name"].status == "needs_review"
    missing_frequency = low_confidence["frequency"]
    assert missing_frequency.value == ""
    assert missing_frequency.flagged is False
    assert missing_frequency.confidence is None
    assert missing_frequency.status == "not_specified"
    missing_strength = parsed.items[1].fields["strength"]
    assert missing_strength.value == ""
    assert missing_strength.confidence is None
    assert missing_strength.flagged is True
    assert missing_strength.status == "needs_review"


def test_prescription_table_columns_keep_notes_out_of_medicine_and_fields() -> None:
    lines = [
        _line("Rx", y=150),
        _positioned_line(
            [
                ("Notes", 20),
                ("S.No.", 350),
                ("Medicine Name", 410),
                ("Strength", 650),
                ("Frequency", 800),
                ("Duration", 950),
                ("Timing", 1100),
            ],
            y=185,
        ),
        _positioned_line(
            [
                ("Take medication with water", 20),
                ("1.", 350),
                ("Metformin", 410),
                ("500 mg", 650),
                ("1-0-1", 800),
                ("30 days", 950),
                ("After food", 1100),
            ],
            y=230,
        ),
    ]

    parsed = parse_prescription([_page(lines, width=1500)])

    assert len(parsed.items) == 1
    fields = parsed.items[0].fields
    assert fields["drug_name"].value == "Metformin"
    assert fields["strength"].value == "500 mg"
    assert fields["frequency"].value == "1-0-1"
    assert fields["duration"].value == "30 days"
    assert fields["timing"].value == "After food"


def test_data_minimisation_strips_pii_and_warns_on_patient_mismatch() -> None:
    lines = [
        _line("City Medical Centre", y=40, height=32),
        _line("Patient Name: Ramesh Kumar", y=80),
        _line("Address: 42 MG Road, Sector 14, Pincode 560001", y=110),
        _line("Phone: +91 9876543210", y=140),
        _line("Email: ramesh.kumar@example.com", y=170),
        _line("Aadhaar: 1234 5678 9012", y=200),
        _line("Rx", y=240),
        _line("1. Tab Atorvastatin 10 mg 0-0-1 x 30 days", y=280),
        _line("Download our app at www.fakeclinicads.in Rs. 500 Paid", y=340),
    ]
    rx = parse_prescription([_page(lines)], account_name="Priya Nair")
    assert "This prescription may belong to someone else." in rx.warnings
    assert len(rx.items) == 1
    assert rx.items[0].fields["drug_name"].value == "Atorvastatin"

    serialized = json.dumps(
        {
            "header": {k: v.to_api_dict() for k, v in rx.header.items()},
            "items": [{k: v.to_api_dict() for k, v in it.fields.items()} for it in rx.items],
            "warnings": rx.warnings,
        }
    )
    for forbidden in (
        "Ramesh",
        "560001",
        "9876543210",
        "ramesh.kumar@example.com",
        "1234 5678 9012",
        "fakeclinicads",
        "Rs. 500",
    ):
        assert forbidden not in serialized


def test_lab_parsing_ocr_numeric_fixes_sanity_and_flag_disagreement() -> None:
    # Unit checks for clean_ocr_numeric_value
    assert clean_ocr_numeric_value("7.O") == ("7.0", 7.0, False)
    assert clean_ocr_numeric_value("l3,5") == ("13.5", 13.5, False)
    assert clean_ocr_numeric_value("not_num")[1] is None

    lines = [
        _line("Metro Pathology Laboratory", y=40, height=32),
        _line("Diabetes & CBC Panel", y=80),
        _line("Collected: 12/10/2026", y=110),
        _line("Test Result Units Reference Range", y=160),
        # Implausible Hb = 78 g/dL -> sanity check fails -> value flagged
        _line("Hb 78 g/dL 12.0-17.0", y=210),
        # Normal value 4.8 but printed H -> disagreement -> value flagged
        _line("HbA1c 4.8 H % 4.0-5.6", y=250),
        # Missing printed reference range -> fallback to default range labelled "default range"
        _line("Creatinine 0.9 mg/dL", y=290),
        # Unknown test kept with test_key=None
        _line("Ferritin Special 45.2 ng/mL 30-300", y=330),
        _line("End of report", y=380),
        _line("Hb 99 g/dL 12-17", y=420),  # after footer -> ignored
    ]
    lab = parse_lab_report([_page(lines)])
    assert lab.header["lab_name"].value == "Metro Pathology Laboratory"
    assert lab.header["report_name"].value == "Diabetes & CBC Panel"
    assert lab.header["sample_date"].value == "2026-10-12"
    assert len(lab.lab_items) == 4

    hb = lab.lab_items[0]
    assert hb.test_key == "haemoglobin"
    assert hb.test_name.value == "Haemoglobin"
    assert hb.value.flagged is True  # sanity check failed (78 > 25)

    hba1c = lab.lab_items[1]
    assert hba1c.test_key == "hba1c"
    assert hba1c.value.flagged is True  # printed H disagrees with 4.8 in 4.0-5.6

    creat = lab.lab_items[2]
    assert creat.test_key == "creatinine"
    assert creat.ref_text == "default range"
    assert creat.ref_range.text == "default range"
    assert creat.flag == "normal"

    unk = lab.lab_items[3]
    assert unk.test_key is None
    assert unk.test_name.value == "Ferritin Special"


def test_lab_column_clustering_fallback() -> None:
    header_words = [
        WordRecord(text="Test", conf=98, left=50, top=100, width=50, height=20, block=1, par=1, line=1),
        WordRecord(text="Result", conf=98, left=350, top=100, width=60, height=20, block=1, par=1, line=1),
        WordRecord(text="Units", conf=98, left=500, top=100, width=50, height=20, block=1, par=1, line=1),
        WordRecord(text="Reference", conf=98, left=650, top=100, width=90, height=20, block=1, par=1, line=1),
    ]
    row_words = [
        WordRecord(text="Fasting", conf=95, left=50, top=150, width=70, height=20, block=1, par=2, line=1),
        WordRecord(text="Glucose", conf=95, left=130, top=150, width=70, height=20, block=1, par=2, line=1),
        WordRecord(text="142", conf=94, left=355, top=150, width=40, height=20, block=1, par=2, line=1),
        WordRecord(text="H", conf=94, left=405, top=150, width=15, height=20, block=1, par=2, line=1),
        WordRecord(text="mg/dL", conf=94, left=500, top=150, width=60, height=20, block=1, par=2, line=1),
        WordRecord(text="70", conf=94, left=655, top=150, width=25, height=20, block=1, par=2, line=1),
        WordRecord(text="to", conf=94, left=685, top=150, width=20, height=20, block=1, par=2, line=1),
        WordRecord(text="100", conf=94, left=710, top=150, width=35, height=20, block=1, par=2, line=1),
    ]
    ln_hdr = OcrLine(words=header_words, text="Test Result Units Reference", left=50, top=100, width=700, height=20, mean_conf=98)
    ln_row = OcrLine(words=row_words, text="Fasting Glucose 142 H mg/dL 70 to 100", left=50, top=150, width=700, height=20, mean_conf=94)
    lab = parse_lab_report([_page([ln_hdr, ln_row])])
    assert len(lab.lab_items) == 1
    assert lab.lab_items[0].test_key == "fasting_glucose"
    assert lab.lab_items[0].value.value == "142"
    assert lab.lab_items[0].flag == "high"


def test_pipeline_end_to_end_pdf_text_layer_and_printed_image_and_debug_setting(monkeypatch) -> None:
    # Born-digital PDF (>= 30 words -> PyMuPDF text layer, confidence 1.0)
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)
    text = (
        "Metro Diagnostics Laboratory\n"
        "Diabetes Panel Report\n"
        "Collected: 12/10/2026\n"
        "Patient Name: Test User\n"
        "Address: 12 Park Lane Pincode 560001\n"
        "Phone: 9988776655\n"
        "Test Result Units Reference Range\n"
        "Haemoglobin 13.5 g/dL 12.0-17.0\n"
        "HbA1c 7.4 H % 4.0-5.6\n"
        "Creatinine 0.9 mg/dL 0.6-1.3\n"
        "Note: Validated electronically by laboratory director.\n"
    )
    page.insert_textbox(fitz.Rect(50, 50, 540, 780), text, fontsize=11)
    pdf_bytes = doc.tobytes()
    doc.close()

    res = run_ocr_pipeline(pdf_bytes, filename="lab.pdf", account_name="Test User")
    assert res.status == "needs_review"
    assert res.doc_type == "lab_report"
    assert res.debug_payload is None
    assert len(res.lab_items) >= 3
    api_json = json.dumps(res.to_api_detail_dict("doc-pdf"))
    assert "9988776655" not in api_json
    assert "560001" not in api_json

    # Rendered printed prescription PNG through Tesseract
    img = Image.new("RGB", (1200, 900), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("arial.ttf", 32)
    except OSError:
        font = ImageFont.load_default()
    y = 70
    for line_txt in [
        "City Care Clinic",
        "Dr. S. Rao MBBS",
        "Date: 14/10/2026",
        "Rx",
        "1. Tab Metformin 500 mg 1-0-1 after food x 30 days",
    ]:
        draw.text((70, y), line_txt, fill=(10, 10, 10), font=font)
        y += 65
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    rx_res = run_ocr_pipeline(buf.getvalue(), filename="rx.png", variant="basic")
    assert rx_res.status == "needs_review"
    assert rx_res.doc_type == "prescription"
    assert any(it.fields["drug_name"].value == "Metformin" for it in rx_res.items)

    # Corrupt/blank image fails gracefully
    blank = Image.fromarray(np.full((700, 700, 3), 255, dtype=np.uint8))
    b_buf = io.BytesIO()
    blank.save(b_buf, format="PNG")
    fail_res = run_ocr_pipeline(b_buf.getvalue(), filename="blank.png")
    assert fail_res.status == "failed"
