"""Evaluation comparison, aggregation, and reporting metrics."""

from __future__ import annotations

from collections import defaultdict

from pydantic import BaseModel, Field

from app.ocr.eval.normalise import fields_match, normalise_text
from app.ocr.eval.schema import (
    DiffEntry,
    FieldComparison,
    PredictedField,
    PredictedLabItem,
    PredictedPrescriptionItem,
    PredictionDocument,
    SampleEvalResult,
    TruthDocument,
    TruthLabItem,
    TruthPrescriptionItem,
)

_PRESCRIPTION_HEADER_FIELDS = ("record_date", "doctor_name", "clinic_name")
_LAB_HEADER_FIELDS = ("report_name", "lab_name", "sample_date")
_ALL_HEADER_FIELDS = _PRESCRIPTION_HEADER_FIELDS + _LAB_HEADER_FIELDS

_PRESCRIPTION_ITEM_FIELDS: tuple[tuple[str, bool], ...] = (
    ("drug_name", True),
    ("strength", True),
    ("form", False),
    ("frequency", False),
    ("duration", False),
    ("timing", False),
)

_LAB_OCR_FIELDS: tuple[tuple[str, bool], ...] = (
    ("test_name", True),
    ("value", True),
    ("unit", False),
    ("ref_range", False),
)


class FieldStats(BaseModel):
    """Per-field accuracy summary."""

    correct: int = 0
    total: int = 0
    accuracy: float | None = None


class FlagMetrics(BaseModel):
    """OCR field-flag precision, recall, and silent error rate."""

    tp: int = 0
    fp: int = 0
    fn: int = 0
    tn: int = 0
    total_fields: int = 0
    precision: float | None = None
    recall: float | None = None
    silent_error_rate: float = 0.0


class HandwritingMetrics(BaseModel):
    """Handwriting-specific metrics per 05_OCR.md §10.8."""

    drug_name_exact: FieldStats = Field(default_factory=FieldStats)
    drug_name_top3: FieldStats = Field(default_factory=FieldStats)
    strength: FieldStats = Field(default_factory=FieldStats)
    frequency: FieldStats = Field(default_factory=FieldStats)
    duration: FieldStats = Field(default_factory=FieldStats)
    mean_seconds_per_page: float = 0.0


class EvalSummary(BaseModel):
    """Aggregated evaluation report across a dataset."""

    dataset: str
    variant: str
    sample_count: int
    total_pages: int
    total_seconds: float
    mean_seconds_per_page: float
    doc_type_correct: int
    doc_type_accuracy: float
    field_stats: dict[str, FieldStats]
    numeric_lab_value: FieldStats
    lab_flag_accuracy: FieldStats
    flag_metrics: FlagMetrics
    handwriting: HandwritingMetrics | None = None
    diffs: list[DiffEntry] = Field(default_factory=list)


def _should_evaluate_field(expected: str, got: str, *, required: bool) -> bool:
    if required:
        return True
    return expected.strip() != "" or got.strip() != ""


def _compare_ocr_field(
    *,
    field_name: str,
    field_path: str,
    expected: str,
    pred_field: PredictedField | None,
    required: bool,
) -> FieldComparison | None:
    got = pred_field.value if pred_field is not None else ""
    if not _should_evaluate_field(expected, got, required=required):
        return None

    matched = fields_match(field_name, expected, got)
    if expected.strip() == "" and got.strip() == "" and required:
        # A required field with empty expected value in truth should not appear in valid
        # truth files; if both are empty, treat missing prediction conservatively as error
        # only when truth expects a value.
        matched = False

    confidence = pred_field.confidence if pred_field is not None else 0.0
    flagged = pred_field.flagged if pred_field is not None else False
    raw_line = pred_field.raw_line if pred_field is not None else ""

    in_top3: bool | None = None
    if field_name == "drug_name":
        if matched:
            in_top3 = True
        elif pred_field is not None and pred_field.top3_suggestions:
            in_top3 = any(
                fields_match("drug_name", expected, candidate)
                for candidate in pred_field.top3_suggestions[:3]
            )
        else:
            in_top3 = False

    return FieldComparison(
        field_name=field_name,
        field_path=field_path,
        required=required,
        participates_in_flag_metrics=True,
        expected=expected,
        got=got,
        matched=matched,
        confidence=confidence,
        flagged=flagged,
        raw_line=raw_line,
        in_top3_suggestions=in_top3,
    )


