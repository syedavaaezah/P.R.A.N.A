"""Evaluation sample discovery, runner orchestration, and result persistence."""

from __future__ import annotations

import importlib
import json
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from pydantic import ValidationError

from app.ocr.eval.metrics import EvalSummary, evaluate_dataset, evaluate_sample
from app.ocr.eval.schema import (
    PredictionDocument,
    SampleEvalResult,
    TruthDocument,
    adapt_prediction,
)
from app.schemas.documents import DocumentDetailResponse

EVAL_DIR = Path(__file__).resolve().parent
DEFAULT_RESULTS_DIR = EVAL_DIR / "results"
SUPPORTED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".pdf"}
VariantLiteral = Literal["noprep", "basic", "full"]


class PipelineNotImplementedError(RuntimeError):
    """Raised when the OCR pipeline (Module 2+) is not yet implemented."""


@dataclass(frozen=True)
class SamplePair:
    """A paired document image/PDF and its validated ground-truth document."""

    sample_id: str
    sample_path: Path
    truth_path: Path
    truth: TruthDocument


@dataclass
class PredictionBundle:
    """Prediction output plus optional evaluation metadata returned by a predictor."""

    prediction: DocumentDetailResponse | Mapping[str, Any] | PredictionDocument
    elapsed_seconds: float | None = None
    raw_lines: dict[str, str] = field(default_factory=dict)
    top3_suggestions: dict[str, list[str]] = field(default_factory=dict)


PredictorFn = Callable[[Path, VariantLiteral, bool], PredictionBundle]


def resolve_sample_dir(set_ref: str) -> Path:
    """Resolve `--set` either as a named subfolder in eval/ or a filesystem path."""
    candidate = EVAL_DIR / set_ref
    if candidate.is_dir():
        return candidate
    path = Path(set_ref)
    if path.is_dir():
        return path
    raise FileNotFoundError(
        f"Sample set directory not found: {set_ref!r} "
        f"(checked {candidate} and {path.resolve()})"
    )


def discover_sample_pairs(sample_dir: Path) -> list[SamplePair]:
    """Discover and validate `<name>.(jpg|jpeg|png|pdf)` + `<name>.truth.json` pairs."""
    if not sample_dir.is_dir():
        raise FileNotFoundError(f"Sample directory does not exist: {sample_dir}")

    media_by_stem: dict[str, Path] = {}
    truth_by_stem: dict[str, Path] = {}

    for entry in sorted(sample_dir.iterdir()):
        if not entry.is_file() or entry.name.startswith("."):
            continue
        if entry.name.endswith(".truth.json"):
            stem = entry.name[: -len(".truth.json")]
            truth_by_stem[stem] = entry
        elif entry.suffix.lower() in SUPPORTED_EXTENSIONS:
            stem = entry.stem
            if stem in media_by_stem:
                raise ValueError(
                    f"Duplicate media files for sample stem {stem!r}: "
                    f"{media_by_stem[stem].name} and {entry.name}"
                )
            media_by_stem[stem] = entry

    missing_truth = sorted(set(media_by_stem) - set(truth_by_stem))
    if missing_truth:
        raise ValueError(f"Missing .truth.json for sample(s): {', '.join(missing_truth)}")

    missing_media = sorted(set(truth_by_stem) - set(media_by_stem))
    if missing_media:
        raise ValueError(f"Missing document image/PDF for truth file(s): {', '.join(missing_media)}")

    pairs: list[SamplePair] = []
    for stem in sorted(media_by_stem):
        truth_path = truth_by_stem[stem]
        try:
            truth_data = json.loads(truth_path.read_text(encoding="utf-8"))
            truth = TruthDocument.model_validate(truth_data)
        except (OSError, json.JSONDecodeError, ValidationError) as exc:
            raise ValueError(f"Invalid truth file {truth_path.name}: {exc}") from exc

        pairs.append(
            SamplePair(
                sample_id=stem,
                sample_path=media_by_stem[stem],
                truth_path=truth_path,
                truth=truth,
            )
        )

    return pairs


def load_pipeline_predictor() -> PredictorFn:
    """Load the Module 2 OCR pipeline predictor if implemented."""
    try:
        pipeline_mod = importlib.import_module("app.ocr.pipeline")
    except ModuleNotFoundError as exc:
        if exc.name in ("app.ocr.pipeline", "app.ocr"):
            raise PipelineNotImplementedError(
                "OCR pipeline (`app.ocr.pipeline`) is not implemented yet (Module 2)."
            ) from exc
        raise

    run_fn = getattr(pipeline_mod, "run_eval_pipeline", None)
    if not callable(run_fn):
        raise PipelineNotImplementedError(
            "OCR pipeline (`app.ocr.pipeline.run_eval_pipeline`) is not implemented yet (Module 2)."
        )
    return run_fn


def _allocate_result_path(results_dir: Path, timestamp: datetime) -> Path:
    results_dir.mkdir(parents=True, exist_ok=True)
    base_stem = timestamp.strftime("%Y-%m-%d_%H%M%S")
    candidate = results_dir / f"{base_stem}.json"
    counter = 1
    while candidate.exists():
        candidate = results_dir / f"{base_stem}_{counter}.json"
        counter += 1
    return candidate


def run_evaluation(
    *,
    set_ref: str = "samples",
    variant: VariantLiteral = "full",
    predictor: PredictorFn | None = None,
    results_dir: Path | None = None,
) -> tuple[EvalSummary, Path]:
    """Run evaluation over a sample set and persist timestamped JSON metrics."""
    sample_dir = resolve_sample_dir(set_ref)
    pairs = discover_sample_pairs(sample_dir)

    active_predictor = predictor if predictor is not None else load_pipeline_predictor()

    if not pairs:
        raise ValueError(f"No sample pairs found in {sample_dir}")

    is_handwritten_set = sample_dir.name == "samples_handwritten"
    sample_results: list[SampleEvalResult] = []

    for pair in pairs:
        t0 = time.perf_counter()
        bundle = active_predictor(pair.sample_path, variant, is_handwritten_set)
        measured_elapsed = time.perf_counter() - t0
        elapsed = bundle.elapsed_seconds if bundle.elapsed_seconds is not None else measured_elapsed

        adapted = adapt_prediction(
            bundle.prediction,
            raw_lines=bundle.raw_lines,
            top3_suggestions=bundle.top3_suggestions,
        )
        sample_results.append(
            evaluate_sample(
                sample_id=pair.sample_id,
                sample_path=str(pair.sample_path),
                truth=pair.truth,
                prediction=adapted,
                elapsed_seconds=elapsed,
            )
        )

    summary = evaluate_dataset(
        dataset=sample_dir.name,
        variant=variant,
        sample_results=sample_results,
        include_handwriting=is_handwritten_set,
    )

    now = datetime.now(UTC)
    out_dir = results_dir if results_dir is not None else DEFAULT_RESULTS_DIR
    result_path = _allocate_result_path(out_dir, now)
    payload = {
        "generated_at": now.isoformat(),
        "summary": summary.model_dump(),
    }
    result_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return summary, result_path
