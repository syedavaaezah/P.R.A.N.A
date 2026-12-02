"""Unit tests for OCR input handling, quality pre-check, and preprocessing (Module 2)."""

from __future__ import annotations

import io
import time
from unittest.mock import patch

import cv2
import fitz
import numpy as np
import pytest
from PIL import Image, ImageDraw

from app.ocr.input import (
    PDF_RASTER_DPI,
    load_document_pages,
)
from app.ocr.preprocess import preprocess_image
from app.ocr.quality import check_image_quality, check_quality
from app.ocr.schema import InputValidationError, PreprocessConfig


def _encode_png(image: Image.Image) -> bytes:
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return buf.getvalue()


def _make_clean_page_rgb(width: int = 1000, height: int = 1400) -> np.ndarray:
    """Create a synthetic white page with sharp dark horizontal text-like lines and margins."""
    img = Image.new("RGB", (width, height), color=(240, 240, 240))
    draw = ImageDraw.Draw(img)
    for idx in range(10):
        y = 200 + idx * 90
        draw.rectangle([150, y, width - 150, y + 22], fill=(20, 20, 20))
    return np.array(img, dtype=np.uint8, copy=True)


def _make_pdf_bytes(*, page_texts: list[str], width: float = 595, height: float = 842) -> bytes:
    doc = fitz.open()
    try:
        for text in page_texts:
            page = doc.new_page(width=width, height=height)
            if text:
                page.insert_textbox(
                    fitz.Rect(72, 72, width - 72, height - 72),
                    text,
                    fontsize=11,
                )
        return doc.tobytes()
    finally:
        doc.close()


def test_input_image_validation_and_exif_transpose() -> None:
    # Too small image (< 600 px short side) is rejected
    small_png = _encode_png(Image.new("RGB", (599, 900), color=(255, 255, 255)))
    with pytest.raises(InputValidationError, match="image too small"):
        load_document_pages(small_png, filename="small.png")

    # Corrupt bytes are rejected
    with pytest.raises(InputValidationError):
        load_document_pages(b"not-an-image", filename="bad.png")

    # EXIF orientation tag 6 (90 deg CW rotation needed) swaps width/height
    raw_img = Image.new("RGB", (800, 650), color=(255, 255, 255))
    exif = Image.Exif()
    exif[0x0112] = 6  # Orientation = Rotate 90 CW
    buf = io.BytesIO()
    raw_img.save(buf, format="JPEG", exif=exif.tobytes())

    loaded = load_document_pages(buf.getvalue(), filename="rotated.jpg")
    assert loaded.page_count == 1
    assert loaded.is_pdf is False
    assert loaded.pages[0].width == 650.0
    assert loaded.pages[0].height == 800.0
    assert loaded.pages[0].used_text_layer is False
    assert loaded.pages[0].image_rgb is not None


def test_pdf_text_layer_vs_rasterisation_and_page_limit() -> None:
    many_words = " ".join(f"word{i}" for i in range(40))
    few_words = "scanned title"
    pdf_bytes = _make_pdf_bytes(page_texts=[many_words, few_words])

    loaded = load_document_pages(pdf_bytes, filename="mixed.pdf")
    assert loaded.is_pdf is True
    assert loaded.page_count == 2

    # Page 1 has >= 30 words -> text layer with confidence 100.0 (1.0 normalized), no image
    p1 = loaded.pages[0]
    assert p1.used_text_layer is True
    assert p1.image_rgb is None
    assert len(p1.text_layer_words) >= 30
    assert all(w.conf == 100.0 for w in p1.text_layer_words)

    # Page 2 has < 30 words -> rasterised at 300 DPI
    p2 = loaded.pages[1]
    assert p2.used_text_layer is False
    assert p2.image_rgb is not None
    expected_w = round(595 * PDF_RASTER_DPI / 72.0)
    assert abs(p2.width - expected_w) <= 2

    # > 10 pages must be rejected, not truncated
    eleven_pages = _make_pdf_bytes(page_texts=[many_words] * 11)
    with pytest.raises(InputValidationError, match="maximum of 10 pages"):
        load_document_pages(eleven_pages, filename="too_long.pdf")


def test_pdf_text_layer_30_word_threshold_boundary() -> None:
    words_29 = " ".join(f"tok{i}" for i in range(29))
    words_30 = " ".join(f"tok{i}" for i in range(30))
    pdf_bytes = _make_pdf_bytes(page_texts=[words_29, words_30])

    loaded = load_document_pages(pdf_bytes, filename="boundary.pdf")
    assert loaded.pages[0].used_text_layer is False
    assert loaded.pages[0].image_rgb is not None
    assert loaded.pages[1].used_text_layer is True
    assert loaded.pages[1].image_rgb is None
    assert len(loaded.pages[1].text_layer_words) == 30
    assert all(w.conf == 100.0 for w in loaded.pages[1].text_layer_words)