def _align_prescription_items(
    truth_items: list[TruthPrescriptionItem],
    pred_items: list[PredictedPrescriptionItem],
) -> tuple[list[tuple[int, TruthPrescriptionItem, PredictedPrescriptionItem | None]], list[tuple[int, PredictedPrescriptionItem]]]:
    used_pred: set[int] = set()
    aligned: list[tuple[int, TruthPrescriptionItem, PredictedPrescriptionItem | None]] = []
    unmatched_truth_indices: list[int] = []

    # First pass: align by normalised drug_name
    for t_idx, t_item in enumerate(truth_items):
        t_name = normalise_text(t_item.fields.drug_name)
        match_idx: int | None = None
        if t_name:
            for p_idx, p_item in enumerate(pred_items):
                if p_idx in used_pred:
                    continue
                p_name = normalise_text(p_item.fields.get("drug_name", PredictedField()).value)
                if p_name == t_name:
                    match_idx = p_idx
                    break
        if match_idx is not None:
            used_pred.add(match_idx)
            aligned.append((t_idx, t_item, pred_items[match_idx]))
        else:
            aligned.append((t_idx, t_item, None))
            unmatched_truth_indices.append(t_idx)

    # Second pass: pair remaining unmatched truth items with remaining predicted items in order
    remaining_pred = [i for i in range(len(pred_items)) if i not in used_pred]
    for pos, t_idx in enumerate(unmatched_truth_indices):
        if pos >= len(remaining_pred):
            break
        p_idx = remaining_pred[pos]
        used_pred.add(p_idx)
        _, t_item, _ = aligned[t_idx]
        aligned[t_idx] = (t_idx, t_item, pred_items[p_idx])

    extra_preds = [(i, pred_items[i]) for i in range(len(pred_items)) if i not in used_pred]
    return aligned, extra_preds


def _align_lab_items(
    truth_items: list[TruthLabItem],
    pred_items: list[PredictedLabItem],
) -> tuple[list[tuple[int, TruthLabItem, PredictedLabItem | None]], list[tuple[int, PredictedLabItem]]]:
    used_pred: set[int] = set()
    aligned: list[tuple[int, TruthLabItem, PredictedLabItem | None]] = []
    unmatched_truth_indices: list[int] = []

    # First pass: align by normalised test_name
    for t_idx, t_item in enumerate(truth_items):
        t_name = normalise_text(t_item.test_name)
        match_idx: int | None = None
        if t_name:
            for p_idx, p_item in enumerate(pred_items):
                if p_idx in used_pred:
                    continue
                p_name = normalise_text(p_item.test_name.value)
                if p_name == t_name:
                    match_idx = p_idx
                    break
        if match_idx is not None:
            used_pred.add(match_idx)
            aligned.append((t_idx, t_item, pred_items[match_idx]))
        else:
            aligned.append((t_idx, t_item, None))
            unmatched_truth_indices.append(t_idx)

    # Second pass: pair remaining unmatched truth rows with remaining predicted rows in order
    remaining_pred = [i for i in range(len(pred_items)) if i not in used_pred]
    for pos, t_idx in enumerate(unmatched_truth_indices):
        if pos >= len(remaining_pred):
            break
        p_idx = remaining_pred[pos]
        used_pred.add(p_idx)
        _, t_item, _ = aligned[t_idx]
        aligned[t_idx] = (t_idx, t_item, pred_items[p_idx])

    extra_preds = [(i, pred_items[i]) for i in range(len(pred_items)) if i not in used_pred]
    return aligned, extra_preds


