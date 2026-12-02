"""End-to-end OCR pipeline orchestrator and eval predictor adapter (05_OCR.md §2, §4, §5)."""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app.config import get_settings
from app.ocr.classify import classify_document
from app.ocr.confidence import ParsedField
from app.ocr.engine import (
    LOW_CONFIDENCE_FAILURE_THRESHOLD,
    PageOcrResult,
    TesseractUnavailableError,
    build_text_layer_page_result,
    get_tesseract_version,
    ocr_image_page,
)
from app.ocr.eval.runner import PredictionBundle, VariantLiteral
from app.ocr.input import load_document_pages
from app.ocr.parse_lab import ParsedLabItem, parse_lab_report
from app.ocr.parse_prescription import ParsedPrescriptionItem, parse_prescription
from app.ocr.preprocess import preprocess_image
from app.ocr.schema import InputValidationError, PreprocessVariant


@dataclass
class OcrPipelineResult:
    """Complete in-memory OCR pipeline result ready for API persistence or evaluation."""

    status: str  # "needs_review" | "failed"
    doc_type: str  # "prescription" | "lab_report" | "unknown"
    page_count: int
    ocr_method: str  # "tesseract" | "cloud_vision" | "manual"
    is_handwritten: bool
    engine_version: str | None
    header: dict[str, ParsedField]
    items: list[ParsedPrescriptionItem] = field(default_factory=list)
    lab_items: list[ParsedLabItem] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    failure_reason: str | None = None
    failure_code: str | None = None
    debug_payload: dict[str, Any] | None = None
    elapsed_seconds: float = 0.0

    def to_api_detail_dict(self, document_id: str) -> dict[str, Any]:
        """Serialize strictly to `GET /api/documents/{id}` contract (04_API.md)."""
        empty_box: dict[str, Any] = {}
        empty_field = {"value": "", "confidence": 0.0, "flagged": False, "box": empty_box}

        header_dict = {
            "record_date": self.header.get("record_date", ParsedField()).to_api_dict()
            if "record_date" in self.header
            else dict(empty_field),
            "doctor_name": self.header.get("doctor_name", ParsedField()).to_api_dict()
            if "doctor_name" in self.header
            else dict(empty_field),
            "clinic_name": self.header.get("clinic_name", ParsedField()).to_api_dict()
            if "clinic_name" in self.header
            else dict(empty_field),
        }

        items_list = []
        for item in self.items:
            # Strict API OcrPrescriptionFields has drug_name, strength, frequency, duration, timing
            fields_dict = {
                key: item.fields[key].to_api_dict()
                for key in ("drug_name", "strength", "frequency", "duration", "timing")
                if key in item.fields
            }
            items_list.append(
                {
                    "item_id": item.item_id,
                    "kind": "prescription_item",
                    "fields": fields_dict,
                }
            )

        lab_list = []
        for lab in self.lab_items:
            lab_list.append(
                {
                    "item_id": lab.item_id,
                    "test_name": lab.test_name.to_api_dict(),
                    "value": lab.value.to_api_dict(),
                    "unit": lab.unit.to_api_dict(),
                    "ref_range": lab.ref_range.to_api_dict(),
                    "flag": lab.flag,
                }
            )

        return {
            "id": document_id,
            "status": self.status,
            "doc_type": self.doc_type,
            "page_count": self.page_count,
            "ocr_method": self.ocr_method,
            "is_handwritten": self.is_handwritten,
            "header": header_dict,
            "items": items_list,
            "lab_items": lab_list,
            "warnings": self.warnings,
        }


def _empty_header(*, handwriting: bool = False) -> dict[str, ParsedField]:
    return {
        "record_date": ParsedField(value="", confidence=0.0, flagged=handwriting),
        "doctor_name": ParsedField(value="", confidence=0.0, flagged=handwriting),
        "clinic_name": ParsedField(value="", confidence=0.0, flagged=handwriting),
        "report_name": ParsedField(value="", confidence=0.0, flagged=handwriting),
        "lab_name": ParsedField(value="", confidence=0.0, flagged=handwriting),
        "sample_date": ParsedField(value="", confidence=0.0, flagged=handwriting),
    }


def _run_printed_pages(
    data: bytes,
    *,
    filename: str | None = None,
    content_type: str | None = None,
    variant: PreprocessVariant = "full",
) -> tuple[list[PageOcrResult], int, str | None, list[str]]:
    doc_input = load_document_pages(data, filename=filename, content_type=content_type)
    warnings: list[str] = list(doc_input.warnings)
    page_results: list[PageOcrResult] = []
    engine_version: str | None = None

    needs_tesseract = any(not p.used_text_layer for p in doc_input.pages)
    if needs_tesseract:
        engine_version = get_tesseract_version()
    else:
        engine_version = "pymupdf-text-layer"

    for page in doc_input.pages:
        if page.used_text_layer:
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
        prep = preprocess_image(page.image_rgb, variant=variant)
        for w in prep.warnings:
            if w not in warnings:
                warnings.append(w)

        ocr_res = ocr_image_page(
            prep.primary_image,
            page_number=page.page_number,
            transform=prep.transform,
            otsu_image=prep.otsu_image,
        )
        for w in ocr_res.warnings:
            if w not in warnings:
                warnings.append(w)
        page_results.append(ocr_res)

    return page_results, doc_input.page_count, engine_version, warnings