def test_quality_precheck_detects_all_issues_and_skewed_keeps_ok_true() -> None:
    clean_rgb = _make_clean_page_rgb()
    t0 = time.perf_counter()
    clean_report = check_image_quality(clean_rgb)
    elapsed = time.perf_counter() - t0
    assert elapsed < 1.5
    assert clean_report.ok is True
    assert clean_report.issues == []

    # Small
    small_bytes = _encode_png(Image.new("RGB", (400, 700), color=(240, 240, 240)))
    small_report = check_quality(small_bytes, filename="small.png")
    assert small_report.ok is False
    assert any(i.code == "small" for i in small_report.issues)

    # Blurry
    blurry_rgb = cv2.GaussianBlur(clean_rgb, (31, 31), sigmaX=12.0)
    blurry_report = check_image_quality(blurry_rgb)
    assert blurry_report.ok is False
    assert any(i.code == "blurry" for i in blurry_report.issues)

    # Dark
    dark_rgb = np.full((800, 800, 3), 30, dtype=np.uint8)
    dark_rgb[200:220, 200:600] = 60
    dark_report = check_image_quality(dark_rgb)
    assert dark_report.ok is False
    assert any(i.code == "dark" for i in dark_report.issues)

    # Glare (>8% pixels >= 250)
    glare_rgb = clean_rgb.copy()
    glare_rgb[:300, :500] = 255
    glare_report = check_image_quality(glare_rgb)
    assert glare_report.ok is False
    assert any(i.code == "glare" for i in glare_report.issues)

    # Cut-off (foreground touching top, left, and right borders)
    cutoff_rgb = np.full((800, 800, 3), 240, dtype=np.uint8)
    cutoff_rgb[0:40, 0:800] = 20
    cutoff_rgb[0:800, 0:40] = 20
    cutoff_report = check_image_quality(cutoff_rgb)
    assert cutoff_report.ok is False
    assert any(i.code == "cut_off" for i in cutoff_report.issues)

    # Skewed (> 15 deg) as ONLY issue -> ok must remain True (informational)
    skewed_canvas = np.full((1200, 1200, 3), 240, dtype=np.uint8)
    for y in range(440, 720, 50):
        cv2.rectangle(skewed_canvas, (300, y), (900, y + 18), (20, 20, 20), -1)
    rot_m = cv2.getRotationMatrix2D((600, 600), -22.0, 1.0)
    skewed_rgb = cv2.warpAffine(
        skewed_canvas,
        rot_m,
        (1200, 1200),
        borderValue=(240, 240, 240),
    )
    skewed_report = check_image_quality(skewed_rgb)
    codes = [i.code for i in skewed_report.issues]
    assert "skewed" in codes
    assert skewed_report.ok is True


def test_quality_cutoff_detects_thin_clipped_text_and_ignores_one_side() -> None:
    # Touching only 1 border should NOT flag cut_off
    one_side = _make_clean_page_rgb(800, 800)
    one_side[0:10, 200:350] = 20
    one_side_report = check_image_quality(one_side)
    assert not any(i.code == "cut_off" for i in one_side_report.issues)

    # Thin text strokes touching 2 borders (top and right) -> cut_off
    two_sides = _make_clean_page_rgb(800, 800)
    two_sides[0:12, 200:260] = 20
    two_sides[300:360, 788:800] = 20
    two_sides_report = check_image_quality(two_sides)
    assert two_sides_report.ok is False
    assert any(i.code == "cut_off" for i in two_sides_report.issues)
    assert two_sides_report.metrics["touching_sides"] >= 2.0


def test_preprocess_variants_noprep_basic_full_and_step_switches() -> None:
    rgb = _make_clean_page_rgb(800, 1000)

    # noprep preserves original image untouched with identity transform
    noprep_res = preprocess_image(rgb, variant="noprep")
    assert noprep_res.applied_steps == []
    assert noprep_res.otsu_image is None
    assert np.array_equal(noprep_res.primary_image, rgb)
    assert noprep_res.transform.map_box_to_original(100, 200, 80, 50) == pytest.approx(
        (100 / 800, 200 / 1000, 80 / 800, 50 / 1000)
    )

    # basic runs resize, grayscale, deskew (if tilted), binarise; no illumination/denoise/osd/crop
    basic_res = preprocess_image(rgb, variant="basic")
    assert basic_res.primary_image.shape[1] == 2000
    assert basic_res.primary_image.ndim == 2
    assert basic_res.otsu_image is not None
    assert "resize" in basic_res.applied_steps
    assert "grayscale" in basic_res.applied_steps
    assert "binarise" in basic_res.applied_steps
    assert "illumination_correction" not in basic_res.applied_steps
    assert "denoise" not in basic_res.applied_steps

    # Individual switches override preset cleanly
    custom_cfg = PreprocessConfig.from_variant("basic", resize=False, binarise=False)
    custom_res = preprocess_image(rgb, custom_cfg)
    assert custom_res.primary_image.shape == (1000, 800)
    assert custom_res.otsu_image is None
    assert "resize" not in custom_res.applied_steps
    assert "binarise" not in custom_res.applied_steps