def evaluate_sample(
    *,
    sample_id: str,
    sample_path: str,
    truth: TruthDocument,
    prediction: PredictionDocument,
    elapsed_seconds: float,
) -> SampleEvalResult:
    """Evaluate a single sample prediction against its ground truth."""
    comparisons: list[FieldComparison] = []

    # Header fields (all optional; empty in both truth & pred is skipped)
    for field_name in _ALL_HEADER_FIELDS:
        expected = getattr(truth.header, field_name)
        pred_field = prediction.header.get(field_name)
        comp = _compare_ocr_field(
            field_name=field_name,
            field_path=f"header.{field_name}",
            expected=expected,
            pred_field=pred_field,
            required=False,
        )
        if comp is not None:
            comparisons.append(comp)

    # Prescription items
    aligned_rx, extra_rx = _align_prescription_items(truth.items, prediction.items)
    for t_idx, t_item, p_item in aligned_rx:
        for field_name, required in _PRESCRIPTION_ITEM_FIELDS:
            expected = getattr(t_item.fields, field_name)
            pred_field = p_item.fields.get(field_name) if p_item is not None else None
            comp = _compare_ocr_field(
                field_name=field_name,
                field_path=f"items[{t_idx}].{field_name}",
                expected=expected,
                pred_field=pred_field,
                required=required,
            )
            if comp is not None:
                comparisons.append(comp)

    for p_idx, p_item in extra_rx:
        for field_name, _ in _PRESCRIPTION_ITEM_FIELDS:
            pred_field = p_item.fields.get(field_name)
            if pred_field is not None and pred_field.value.strip() != "":
                comp = _compare_ocr_field(
                    field_name=field_name,
                    field_path=f"extra_items[{p_idx}].{field_name}",
                    expected="",
                    pred_field=pred_field,
                    required=False,
                )
                if comp is not None:
                    comparisons.append(comp)

    # Lab items
    aligned_labs, extra_labs = _align_lab_items(truth.lab_items, prediction.lab_items)
    for t_idx, t_lab, p_lab in aligned_labs:
        for field_name, required in _LAB_OCR_FIELDS:
            expected = getattr(t_lab, field_name)
            pred_field = getattr(p_lab, field_name) if p_lab is not None else None
            comp = _compare_ocr_field(
                field_name=field_name,
                field_path=f"lab_items[{t_idx}].{field_name}",
                expected=expected,
                pred_field=pred_field,
                required=required,
            )
            if comp is not None:
                comparisons.append(comp)

        # Clinical lab abnormality flag (separate from OCR field-flag metrics)
        expected_flag = t_lab.flag
        got_flag = p_lab.flag if p_lab is not None else ""
        if expected_flag.strip() != "" or got_flag.strip() != "":
            comparisons.append(
                FieldComparison(
                    field_name="lab_flag",
                    field_path=f"lab_items[{t_idx}].flag",
                    required=False,
                    participates_in_flag_metrics=False,
                    expected=expected_flag,
                    got=got_flag,
                    matched=fields_match("flag", expected_flag, got_flag),
                    confidence=1.0 if p_lab is not None and p_lab.flag_present else 0.0,
                    flagged=False,
                    raw_line="",
                )
            )

    for p_idx, p_lab in extra_labs:
        for field_name, _ in _LAB_OCR_FIELDS:
            pred_field = getattr(p_lab, field_name)
            if pred_field.value.strip() != "":
                comp = _compare_ocr_field(
                    field_name=field_name,
                    field_path=f"extra_lab_items[{p_idx}].{field_name}",
                    expected="",
                    pred_field=pred_field,
                    required=False,
                )
                if comp is not None:
                    comparisons.append(comp)
        if p_lab.flag.strip() != "":
            comparisons.append(
                FieldComparison(
                    field_name="lab_flag",
                    field_path=f"extra_lab_items[{p_idx}].flag",
                    required=False,
                    participates_in_flag_metrics=False,
                    expected="",
                    got=p_lab.flag,
                    matched=False,
                    confidence=1.0,
                    flagged=False,
                    raw_line="",
                )
            )

    return SampleEvalResult(
        sample_id=sample_id,
        sample_path=sample_path,
        expected_doc_type=truth.doc_type,
        predicted_doc_type=prediction.doc_type,
        doc_type_matched=normalise_text(truth.doc_type) == normalise_text(prediction.doc_type),
        page_count=max(prediction.page_count, 1),
        elapsed_seconds=elapsed_seconds,
        field_comparisons=comparisons,
    )


def _finalize_stats(correct: int, total: int) -> FieldStats:
    return FieldStats(
        correct=correct,
        total=total,
        accuracy=(correct / total) if total > 0 else None,
    )