def run_ocr_pipeline(
    data: bytes,
    *,
    filename: str | None = None,
    content_type: str | None = None,
    requested_doc_type: str = "auto",
    handwritten: bool = False,
    variant: PreprocessVariant = "full",
    account_name: str | None = None,
) -> OcrPipelineResult:
    """Execute the complete OCR pipeline on image/PDF bytes in memory."""
    t0 = time.perf_counter()
    settings = get_settings()

    if handwritten:
        from app.ocr.handwriting import run_handwriting_ocr

        return run_handwriting_ocr(
            data,
            filename=filename,
            content_type=content_type,
            requested_doc_type=requested_doc_type,
            account_name=account_name,
        )

    try:
        page_results, page_count, engine_version, warnings = _run_printed_pages(
            data,
            filename=filename,
            content_type=content_type,
            variant=variant,
        )
    except InputValidationError as exc:
        return OcrPipelineResult(
            status="failed",
            doc_type=requested_doc_type if requested_doc_type in ("prescription", "lab_report") else "unknown",
            page_count=1,
            ocr_method="tesseract",
            is_handwritten=False,
            engine_version=None,
            header=_empty_header(),
            warnings=[],
            failure_reason=str(exc),
            failure_code="INPUT_INVALID",
            elapsed_seconds=time.perf_counter() - t0,
        )
    except TesseractUnavailableError as exc:
        return OcrPipelineResult(
            status="failed",
            doc_type=requested_doc_type if requested_doc_type in ("prescription", "lab_report") else "unknown",
            page_count=1,
            ocr_method="tesseract",
            is_handwritten=False,
            engine_version=None,
            header=_empty_header(),
            warnings=[],
            failure_reason="We couldn't read this document. Try taking a clearer photo or enter it manually.",
            failure_code=exc.code,
            elapsed_seconds=time.perf_counter() - t0,
        )

    return _build_structured_result(
        page_results=page_results,
        page_count=page_count,
        ocr_method="tesseract",
        is_handwritten=False,
        engine_version=engine_version,
        warnings=warnings,
        requested_doc_type=requested_doc_type,
        account_name=account_name,
        debug_ocr=bool(settings.DEBUG_OCR),
        t0=t0,
    )


def _build_structured_result(
    *,
    page_results: list[PageOcrResult],
    page_count: int,
    ocr_method: str,
    is_handwritten: bool,
    engine_version: str | None,
    warnings: list[str],
    requested_doc_type: str,
    account_name: str | None,
    debug_ocr: bool,
    t0: float,
) -> OcrPipelineResult:
    all_words = [w for pr in page_results for w in pr.words]
    all_lines = [ln for pr in page_results for ln in pr.lines]

    mean_conf = (sum(w.conf for w in all_words) / len(all_words)) if all_words else 0.0
    if not all_words or mean_conf < LOW_CONFIDENCE_FAILURE_THRESHOLD:
        return OcrPipelineResult(
            status="failed",
            doc_type=requested_doc_type if requested_doc_type in ("prescription", "lab_report") else "unknown",
            page_count=page_count,
            ocr_method=ocr_method,
            is_handwritten=is_handwritten,
            engine_version=engine_version,
            header=_empty_header(handwriting=is_handwritten),
            warnings=warnings,
            failure_reason="We couldn't read this document. Try brighter lighting, flatten the page, or enter it manually.",
            failure_code="LOW_CONFIDENCE_OR_EMPTY",
            debug_payload=(
                {"lines": [ln.text for ln in all_lines], "mean_conf": mean_conf}
                if debug_ocr
                else None
            ),
            elapsed_seconds=time.perf_counter() - t0,
        )

    cls_res = classify_document(all_lines, requested_doc_type=requested_doc_type)

    header = _empty_header(handwriting=is_handwritten)
    items: list[ParsedPrescriptionItem] = []
    lab_items: list[ParsedLabItem] = []

    if cls_res.doc_type == "prescription":
        parsed_rx = parse_prescription(
            page_results,
            handwriting=is_handwritten,
            account_name=account_name,
        )
        header.update(parsed_rx.header)
        items = parsed_rx.items
        for w in parsed_rx.warnings:
            if w not in warnings:
                warnings.append(w)
    elif cls_res.doc_type == "lab_report":
        parsed_lab = parse_lab_report(
            page_results,
            handwriting=is_handwritten,
            account_name=account_name,
        )
        header.update(parsed_lab.header)
        lab_items = parsed_lab.lab_items
        for w in parsed_lab.warnings:
            if w not in warnings:
                warnings.append(w)
    else:
        # Unknown doc_type: try both parsers softly only to check if one yields results; keep doc_type="unknown"
        parsed_rx = parse_prescription(page_results, handwriting=is_handwritten, account_name=account_name)
        parsed_lab = parse_lab_report(page_results, handwriting=is_handwritten, account_name=account_name)
        if len(parsed_rx.items) > len(parsed_lab.lab_items):
            header.update(parsed_rx.header)
            items = parsed_rx.items
        elif parsed_lab.lab_items:
            header.update(parsed_lab.header)
            lab_items = parsed_lab.lab_items

    debug_payload: dict[str, Any] | None = None
    if debug_ocr:
        debug_payload = {
            "mean_conf": round(mean_conf, 2),
            "doc_type_scores": {
                "prescription": cls_res.prescription_score,
                "lab": cls_res.lab_score,
            },
            "pages": [
                {
                    "page": pr.page_number,
                    "psm": pr.psm,
                    "variant_image": pr.variant_image,
                    "used_text_layer": pr.used_text_layer,
                    "lines": [ln.text for ln in pr.lines],
                }
                for pr in page_results
            ],
        }

    return OcrPipelineResult(
        status="needs_review",
        doc_type=cls_res.doc_type,
        page_count=page_count,
        ocr_method=ocr_method,
        is_handwritten=is_handwritten,
        engine_version=engine_version,
        header=header,
        items=items,
        lab_items=lab_items,
        warnings=warnings,
        debug_payload=debug_payload,
        elapsed_seconds=time.perf_counter() - t0,
    )


