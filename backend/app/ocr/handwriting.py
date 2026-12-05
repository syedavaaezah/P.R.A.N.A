"""Google Cloud Vision handwriting OCR and assisted-manual fallback (05_OCR.md §10)."""

from __future__ import annotations

import io
import os
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image

from app.config import get_settings
from app.ocr.engine import (
    LOW_CONFIDENCE_FAILURE_THRESHOLD,
    PageOcrResult,
    group_words_into_lines,
)
from app.ocr.input import load_document_pages
from app.ocr.schema import BoxTransform, InputValidationError, WordRecord

HANDWRITING_MAX_PAGES = 5
HANDWRITING_MAX_SIDE_PX = 2000
HANDWRITING_MAX_BYTES = 4 * 1024 * 1024  # 4 MB per page
HANDWRITING_TIMEOUT_SECONDS = 30.0
HANDWRITING_FALLBACK_MESSAGE = (
    "We couldn't read the handwriting. Enter it here with the photo beside it."
)
HANDWRITING_PARSE_FALLBACK_MESSAGE = (
    "We read the handwriting but couldn't identify medicine fields. "
    "Enter them here with the photo beside it."
)


class HandwritingFallbackError(RuntimeError):
    """Raised internally when Cloud Vision cannot run and manual entry should take over."""

    def __init__(self, reason: str, *, code: str) -> None:
        super().__init__(reason)
        self.reason = reason
        self.code = code


def prepare_handwriting_page_jpeg(image_rgb: np.ndarray) -> tuple[bytes, BoxTransform]:
    """Apply light preprocessing only (resize longest side <= 2000 px, strip EXIF, JPEG <= 4 MB).

    Per 05_OCR.md §10.2, never binarise or denoise handwriting.
    """
    orig_h, orig_w = image_rgb.shape[:2]
    longest = max(orig_h, orig_w)
    working = image_rgb
    scale = 1.0
    if longest > HANDWRITING_MAX_SIDE_PX and longest > 0:
        scale = HANDWRITING_MAX_SIDE_PX / float(longest)
        new_w = max(1, round(orig_w * scale))
        new_h = max(1, round(orig_h * scale))
        working = cv2.resize(image_rgb, (new_w, new_h), interpolation=cv2.INTER_AREA)

    proc_h, proc_w = working.shape[:2]
    sx = proc_w / float(orig_w) if orig_w > 0 else 1.0
    sy = proc_h / float(orig_h) if orig_h > 0 else 1.0
    inv_matrix = (
        (1.0 / sx, 0.0, 0.0),
        (0.0, 1.0 / sy, 0.0),
        (0.0, 0.0, 1.0),
    )
    transform = BoxTransform(
        orig_width=orig_w,
        orig_height=orig_h,
        proc_width=proc_w,
        proc_height=proc_h,
        inv_matrix=inv_matrix,
    )

    pil_img = Image.fromarray(working)
    for quality in (90, 82, 72, 60, 48):
        buf = io.BytesIO()
        # Save without exif/info metadata so no EXIF/GPS/filename leaves server
        pil_img.save(buf, format="JPEG", quality=quality, optimize=True)
        payload = buf.getvalue()
        if len(payload) <= HANDWRITING_MAX_BYTES:
            return payload, transform

    # Final resize fallback if a dense image still exceeds 4 MB
    pil_small = pil_img.resize(
        (max(1, round(proc_w * 0.75)), max(1, round(proc_h * 0.75))),
        Image.Resampling.LANCZOS,
    )
    buf = io.BytesIO()
    pil_small.save(buf, format="JPEG", quality=70, optimize=True)
    new_w2, new_h2 = pil_small.size
    sx2 = new_w2 / float(orig_w) if orig_w > 0 else 1.0
    sy2 = new_h2 / float(orig_h) if orig_h > 0 else 1.0
    transform2 = BoxTransform(
        orig_width=orig_w,
        orig_height=orig_h,
        proc_width=new_w2,
        proc_height=new_h2,
        inv_matrix=((1.0 / sx2, 0.0, 0.0), (0.0, 1.0 / sy2, 0.0), (0.0, 0.0, 1.0)),
    )
    return buf.getvalue(), transform2