def evaluate_dataset(
    *,
    dataset: str,
    variant: str,
    sample_results: list[SampleEvalResult],
    include_handwriting: bool = False,
) -> EvalSummary:
    """Aggregate sample evaluation results into summary metrics and diff entries."""
    sample_count = len(sample_results)
    total_pages = sum(r.page_count for r in sample_results)
    total_seconds = sum(r.elapsed_seconds for r in sample_results)
    mean_spp = (total_seconds / total_pages) if total_pages > 0 else 0.0

    doc_type_correct = sum(1 for r in sample_results if r.doc_type_matched)
    doc_type_accuracy = (doc_type_correct / sample_count) if sample_count > 0 else 0.0

    per_field_counts: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    lab_flag_counts = [0, 0]
    numeric_lab_counts = [0, 0]

    tp = fp = fn = tn = 0
    total_ocr_fields = 0

    hw_drug_exact = [0, 0]
    hw_drug_top3 = [0, 0]
    hw_strength = [0, 0]
    hw_frequency = [0, 0]
    hw_duration = [0, 0]

    diffs: list[DiffEntry] = []

    for res in sample_results:
        if not res.doc_type_matched:
            diffs.append(
                DiffEntry(
                    sample=res.sample_id,
                    field="doc_type",
                    expected=res.expected_doc_type,
                    got=res.predicted_doc_type,
                    confidence=0.0,
                    flagged=False,
                    raw_line="",
                )
            )

        for comp in res.field_comparisons:
            if not comp.matched:
                diffs.append(
                    DiffEntry(
                        sample=res.sample_id,
                        field=comp.field_path,
                        expected=comp.expected,
                        got=comp.got,
                        confidence=comp.confidence,
                        flagged=comp.flagged,
                        raw_line=comp.raw_line,
                    )
                )

            if comp.field_name == "lab_flag":
                lab_flag_counts[1] += 1
                if comp.matched:
                    lab_flag_counts[0] += 1
                continue

            # OCR field accuracy
            per_field_counts[comp.field_name][1] += 1
            if comp.matched:
                per_field_counts[comp.field_name][0] += 1

            if comp.field_name == "value":
                numeric_lab_counts[1] += 1
                if comp.matched:
                    numeric_lab_counts[0] += 1

            # OCR field-flag precision / recall / silent error rate
            if comp.participates_in_flag_metrics:
                total_ocr_fields += 1
                is_wrong = not comp.matched
                if comp.flagged and is_wrong:
                    tp += 1
                elif comp.flagged and not is_wrong:
                    fp += 1
                elif (not comp.flagged) and is_wrong:
                    fn += 1
                else:
                    tn += 1

            if include_handwriting:
                if comp.field_name == "drug_name":
                    hw_drug_exact[1] += 1
                    if comp.matched:
                        hw_drug_exact[0] += 1
                    hw_drug_top3[1] += 1
                    if comp.in_top3_suggestions:
                        hw_drug_top3[0] += 1
                elif comp.field_name == "strength":
                    hw_strength[1] += 1
                    if comp.matched:
                        hw_strength[0] += 1
                elif comp.field_name == "frequency":
                    hw_frequency[1] += 1
                    if comp.matched:
                        hw_frequency[0] += 1
                elif comp.field_name == "duration":
                    hw_duration[1] += 1
                    if comp.matched:
                        hw_duration[0] += 1

    field_stats = {
        name: _finalize_stats(counts[0], counts[1])
        for name, counts in sorted(per_field_counts.items())
    }

    flag_metrics = FlagMetrics(
        tp=tp,
        fp=fp,
        fn=fn,
        tn=tn,
        total_fields=total_ocr_fields,
        precision=(tp / (tp + fp)) if (tp + fp) > 0 else None,
        recall=(tp / (tp + fn)) if (tp + fn) > 0 else None,
        silent_error_rate=(fn / total_ocr_fields) if total_ocr_fields > 0 else 0.0,
    )

    hw_metrics: HandwritingMetrics | None = None
    if include_handwriting:
        hw_metrics = HandwritingMetrics(
            drug_name_exact=_finalize_stats(hw_drug_exact[0], hw_drug_exact[1]),
            drug_name_top3=_finalize_stats(hw_drug_top3[0], hw_drug_top3[1]),
            strength=_finalize_stats(hw_strength[0], hw_strength[1]),
            frequency=_finalize_stats(hw_frequency[0], hw_frequency[1]),
            duration=_finalize_stats(hw_duration[0], hw_duration[1]),
            mean_seconds_per_page=mean_spp,
        )

    return EvalSummary(
        dataset=dataset,
        variant=variant,
        sample_count=sample_count,
        total_pages=total_pages,
        total_seconds=total_seconds,
        mean_seconds_per_page=mean_spp,
        doc_type_correct=doc_type_correct,
        doc_type_accuracy=doc_type_accuracy,
        field_stats=field_stats,
        numeric_lab_value=_finalize_stats(numeric_lab_counts[0], numeric_lab_counts[1]),
        lab_flag_accuracy=_finalize_stats(lab_flag_counts[0], lab_flag_counts[1]),
        flag_metrics=flag_metrics,
        handwriting=hw_metrics,
        diffs=diffs,
    )


