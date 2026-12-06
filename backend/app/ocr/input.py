"""Document input validation, EXIF/RGB normalization, and PDF text-layer vs raster handling."""

from __future__ import annotations

import io

import fitz
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from app.ocr.schema import DocumentInput, InputValidationError, PageInput, WordRecord

MIN_SHORT_SIDE_PX = 600
MAX_PAGES = 10
PDF_TEXT_LAYER_MIN_WORDS = 30
PDF_RASTER_DPI = 300
PRECHECK_PDF_DPI = 150


def is_pdf_input(
    data: bytes,
    *,
    filename: str | None = None,
    content_type: str | None = None,
) -> bool:
    """Return True when the input bytes or metadata indicate a PDF document."""
    if data.lstrip().startswith(b"%PDF"):
        return True
    if content_type and content_type.split(";")[0].strip().lower() == "application/pdf":
        return True
    return bool(filename and filename.lower().endswith(".pdf"))


def _open_image_rgb(data: bytes) -> tuple[np.ndarray, int, int]:
    if not data:
        raise InputValidationError("Empty file")
    try:
        with Image.open(io.BytesIO(data)) as img:
            transposed = ImageOps.exif_transpose(img)
            rgb = transposed.convert("RGB")
            arr = np.asarray(rgb, dtype=np.uint8).copy()
            return arr, rgb.width, rgb.height
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise InputValidationError("Unsupported or unreadable image file") from exc


def _extract_pdf_word_records(page: fitz.Page) -> list[WordRecord]:
    raw_words = page.get_text("words")
    records: list[WordRecord] = []
    for item in raw_words:
        if len(item) < 8:
            continue
        x0, y0, x1, y1, text, block_no, line_no, _word_no = item[:8]
        cleaned = str(text).strip()
        if not cleaned:
            continue
        records.append(
            WordRecord(
                text=cleaned,
                conf=100.0,
                left=float(x0),
                top=float(y0),
                width=max(0.0, float(x1) - float(x0)),
                height=max(0.0, float(y1) - float(y0)),
                block=int(block_no),
                par=0,
                line=int(line_no),
            )
        )
    return records


def _rasterise_pdf_page(page: fitz.Page, *, dpi: int) -> np.ndarray:
    zoom = dpi / 72.0
    pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), colorspace=fitz.csRGB, alpha=False)
    return np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n).copy()


def load_document_pages(
    data: bytes,
    *,
    filename: str | None = None,
    content_type: str | None = None,
) -> DocumentInput:
    """Validate and load image or PDF bytes into ordered PageInput objects.

    - Images: applies EXIF orientation, converts to RGB, rejects short side < 600 px.
    - PDFs: rejects > 10 pages; pages with >= 30 text-layer words use the text layer
      with confidence 1.0 (100.0 on 0-100 scale) without image rasterisation/preprocessing;
      other pages are rasterised at 300 DPI.
    """
    if not data:
        raise InputValidationError("Empty file")

    if is_pdf_input(data, filename=filename, content_type=content_type):
        try:
            doc = fitz.open(stream=data, filetype="pdf")
        except Exception as exc:
            raise InputValidationError("Invalid or unreadable PDF file") from exc

        try:
            if doc.page_count == 0:
                raise InputValidationError("PDF contains no pages")
            if doc.page_count > MAX_PAGES:
                raise InputValidationError(
                    f"Document exceeds maximum of {MAX_PAGES} pages ({doc.page_count} provided)"
                )

            pages: list[PageInput] = []
            for idx in range(doc.page_count):
                page = doc.load_page(idx)
                words = _extract_pdf_word_records(page)
                if len(words) >= PDF_TEXT_LAYER_MIN_WORDS:
                    pages.append(
                        PageInput(
                            page_number=idx + 1,
                            width=float(page.rect.width),
                            height=float(page.rect.height),
                            image_rgb=None,
                            text_layer_words=words,
                            used_text_layer=True,
                        )
                    )
                else:
                    image_rgb = _rasterise_pdf_page(page, dpi=PDF_RASTER_DPI)
                    pages.append(
                        PageInput(
                            page_number=idx + 1,
                            width=float(image_rgb.shape[1]),
                            height=float(image_rgb.shape[0]),
                            image_rgb=image_rgb,
                            text_layer_words=[],
                            used_text_layer=False,
                        )
                    )

            return DocumentInput(
                pages=pages,
                page_count=len(pages),
                is_pdf=True,
            )
        finally:
            doc.close()

    image_rgb, width, height = _open_image_rgb(data)
    if min(width, height) < MIN_SHORT_SIDE_PX:
        raise InputValidationError(
            f"image too small: short side is {min(width, height)} px "
            f"(minimum {MIN_SHORT_SIDE_PX} px)"
        )

    return DocumentInput(
        pages=[
            PageInput(
                page_number=1,
                width=float(width),
                height=float(height),
                image_rgb=image_rgb,
                text_layer_words=[],
                used_text_layer=False,
            )
        ],
        page_count=1,
        is_pdf=False,
    )


def load_first_page_for_precheck(
    data: bytes,
    *,
    filename: str | None = None,
    content_type: str | None = None,
) -> tuple[np.ndarray, int, int]:
    """Load only the first page for fast quality pre-check (no OCR, no <600 px rejection)."""
    if not data:
        raise InputValidationError("Empty file")

    if is_pdf_input(data, filename=filename, content_type=content_type):
        try:
            doc = fitz.open(stream=data, filetype="pdf")
        except Exception as exc:
            raise InputValidationError("Invalid or unreadable PDF file") from exc

        try:
            if doc.page_count == 0:
                raise InputValidationError("PDF contains no pages")
            if doc.page_count > MAX_PAGES:
                raise InputValidationError(
                    f"Document exceeds maximum of {MAX_PAGES} pages ({doc.page_count} provided)"
                )
            page = doc.load_page(0)
            target_scale = PDF_RASTER_DPI / 72.0
            orig_w = round(page.rect.width * target_scale)
            orig_h = round(page.rect.height * target_scale)
            arr = _rasterise_pdf_page(page, dpi=PRECHECK_PDF_DPI)
            return arr, orig_w, orig_h
        finally:
            doc.close()

    return _open_image_rgb(data)