def _create_vision_client() -> Any:
    settings = get_settings()
    if not settings.ENABLE_HANDWRITING:
        raise HandwritingFallbackError("Handwriting OCR is disabled.", code="HANDWRITING_DISABLED")

    creds_path = (settings.GOOGLE_APPLICATION_CREDENTIALS or os.environ.get("GOOGLE_APPLICATION_CREDENTIALS") or "").strip()
    if not creds_path or not Path(creds_path).is_file():
        raise HandwritingFallbackError(
            "Google Cloud Vision credentials are not configured.",
            code="MISSING_CREDENTIALS",
        )

    os.environ["GOOGLE_APPLICATION_CREDENTIALS"] = creds_path
    try:
        from google.cloud import vision
    except ImportError as exc:
        raise HandwritingFallbackError(
            "google-cloud-vision package is not installed.",
            code="MISSING_PACKAGE",
        ) from exc

    try:
        return vision.ImageAnnotatorClient(), vision
    except Exception as exc:
        raise HandwritingFallbackError(
            "Google Cloud Vision client could not be initialized.",
            code="VISION_CLIENT_INIT_FAILED",
        ) from exc


def _vision_response_to_word_records(response: Any) -> list[WordRecord]:
    """Convert Google Cloud Vision `full_text_annotation` into WordRecord objects."""
    err = getattr(response, "error", None)
    if err and getattr(err, "message", ""):
        raise HandwritingFallbackError(
            f"Cloud Vision error: {err.message}",
            code="VISION_API_ERROR",
        )

    annotation = getattr(response, "full_text_annotation", None)
    if annotation is None:
        return []

    records: list[WordRecord] = []
    line_counter = 0

    pages = getattr(annotation, "pages", []) or []
    for block_idx, page in enumerate(pages):
        for b_idx, block in enumerate(getattr(page, "blocks", []) or []):
            for p_idx, para in enumerate(getattr(block, "paragraphs", []) or []):
                line_counter += 1
                for word in getattr(para, "words", []) or []:
                    symbols = getattr(word, "symbols", []) or []
                    text = "".join(str(getattr(sym, "text", "") or "") for sym in symbols).strip()
                    if not text:
                        continue

                    raw_conf = getattr(word, "confidence", None)
                    conf_pct = (
                        min(100.0, max(0.0, float(raw_conf) * 100.0))
                        if raw_conf is not None
                        else 70.0
                    )

                    bbox = getattr(word, "bounding_box", None)
                    vertices = getattr(bbox, "vertices", []) if bbox is not None else []
                    xs = [float(getattr(v, "x", 0) or 0) for v in vertices]
                    ys = [float(getattr(v, "y", 0) or 0) for v in vertices]
                    if xs and ys:
                        min_x, max_x = min(xs), max(xs)
                        min_y, max_y = min(ys), max(ys)
                    else:
                        min_x = max_x = min_y = max_y = 0.0

                    records.append(
                        WordRecord(
                            text=text,
                            conf=conf_pct,
                            left=min_x,
                            top=min_y,
                            width=max(0.0, max_x - min_x),
                            height=max(0.0, max_y - min_y),
                            block=block_idx * 100 + b_idx,
                            par=p_idx,
                            line=line_counter,
                        )
                    )
    return records


def call_cloud_vision_on_page(
    jpeg_bytes: bytes,
    *,
    client: Any,
    vision_mod: Any,
    timeout: float = HANDWRITING_TIMEOUT_SECONDS,
) -> list[WordRecord]:
    """Call `document_text_detection` on a single stripped JPEG page."""
    image = vision_mod.Image(content=jpeg_bytes)
    image_context = {"language_hints": ["en"]}
    try:
        response = client.document_text_detection(
            image=image,
            image_context=image_context,
            timeout=timeout,
        )
    except Exception as exc:
        raise HandwritingFallbackError(
            f"Cloud Vision request failed: {type(exc).__name__}",
            code="VISION_REQUEST_FAILED",
        ) from exc

    return _vision_response_to_word_records(response)


def build_manual_fallback_result(
    *,
    page_count: int = 1,
    requested_doc_type: str = "auto",
    warning: str = HANDWRITING_FALLBACK_MESSAGE,
    elapsed_seconds: float = 0.0,
) -> Any:
    """Return an empty assisted-manual-entry result per 05_OCR.md §10.5 & 04_API.md."""
    from app.ocr.pipeline import OcrPipelineResult, _empty_header

    doc_type = requested_doc_type if requested_doc_type in ("prescription", "lab_report") else "unknown"
    return OcrPipelineResult(
        status="needs_review",
        doc_type=doc_type,
        page_count=max(1, page_count),
        ocr_method="manual",
        is_handwritten=False,
        engine_version="manual",
        header=_empty_header(handwriting=False),
        items=[],
        lab_items=[],
        warnings=[warning] if warning else [],
        elapsed_seconds=elapsed_seconds,
    )


