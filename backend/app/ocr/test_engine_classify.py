"""Unit tests for Tesseract OCR engine, line grouping, box mapping, and classification."""

from __future__ import annotations

from unittest.mock import patch

import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageFont

from app.ocr.classify import classify_document
from app.ocr.engine import (
    OcrLine,
    TesseractUnavailableError,
    get_tesseract_version,
    group_words_into_lines,
    map_words_to_original_box,
    ocr_image_page,
)
from app.ocr.preprocess import preprocess_image
from app.ocr.schema import BoxTransform, WordRecord


def _render_printed_text_image(lines: list[str], *, width: int = 1200, height: int = 800) -> np.ndarray:
    img = Image.new("RGB", (width, height), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("arial.ttf", 34)
    except OSError:
        font = ImageFont.load_default()
    y = 80
    for text in lines:
        draw.text((80, y), text, fill=(10, 10, 10), font=font)
        y += 65
    return np.array(img, dtype=np.uint8, copy=True)


def test_tesseract_binary_and_real_ocr_with_coordinate_mapping() -> None:
    version = get_tesseract_version()
    assert "tesseract" in version.lower()

    img = _render_printed_text_image(
        [
            "City Clinic",
            "Dr. S. Rao MBBS",
            "Rx",
            "1. Tab Metformin 500 mg 1-0-1 after food x 30 days",
        ]
    )
    prep = preprocess_image(img, variant="basic")
    res = ocr_image_page(
        prep.primary_image,
        page_number=1,
        transform=prep.transform,
        otsu_image=prep.otsu_image,
    )
    assert res.failed is False
    assert len(res.words) >= 8
    assert res.mean_conf > 50.0
    combined = " ".join(ln.text for ln in res.lines).lower()
    assert "metformin" in combined
    assert "500" in combined

    met_words = [w for w in res.words if "metformin" in w.text.lower()]
    assert met_words
    box = map_words_to_original_box(met_words, page_number=1, transform=res.transform)
    assert box is not None
    assert box["page"] == 1
    assert 0.0 <= box["x"] <= 1.0
    assert 0.0 <= box["y"] <= 1.0
    assert 0.0 < box["w"] <= 1.0
    assert 0.0 < box["h"] <= 1.0


def test_line_grouping_merges_split_lines_within_0_6_median_height() -> None:
    words = [
        WordRecord(text="Tab", conf=95.0, left=100, top=100, width=40, height=20, block=1, par=1, line=1),
        WordRecord(text="Metformin", conf=94.0, left=150, top=102, width=100, height=20, block=1, par=1, line=2),
        WordRecord(text="500mg", conf=92.0, left=260, top=100, width=60, height=20, block=1, par=1, line=2),
        WordRecord(text="1-0-1", conf=90.0, left=100, top=160, width=60, height=20, block=1, par=1, line=3),
    ]
    lines = group_words_into_lines(words)
    assert len(lines) == 2
    assert lines[0].text == "Tab Metformin 500mg"
    assert lines[1].text == "1-0-1"


def test_ocr_handles_missing_tesseract_empty_output_and_timeout() -> None:
    dummy_img = np.full((600, 800), 255, dtype=np.uint8)
    transform = BoxTransform.identity(800, 600)

    # Missing tesseract raises TesseractUnavailableError
    with patch(
        "app.ocr.engine.pytesseract.image_to_data",
        side_effect=FileNotFoundError("tesseract not found"),
    ), pytest.raises(TesseractUnavailableError):
        ocr_image_page(dummy_img, page_number=1, transform=transform)

    # Empty OCR output (only conf=-1 or blank text)
    empty_dict = {
        "text": ["", "   "],
        "conf": [-1, 80],
        "left": [0, 10],
        "top": [0, 10],
        "width": [10, 10],
        "height": [10, 10],
        "block_num": [1, 1],
        "par_num": [1, 1],
        "line_num": [1, 1],
    }
    with patch("app.ocr.engine.pytesseract.image_to_data", return_value=empty_dict):
        empty_res = ocr_image_page(dummy_img, page_number=1, transform=transform)
    assert empty_res.failed is False
    assert empty_res.words == []
    assert empty_res.mean_conf == 0.0

    # Timeout marks page failed cleanly without crashing
    with patch(
        "app.ocr.engine.pytesseract.image_to_data",
        side_effect=RuntimeError("Tesseract process timeout"),
    ):
        timeout_res = ocr_image_page(dummy_img, page_number=1, transform=transform)
    assert timeout_res.failed is True
    assert timeout_res.error_code == "OCR_TIMEOUT_OR_ERROR"
    assert timeout_res.warnings


def test_document_classification_prescription_lab_unknown_and_override() -> None:
    def _lines(texts: list[str]) -> list[OcrLine]:
        return [
            OcrLine(words=[], text=t, left=0, top=i * 30, width=400, height=20, mean_conf=95.0)
            for i, t in enumerate(texts)
        ]

    rx_lines = _lines(
        [
            "Dr. Mehta Clinic",
            "Rx",
            "Tab Metformin 500 mg 1-0-1 after food",
            "Advice: drink water",
        ]
    )
    rx_res = classify_document(rx_lines)
    assert rx_res.doc_type == "prescription"

    lab_lines = _lines(
        [
            "Metro Pathology Laboratory",
            "Test Result Units Reference Range",
            "Haemoglobin 13.8 g/dL 12.0-17.0",
            "HbA1c 7.4 H % 4.0-5.6",
            "Creatinine 0.9 mg/dL 0.6-1.3",
        ]
    )
    lab_res = classify_document(lab_lines)
    assert lab_res.doc_type == "lab_report"

    unknown_lines = _lines(["Thank you for visiting", "Receipt #442"])
    unk_res = classify_document(unknown_lines)
    assert unk_res.doc_type == "unknown"

    override_res = classify_document(unknown_lines, requested_doc_type="lab_report")
    assert override_res.doc_type == "lab_report"
    assert override_res.overridden is True