def _fmt_pct(value: float | None) -> str:
    if value is None:
        return "N/A"
    return f"{value * 100:.1f}%"


def format_summary_table(summary: EvalSummary) -> str:
    """Format the evaluation summary as a human-readable CLI table."""
    lines: list[str] = [
        f"OCR Evaluation Summary | set={summary.dataset} | variant={summary.variant}",
        (
            f"Samples: {summary.sample_count} | Pages: {summary.total_pages} | "
            f"Time/page: {summary.mean_seconds_per_page:.3f}s"
        ),
        "-" * 68,
        f"{'Metric':<32} {'Correct/Total':<16} {'Score':>10}",
        "-" * 68,
        (
            f"{'doc_type classification':<32} "
            f"{summary.doc_type_correct}/{summary.sample_count:<14} "
            f"{_fmt_pct(summary.doc_type_accuracy):>10}"
        ),
    ]

    for field_name, stats in summary.field_stats.items():
        ratio = f"{stats.correct}/{stats.total}"
        lines.append(f"{field_name:<32} {ratio:<16} {_fmt_pct(stats.accuracy):>10}")

    if summary.numeric_lab_value.total > 0:
        ratio = f"{summary.numeric_lab_value.correct}/{summary.numeric_lab_value.total}"
        lines.append(
            f"{'numeric lab value (exact)':<32} {ratio:<16} "
            f"{_fmt_pct(summary.numeric_lab_value.accuracy):>10}"
        )

    if summary.lab_flag_accuracy.total > 0:
        ratio = f"{summary.lab_flag_accuracy.correct}/{summary.lab_flag_accuracy.total}"
        lines.append(
            f"{'clinical lab flag':<32} {ratio:<16} "
            f"{_fmt_pct(summary.lab_flag_accuracy.accuracy):>10}"
        )

    fm = summary.flag_metrics
    lines.extend(
        [
            "-" * 68,
            (
                f"{'OCR flag precision (TP/(TP+FP))':<32} "
                f"{fm.tp}/{fm.tp + fm.fp:<14} {_fmt_pct(fm.precision):>10}"
            ),
            (
                f"{'OCR flag recall (TP/(TP+FN))':<32} "
                f"{fm.tp}/{fm.tp + fm.fn:<14} {_fmt_pct(fm.recall):>10}"
            ),
            (
                f"{'Silent error rate (FN/all)':<32} "
                f"{fm.fn}/{fm.total_fields:<14} {_fmt_pct(fm.silent_error_rate):>10}"
            ),
        ]
    )

    if summary.handwriting is not None:
        hw = summary.handwriting
        lines.extend(
            [
                "-" * 68,
                "Handwriting metrics (05_OCR.md §10.8):",
                (
                    f"  drug_name exact:     {hw.drug_name_exact.correct}/"
                    f"{hw.drug_name_exact.total} ({_fmt_pct(hw.drug_name_exact.accuracy)})"
                ),
                (
                    f"  drug_name top-3:     {hw.drug_name_top3.correct}/"
                    f"{hw.drug_name_top3.total} ({_fmt_pct(hw.drug_name_top3.accuracy)})"
                ),
                (
                    f"  dose (strength):     {hw.strength.correct}/"
                    f"{hw.strength.total} ({_fmt_pct(hw.strength.accuracy)})"
                ),
                (
                    f"  frequency:           {hw.frequency.correct}/"
                    f"{hw.frequency.total} ({_fmt_pct(hw.frequency.accuracy)})"
                ),
                (
                    f"  duration:            {hw.duration.correct}/"
                    f"{hw.duration.total} ({_fmt_pct(hw.duration.accuracy)})"
                ),
            ]
        )

    return "\n".join(lines)


def format_diff(diffs: list[DiffEntry]) -> str:
    """Format failing fields for `--diff` output."""
    if not diffs:
        return "No failing fields."

    lines = ["", "Failing fields (--diff):", "-" * 68]
    for entry in diffs:
        lines.append(
            f"[{entry.sample}] {entry.field} | "
            f"expected={entry.expected!r} | got={entry.got!r} | "
            f"conf={entry.confidence:.2f} | flagged={entry.flagged}"
        )
        if entry.raw_line:
            lines.append(f"  raw_line: {entry.raw_line!r}")
    return "\n".join(lines)