def run_handwriting_ocr(
    data: bytes,
    *,
    filename: str | None = None,
    content_type: str | None = None,
    requested_doc_type: str = "auto",
    account_name: str | None = None,
    vision_client: Any | None = None,
    vision_mod: Any | None = None,
) -> Any:
    """Run consented handwriting OCR via Google Cloud Vision, falling back to manual entry."""
    from app.ocr.pipeline import (
        OcrPipelineResult,
        _build_structured_result,
        _empty_header,
    )

    t0 = time.perf_counter()
    settings = get_settings()

    try:
        doc_input = load_document_pages(data, filename=filename, content_type=content_type)
    except InputValidationError as exc:
        return OcrPipelineResult(
            status="failed",
            doc_type=requested_doc_type if requested_doc_type in ("prescription", "lab_report") else "unknown",
            page_count=1,
            ocr_method="cloud_vision",
            is_handwritten=True,
            engine_version=None,
            header=_empty_header(handwriting=True),
            warnings=[],
            failure_reason=str(exc),
            failure_code="INPUT_INVALID",
            elapsed_seconds=time.perf_counter() - t0,
        )

    if doc_input.page_count > HANDWRITING_MAX_PAGES:
        return OcrPipelineResult(
            status="failed",
            doc_type=requested_doc_type if requested_doc_type in ("prescription", "lab_report") else "unknown",
            page_count=doc_input.page_count,
            ocr_method="cloud_vision",
            is_handwritten=True,
            engine_version=None,
            header=_empty_header(handwriting=True),
            warnings=[],
            failure_reason=f"Handwritten uploads support at most {HANDWRITING_MAX_PAGES} pages ({doc_input.page_count} provided).",
            failure_code="TOO_MANY_HANDWRITTEN_PAGES",
            elapsed_seconds=time.perf_counter() - t0,
        )

    try:
        if vision_client is not None and vision_mod is not None:
            client, vmod = vision_client, vision_mod
        else:
            client, vmod = _create_vision_client()
    except HandwritingFallbackError:
        return build_manual_fallback_result(
            page_count=doc_input.page_count,
            requested_doc_type=requested_doc_type,
            elapsed_seconds=time.perf_counter() - t0,
        )

    page_results: list[PageOcrResult] = []
    for page in doc_input.pages:
        if page.used_text_layer:
            # Unlikely for handwritten PDFs, still handle cleanly
            from app.ocr.engine import build_text_layer_page_result

            page_results.append(
                build_text_layer_page_result(
                    page.text_layer_words,
                    page_number=page.page_number,
                    page_width=page.width,
                    page_height=page.height,
                )
            )
            continue

        assert page.image_rgb is not None
        jpeg_bytes, transform = prepare_handwriting_page_jpeg(page.image_rgb)
        try:
            words = call_cloud_vision_on_page(
                jpeg_bytes,
                client=client,
                vision_mod=vmod,
            )
        except HandwritingFallbackError:
            return build_manual_fallback_result(
                page_count=doc_input.page_count,
                requested_doc_type=requested_doc_type,
                elapsed_seconds=time.perf_counter() - t0,
            )

        lines = group_words_into_lines(words)
        mean_conf = (sum(w.conf for w in words) / len(words)) if words else 0.0
        page_results.append(
            PageOcrResult(
                page_number=page.page_number,
                words=words,
                lines=lines,
                mean_conf=mean_conf,
                score=mean_conf * len(words),
                transform=transform,
                psm=None,
                variant_image="handwriting_light",
                failed=False,
            )
        )

    all_words = [word for page_result in page_results for word in page_result.words]
    mean_conf = sum(word.conf for word in all_words) / len(all_words) if all_words else 0.0
    if not all_words or mean_conf < LOW_CONFIDENCE_FAILURE_THRESHOLD:
        return build_manual_fallback_result(
            page_count=doc_input.page_count,
            requested_doc_type=requested_doc_type,
            elapsed_seconds=time.perf_counter() - t0,
        )

    result = _build_structured_result(
        page_results=page_results,
        page_count=doc_input.page_count,
        ocr_method="cloud_vision",
        is_handwritten=True,
        engine_version="google-cloud-vision",
        warnings=["Handwriting reading is less accurate. Please check every field."],
        requested_doc_type=requested_doc_type,
        account_name=account_name,
        debug_ocr=bool(settings.DEBUG_OCR),
        t0=t0,
    )
    if not result.items and not result.lab_items:
        return build_manual_fallback_result(
            page_count=doc_input.page_count,
            requested_doc_type=requested_doc_type,
            warning=HANDWRITING_PARSE_FALLBACK_MESSAGE,
            elapsed_seconds=time.perf_counter() - t0,
        )
    return result
