"""Unit tests for the PRANA OCR evaluation harness (Module 1)."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.ocr.eval.__main__ import build_parser, main
from app.ocr.eval.metrics import (
    evaluate_dataset,
    evaluate_sample,
    format_diff,
    format_summary_table,
)
from app.ocr.eval.normalise import fields_match
from app.ocr.eval.runner import (
    PipelineNotImplementedError,
    PredictionBundle,
    discover_sample_pairs,
    run_evaluation,
)
from app.ocr.eval.schema import TruthDocument, adapt_prediction
from app.schemas.documents import (
    DocumentDetailResponse,
    NormalizedBox,
    OcrFieldValue,
    OcrHeader,
    OcrPrescriptionFields,
    OcrPrescriptionItem,
)


def _field(
    value: str,
    *,
    confidence: float = 0.95,
    flagged: bool = False,
    raw: str | None = None,
    suggestion: str | None = None,
) -> OcrFieldValue:
    return OcrFieldValue(
        value=value,
        raw=raw,
        confidence=confidence,
        flagged=flagged,
        suggestion=suggestion,
        box=NormalizedBox(),
    )


def test_truth_schema_accepts_prescription_and_lab_whitelists() -> None:
    rx_truth = TruthDocument.model_validate(
        {
            "doc_type": "prescription",
            "header": {
                "record_date": "2026-10-14",
                "doctor_name": "Dr. S. Rao",
                "clinic_name": "City Clinic",
            },
            "items": [
                {
                    "kind": "prescription_item",
                    "fields": {
                        "drug_name": "Metformin",
                        "strength": "500 mg",
                        "form": "tablet",
                        "frequency": "1-0-1",
                        "duration": "30 days",
                        "timing": "After food",
                    },
                }
            ],
        }
    )
    assert rx_truth.doc_type == "prescription"
    assert rx_truth.items[0].fields.form == "tablet"
    assert rx_truth.lab_items == []

    lab_truth = TruthDocument.model_validate(
        {
            "doc_type": "lab_report",
            "header": {
                "report_name": "Diabetes Panel",
                "lab_name": "Metro Diagnostics",
                "sample_date": "2026-10-12",
            },
            "lab_items": [
                {
                    "test_name": "HbA1c",
                    "value": "7.4",
                    "unit": "%",
                    "ref_range": "4.0-5.6",
                    "flag": "high",
                }
            ],
        }
    )
    assert lab_truth.header.report_name == "Diabetes Panel"
    assert lab_truth.header.sample_date == "2026-10-12"
    assert lab_truth.lab_items[0].flag == "high"


def test_truth_schema_forbids_extra_fields_and_invalid_doc_type() -> None:
    with pytest.raises(ValidationError):
        TruthDocument.model_validate(
            {
                "doc_type": "prescription",
                "unexpected_key": "nope",
            }
        )

    with pytest.raises(ValidationError):
        TruthDocument.model_validate(
            {
                "doc_type": "discharge_summary",
            }
        )


def test_conservative_normalisation_rules() -> None:
    assert fields_match("doctor_name", "Dr.  S.  Rao", "dr. s. rao")
    assert fields_match("strength", "500 mg", "500mg")
    assert fields_match("duration", "30 days", "30days")
    assert fields_match("frequency", "1-0-1", "1 – 0 – 1")
    assert fields_match("ref_range", "4.0-5.6", "4.0 – 5.6")

    # Medical abbreviations must NOT be mapped to numeric equivalents
    assert not fields_match("frequency", "1-0-1", "BD")
    assert not fields_match("frequency", "1-0-0", "OD")
    assert not fields_match("frequency", "twice daily", "BD")

    # Numeric lab values: strict decimal precision (dropped decimal is an error)
    assert fields_match("value", "7.4", "7.4")
    assert fields_match("value", "<100", "< 100")
    assert not fields_match("value", "7.4", "74")
    assert not fields_match("value", "120", "12")


def test_strict_api_schema_adapter_and_missing_fields_count_as_fn() -> None:
    """Strict DocumentDetailResponse lacks `form` and lab header fields; missing expected values are FN."""
    truth = TruthDocument.model_validate(
        {
            "doc_type": "prescription",
            "header": {
                "record_date": "2026-10-14",
                "doctor_name": "Dr. S. Rao",
                "clinic_name": "",
            },
            "items": [
                {
                    "kind": "prescription_item",
                    "fields": {
                        "drug_name": "Metformin",
                        "strength": "500 mg",
                        "form": "tablet",
                        "frequency": "1-0-1",
                        "duration": "",
                        "timing": "",
                    },
                }
            ],
        }
    )

    api_pred = DocumentDetailResponse(
        id="doc-1",
        status="needs_review",
        doc_type="prescription",
        page_count=1,
        ocr_method="tesseract",
        is_handwritten=False,
        header=OcrHeader(
            record_date=_field("2026-10-14", confidence=0.95, flagged=False),
            doctor_name=_field("Dr. S. Rao", confidence=0.92, flagged=False),
            clinic_name=_field("", confidence=0.0, flagged=False),
        ),
        items=[
            OcrPrescriptionItem(
                item_id="tmp-1",
                kind="prescription_item",
                fields=OcrPrescriptionFields(
                    drug_name=_field("Metformin", confidence=0.96, flagged=False),
                    strength=_field("500 mg", confidence=0.94, flagged=False),
                    frequency=_field("1-0-1", confidence=0.90, flagged=False),
                    duration=_field("", confidence=0.0, flagged=False),
                    timing=_field("", confidence=0.0, flagged=False),
                ),
            )
        ],
        lab_items=[],
        warnings=[],
    )

    adapted = adapt_prediction(api_pred)
    assert adapted.items[0].fields["form"].present is False
    assert adapted.items[0].fields["form"].value == ""

    sample_res = evaluate_sample(
        sample_id="rx_01",
        sample_path="rx_01.png",
        truth=truth,
        prediction=adapted,
        elapsed_seconds=0.5,
    )
    summary = evaluate_dataset(
        dataset="samples",
        variant="full",
        sample_results=[sample_res],
    )

    # Optional empty fields (clinic_name, duration, timing, report_name, lab_name, sample_date)
    # are skipped; evaluated OCR fields are: record_date, doctor_name, drug_name, strength, form, frequency (6).
    # `form` was expected ("tablet") but absent in strict API response -> 1 error & 1 FN.
    assert summary.flag_metrics.total_fields == 6
    assert summary.flag_metrics.tn == 5
    assert summary.flag_metrics.fn == 1
    assert summary.flag_metrics.tp == 0
    assert summary.flag_metrics.fp == 0
    assert summary.flag_metrics.silent_error_rate == pytest.approx(1 / 6)
    assert summary.field_stats["form"].correct == 0
    assert summary.field_stats["form"].total == 1


def test_doc_type_and_clinical_lab_flag_stay_separate_from_ocr_flag_metrics() -> None:
    truth = TruthDocument.model_validate(
        {
            "doc_type": "lab_report",
            "header": {
                "report_name": "Lipid & Glucose",
                "lab_name": "Central Lab",
                "sample_date": "2026-10-10",
            },
            "lab_items": [
                {
                    "test_name": "HbA1c",
                    "value": "7.4",
                    "unit": "%",
                    "ref_range": "4.0-5.6",
                    "flag": "high",
                },
                {
                    "test_name": "Creatinine",
                    "value": "0.9",
                    "unit": "mg/dL",
                    "ref_range": "0.7-1.3",
                    "flag": "normal",
                },
            ],
        }
    )

    # Wrong doc_type ("prescription"), wrong clinical lab flag on HbA1c ("normal" vs "high"),
    # TP on HbA1c value (wrong "74" and flagged=True),
    # FP on Creatinine unit (right "mg/dL" and flagged=True),
    # FN on Creatinine value (missing "" and flagged=False).
    pred_dict = {
        "doc_type": "prescription",
        "page_count": 2,
        "header": {
            "report_name": {"value": "Lipid & Glucose", "confidence": 0.95, "flagged": False},
            "lab_name": {"value": "Central Lab", "confidence": 0.95, "flagged": False},
            "sample_date": {"value": "2026-10-10", "confidence": 0.95, "flagged": False},
        },
        "items": [],
        "lab_items": [
            {
                "test_name": {"value": "Creatinine", "confidence": 0.95, "flagged": False},
                "value": {"value": "", "confidence": 0.0, "flagged": False},
                "unit": {"value": "mg/dL", "confidence": 0.72, "flagged": True},
                "ref_range": {"value": "0.7-1.3", "confidence": 0.91, "flagged": False},
                "flag": "normal",
            },
            {
                "test_name": {"value": "HbA1c", "confidence": 0.98, "flagged": False},
                "value": {"value": "74", "confidence": 0.65, "flagged": True, "raw": "HbA1c 74 %"},
                "unit": {"value": "%", "confidence": 0.95, "flagged": False},
                "ref_range": {"value": "4.0-5.6", "confidence": 0.92, "flagged": False},
                "flag": "normal",
            },
        ],
    }

    adapted = adapt_prediction(pred_dict)
    res = evaluate_sample(
        sample_id="lab_01",
        sample_path="lab_01.pdf",
        truth=truth,
        prediction=adapted,
        elapsed_seconds=4.0,
    )
    summary = evaluate_dataset(dataset="samples", variant="full", sample_results=[res])

    assert summary.doc_type_correct == 0
    assert summary.doc_type_accuracy == 0.0
    assert summary.lab_flag_accuracy.correct == 1
    assert summary.lab_flag_accuracy.total == 2
    assert summary.numeric_lab_value.correct == 0
    assert summary.numeric_lab_value.total == 2

    # OCR field-flag metrics exclude doc_type and clinical lab_flag:
    # 3 header + 4 HbA1c OCR fields + 4 Creatinine OCR fields = 11 OCR fields
    assert summary.flag_metrics.total_fields == 11
    assert summary.flag_metrics.tp == 1
    assert summary.flag_metrics.fp == 1
    assert summary.flag_metrics.fn == 1
    assert summary.flag_metrics.tn == 8
    assert summary.flag_metrics.precision == pytest.approx(0.5)
    assert summary.flag_metrics.recall == pytest.approx(0.5)
    assert summary.flag_metrics.silent_error_rate == pytest.approx(1 / 11)
    assert summary.mean_seconds_per_page == pytest.approx(2.0)

    diff_text = format_diff(summary.diffs)
    assert "doc_type" in diff_text
    assert "HbA1c 74 %" in diff_text
    table_text = format_summary_table(summary)
    assert "clinical lab flag" in table_text
    assert "Silent error rate" in table_text


def test_unmatched_truth_items_count_missing_fields_as_errors_and_fn() -> None:
    truth = TruthDocument.model_validate(
        {
            "doc_type": "prescription",
            "items": [
                {
                    "kind": "prescription_item",
                    "fields": {
                        "drug_name": "Metformin",
                        "strength": "500 mg",
                        "frequency": "1-0-1",
                    },
                }
            ],
        }
    )
    empty_pred = adapt_prediction({"doc_type": "prescription", "items": [], "lab_items": []})
    res = evaluate_sample(
        sample_id="rx_missing",
        sample_path="rx_missing.png",
        truth=truth,
        prediction=empty_pred,
        elapsed_seconds=0.2,
    )
    summary = evaluate_dataset(dataset="samples", variant="noprep", sample_results=[res])
    # drug_name, strength, frequency all missed and unflagged -> 3 FN
    assert summary.flag_metrics.total_fields == 3
    assert summary.flag_metrics.fn == 3
    assert summary.flag_metrics.silent_error_rate == pytest.approx(1.0)


def test_runner_preserves_timestamped_results_and_handwriting_metrics(tmp_path: Path) -> None:
    hw_dir = tmp_path / "samples_handwritten"
    hw_dir.mkdir()
    results_dir = tmp_path / "results"

    (hw_dir / "hw1.jpg").write_bytes(b"fake-jpg")
    (hw_dir / "hw1.truth.json").write_text(
        json.dumps(
            {
                "doc_type": "prescription",
                "items": [
                    {
                        "kind": "prescription_item",
                        "fields": {
                            "drug_name": "Atorvastatin",
                            "strength": "10 mg",
                            "frequency": "0-0-1",
                            "duration": "30 days",
                        },
                    }
                ],
            }
        ),
        encoding="utf-8",
    )

    def mock_predictor(sample_path: Path, variant: str, is_hw: bool) -> PredictionBundle:
        assert is_hw is True
        return PredictionBundle(
            prediction={
                "doc_type": "prescription",
                "page_count": 1,
                "is_handwritten": True,
                "header": {},
                "items": [
                    {
                        "kind": "prescription_item",
                        "fields": {
                            "drug_name": {
                                "value": "Atorvastin",
                                "confidence": 0.72,
                                "flagged": True,
                                "top3_suggestions": ["Atorvastatin", "Rosuvastatin"],
                            },
                            "strength": {"value": "10 mg", "confidence": 0.78, "flagged": True},
                            "frequency": {"value": "0-0-1", "confidence": 0.75, "flagged": True},
                            "duration": {"value": "30 days", "confidence": 0.74, "flagged": True},
                        },
                    }
                ],
                "lab_items": [],
            },
            elapsed_seconds=1.25,
            raw_lines={"items[0].drug_name": "Tab Atorvastin 10mg 0-0-1 x 30d"},
        )

    summary1, out1 = run_evaluation(
        set_ref=str(hw_dir),
        variant="full",
        predictor=mock_predictor,
        results_dir=results_dir,
    )
    summary2, out2 = run_evaluation(
        set_ref=str(hw_dir),
        variant="basic",
        predictor=mock_predictor,
        results_dir=results_dir,
    )

    assert out1.exists()
    assert out2.exists()
    assert out1 != out2
    assert summary1.handwriting is not None
    assert summary1.handwriting.drug_name_exact.accuracy == pytest.approx(0.0)
    assert summary1.handwriting.drug_name_top3.accuracy == pytest.approx(1.0)
    assert summary1.handwriting.strength.accuracy == pytest.approx(1.0)
    assert summary2.variant == "basic"


def test_discover_sample_pairs_validation_errors(tmp_path: Path) -> None:
    (tmp_path / "only_image.png").write_bytes(b"png")
    with pytest.raises(ValueError, match=r"Missing \.truth\.json"):
        discover_sample_pairs(tmp_path)

    (tmp_path / "only_image.png").unlink()
    (tmp_path / "bad.jpg").write_bytes(b"jpg")
    (tmp_path / "bad.truth.json").write_text('{"doc_type": "invalid"}', encoding="utf-8")
    with pytest.raises(ValueError, match="Invalid truth file"):
        discover_sample_pairs(tmp_path)


def test_cli_reports_unimplemented_pipeline_without_writing_results(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    parser = build_parser()
    parsed = parser.parse_args(["run", "--set", "samples", "--variant", "noprep", "--diff"])
    assert parsed.command == "run"
    assert parsed.sample_set == "samples"
    assert parsed.variant == "noprep"
    assert parsed.diff is True

    sample_dir = tmp_path / "samples"
    sample_dir.mkdir()
    (sample_dir / "doc1.png").write_bytes(b"png")
    (sample_dir / "doc1.truth.json").write_text(
        json.dumps({"doc_type": "prescription"}),
        encoding="utf-8",
    )

    def _raise_missing_pipeline(name: str):
        if name == "app.ocr.pipeline":
            raise ModuleNotFoundError("No module named 'app.ocr.pipeline'", name="app.ocr.pipeline")
        raise AssertionError(f"Unexpected import: {name}")

    monkeypatch.setattr("app.ocr.eval.runner.importlib.import_module", _raise_missing_pipeline)

    with pytest.raises(PipelineNotImplementedError):
        run_evaluation(set_ref=str(sample_dir), results_dir=tmp_path / "results")

    exit_code = main(["run", "--set", str(sample_dir), "--variant", "full", "--diff"])
    captured = capsys.readouterr()
    assert exit_code == 1
    assert "not implemented yet" in captured.err
    assert "Validated 1 sample pair(s)" in captured.err
    assert not (tmp_path / "results").exists()


def test_cli_module_invocation_handles_empty_or_valid_sample_set(tmp_path: Path) -> None:
    backend_dir = Path(__file__).resolve().parents[3]
    results_dir = Path(__file__).resolve().parent / "results"
    before = {p.name for p in results_dir.iterdir()}

    empty_dir = tmp_path / "empty_samples"
    empty_dir.mkdir()
    proc = subprocess.run(
        [sys.executable, "-m", "app.ocr.eval", "run", "--set", str(empty_dir), "--variant", "full"],
        cwd=str(backend_dir),
        capture_output=True,
        text=True,
        check=False,
    )
    after = {p.name for p in results_dir.iterdir()}

    assert proc.returncode == 1
    assert "No sample pairs found" in proc.stderr
    assert before == after