def run_eval_pipeline(
    sample_path: Path,
    variant: VariantLiteral,
    is_handwritten: bool,
) -> PredictionBundle:
    """Adapter invoked by `app.ocr.eval.runner.run_evaluation`."""
    data = sample_path.read_bytes()
    result = run_ocr_pipeline(
        data,
        filename=sample_path.name,
        handwritten=is_handwritten,
        variant=variant,
    )

    raw_lines: dict[str, str] = {}
    top3_suggestions: dict[str, list[str]] = {}

    header_dict = {
        k: {
            "value": f.value,
            "confidence": f.confidence,
            "flagged": f.flagged,
            "raw": f.raw,
        }
        for k, f in result.header.items()
    }
    for k, f in result.header.items():
        if f.raw_line:
            raw_lines[f"header.{k}"] = f.raw_line

    items_list = []
    for idx, item in enumerate(result.items):
        fields_dict = {}
        for fname, fval in item.fields.items():
            fields_dict[fname] = {
                "value": fval.value,
                "confidence": fval.confidence,
                "flagged": fval.flagged,
                "raw": fval.raw,
                "suggestion": fval.suggestion,
                "top3_suggestions": fval.top3_suggestions,
            }
            if fval.raw_line:
                raw_lines[f"items[{idx}].{fname}"] = fval.raw_line
            if fval.top3_suggestions:
                top3_suggestions[f"items[{idx}].{fname}"] = fval.top3_suggestions
        items_list.append({"kind": "prescription_item", "fields": fields_dict})

    lab_list = []
    for idx, lab in enumerate(result.lab_items):
        lab_list.append(
            {
                "test_name": {
                    "value": lab.test_name.value,
                    "confidence": lab.test_name.confidence,
                    "flagged": lab.test_name.flagged,
                },
                "value": {
                    "value": lab.value.value,
                    "confidence": lab.value.confidence,
                    "flagged": lab.value.flagged,
                },
                "unit": {
                    "value": lab.unit.value,
                    "confidence": lab.unit.confidence,
                    "flagged": lab.unit.flagged,
                },
                "ref_range": {
                    "value": lab.ref_range.value,
                    "confidence": lab.ref_range.confidence,
                    "flagged": lab.ref_range.flagged,
                },
                "flag": lab.flag,
            }
        )
        for fname in ("test_name", "value", "unit", "ref_range"):
            fobj: ParsedField = getattr(lab, fname)
            if fobj.raw_line:
                raw_lines[f"lab_items[{idx}].{fname}"] = fobj.raw_line

    return PredictionBundle(
        prediction={
            "doc_type": result.doc_type,
            "page_count": result.page_count,
            "is_handwritten": result.is_handwritten,
            "header": header_dict,
            "items": items_list,
            "lab_items": lab_list,
        },
        elapsed_seconds=result.elapsed_seconds,
        raw_lines=raw_lines,
        top3_suggestions=top3_suggestions,
    )