def test_preprocess_deskew_osd_perspective_and_box_inverse_mapping() -> None:
    # Build synthetic page with a clear dark target box at normalized (0.20, 0.30, 0.30, 0.05)
    orig_w, orig_h = 1000, 1400
    base = np.full((orig_h, orig_w, 3), 245, dtype=np.uint8)
    box_x, box_y, box_w, box_h = 200, 420, 300, 70
    cv2.rectangle(base, (box_x, box_y), (box_x + box_w, box_y + box_h), (15, 15, 15), -1)

    # Tilt clockwise by 7 degrees around center
    tilt_mat = cv2.getRotationMatrix2D((orig_w / 2.0, orig_h / 2.0), -7.0, 1.0)
    tilted = cv2.warpAffine(base, tilt_mat, (orig_w, orig_h), borderValue=(245, 245, 245))

    # Locate true tilted bounding box in `tilted`
    ys, xs = np.where(cv2.cvtColor(tilted, cv2.COLOR_RGB2GRAY) < 100)
    expected_norm = (
        float(xs.min()) / orig_w,
        float(ys.min()) / orig_h,
        float(xs.max() - xs.min() + 1) / orig_w,
        float(ys.max() - ys.min() + 1) / orig_h,
    )

    res = preprocess_image(
        tilted,
        PreprocessConfig.from_variant("basic"),
    )
    assert "deskew" in res.applied_steps

    # Locate the dark region in processed image and map back to original normalized coordinates
    pys, pxs = np.where(res.primary_image < 128)
    mapped = res.transform.map_box_to_original(
        float(pxs.min()),
        float(pys.min()),
        float(pxs.max() - pxs.min() + 1),
        float(pys.max() - pys.min() + 1),
    )
    assert mapped[0] == pytest.approx(expected_norm[0], abs=0.03)
    assert mapped[1] == pytest.approx(expected_norm[1], abs=0.03)
    assert mapped[2] == pytest.approx(expected_norm[2], abs=0.04)
    assert mapped[3] == pytest.approx(expected_norm[3], abs=0.04)

    # OSD: high-confidence 90 deg rotation applies; missing tesseract skips with warning
    with patch(
        "app.ocr.preprocess.pytesseract.image_to_osd",
        return_value={"rotate": 90, "orientation_conf": 8.5},
    ):
        osd_res = preprocess_image(
            base,
            PreprocessConfig.from_variant(
                "full",
                resize=False,
                illumination_correction=False,
                denoise=False,
                deskew=False,
                binarise=False,
                perspective_crop=False,
            ),
        )
    assert "osd_90" in osd_res.applied_steps
    assert osd_res.primary_image.shape == (orig_w, orig_h)

    with patch(
        "app.ocr.preprocess.pytesseract.image_to_osd",
        side_effect=FileNotFoundError("tesseract not found"),
    ):
        osd_skip_res = preprocess_image(
            base,
            PreprocessConfig.from_variant(
                "full",
                resize=False,
                illumination_correction=False,
                denoise=False,
                deskew=False,
                binarise=False,
                perspective_crop=False,
            ),
        )
    assert any("OSD skipped" in w for w in osd_skip_res.warnings)

    # Perspective crop triggers on large page quadrilateral (> 40% area)
    persp_scene = np.full((1000, 800, 3), 20, dtype=np.uint8)
    cv2.rectangle(persp_scene, (100, 100), (700, 900), (245, 245, 245), -1)
    cv2.rectangle(persp_scene, (200, 300), (500, 340), (15, 15, 15), -1)
    persp_res = preprocess_image(
        persp_scene,
        PreprocessConfig.from_variant(
            "full",
            resize=False,
            illumination_correction=False,
            denoise=False,
            osd=False,
            deskew=False,
            binarise=False,
            perspective_crop=True,
        ),
    )
    assert "perspective_crop" in persp_res.applied_steps
    assert persp_res.primary_image.shape[1] < 800
