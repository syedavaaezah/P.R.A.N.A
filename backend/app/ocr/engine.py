"""Local Tesseract 5 OCR engine, line grouping, and coordinate mapping (05_OCR.md §2.3, §5)."""

from __future__ import annotations

import statistics
import subprocess
from collections import defaultdict
from dataclasses import dataclass, field

import numpy as np
import pytesseract

from app.config import get_settings
from app.ocr.schema import BoxTransform, WordRecord

OCR_TIMEOUT_SECONDS = 60
LOW_CONFIDENCE_FAILURE_THRESHOLD = 40.0
LINE_MERGE_CENTER_FACTOR = 0.6


class TesseractUnavailableError(RuntimeError):
    """Raised when the Tesseract 5 binary is missing or cannot execute."""

    def __init__(self, message: str, *, code: str = "TESSERACT_MISSING") -> None:
        super().__init__(message)
        self.code = code


@dataclass
class OcrLine:
    """Grouped line of OCR or PDF text-layer words."""

    words: list[WordRecord]
    text: str
    left: float
    top: float
    width: float
    height: float
    mean_conf: float

    @property
    def right(self) -> float:
        return self.left + self.width

    @property
    def bottom(self) -> float:
        return self.top + self.height

    @property
    def center_y(self) -> float:
        return self.top + (self.height / 2.0)


@dataclass
class PageOcrResult:
    """OCR word and line output for a single page."""

    page_number: int
    words: list[WordRecord]
    lines: list[OcrLine]
    mean_conf: float
    score: float
    transform: BoxTransform
    psm: int | None = None
    variant_image: str = "primary"
    used_text_layer: bool = False
    failed: bool = False
    error_code: str | None = None
    warnings: list[str] = field(default_factory=list)


def get_tesseract_version(tesseract_cmd: str | None = None) -> str:
    """Verify `tesseract --version` and return the short version string."""
    cmd = tesseract_cmd or get_settings().TESSERACT_CMD
    try:
        proc = subprocess.run(
            [cmd, "--version"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except (FileNotFoundError, OSError, subprocess.SubprocessError) as exc:
        raise TesseractUnavailableError(
            "Tesseract binary is not available on this server.",
            code="TESSERACT_MISSING",
        ) from exc

    if proc.returncode != 0:
        raise TesseractUnavailableError(
            f"Tesseract version check failed with exit code {proc.returncode}.",
            code="TESSERACT_CRASH",
        )
    first_line = (proc.stdout or proc.stderr or "").splitlines()[0:1]
    return first_line[0].strip()[:64] if first_line else "tesseract"


def _build_word_records(data: dict[str, list[object]]) -> list[WordRecord]:
    texts = data.get("text", [])
    confs = data.get("conf", [])
    lefts = data.get("left", [])
    tops = data.get("top", [])
    widths = data.get("width", [])
    heights = data.get("height", [])
    blocks = data.get("block_num", [])
    pars = data.get("par_num", [])
    lines = data.get("line_num", [])

    records: list[WordRecord] = []
    count = len(texts)
    for idx in range(count):
        raw_text = str(texts[idx] or "").strip()
        if not raw_text:
            continue
        try:
            conf_val = float(confs[idx])  # type: ignore[arg-type]
        except (TypeError, ValueError, IndexError):
            continue
        if conf_val < 0:
            continue

        records.append(
            WordRecord(
                text=raw_text,
                conf=min(100.0, max(0.0, conf_val)),
                left=float(lefts[idx]),  # type: ignore[arg-type]
                top=float(tops[idx]),  # type: ignore[arg-type]
                width=max(0.0, float(widths[idx])),  # type: ignore[arg-type]
                height=max(0.0, float(heights[idx])),  # type: ignore[arg-type]
                block=int(blocks[idx]) if idx < len(blocks) else 0,  # type: ignore[arg-type]
                par=int(pars[idx]) if idx < len(pars) else 0,  # type: ignore[arg-type]
                line=int(lines[idx]) if idx < len(lines) else 0,  # type: ignore[arg-type]
            )
        )
    return records


def _make_line(words: list[WordRecord]) -> OcrLine:
    ordered = sorted(words, key=lambda w: (w.left, w.top))
    min_x = min(w.left for w in ordered)
    min_y = min(w.top for w in ordered)
    max_x = max(w.left + w.width for w in ordered)
    max_y = max(w.top + w.height for w in ordered)
    mean_conf = sum(w.conf for w in ordered) / len(ordered)
    return OcrLine(
        words=ordered,
        text=" ".join(w.text for w in ordered),
        left=min_x,
        top=min_y,
        width=max(0.0, max_x - min_x),
        height=max(0.0, max_y - min_y),
        mean_conf=mean_conf,
    )


def group_words_into_lines(words: list[WordRecord]) -> list[OcrLine]:
    """Group words by (block, par, line), sort, and merge split same-band lines."""
    if not words:
        return []

    grouped: dict[tuple[int, int, int], list[WordRecord]] = defaultdict(list)
    for word in words:
        grouped[(word.block, word.par, word.line)].append(word)

    initial_lines = [_make_line(group) for group in grouped.values() if group]
    initial_lines.sort(key=lambda ln: (ln.top, ln.left))
    if len(initial_lines) <= 1:
        return initial_lines

    heights = [ln.height for ln in initial_lines if ln.height > 0]
    median_height = statistics.median(heights) if heights else 0.0
    merge_tol = LINE_MERGE_CENTER_FACTOR * median_height if median_height > 0 else 0.0

    merged: list[OcrLine] = []
    current_words: list[WordRecord] = list(initial_lines[0].words)
    current_center_y = initial_lines[0].center_y

    for ln in initial_lines[1:]:
        if merge_tol > 0.0 and abs(ln.center_y - current_center_y) <= merge_tol:
            current_words.extend(ln.words)
            combined = _make_line(current_words)
            current_center_y = combined.center_y
        else:
            merged.append(_make_line(current_words))
            current_words = list(ln.words)
            current_center_y = ln.center_y

    merged.append(_make_line(current_words))
    merged.sort(key=lambda ln: (ln.top, ln.left))
    return merged


def _run_single_tesseract(
    image: np.ndarray,
    *,
    psm: int,
    tesseract_cmd: str,
    timeout: int,
) -> tuple[list[WordRecord], float, float]:
    cfg = f"--oem 1 --psm {psm} -c preserve_interword_spaces=1"
    prev_cmd = pytesseract.pytesseract.tesseract_cmd
    try:
        pytesseract.pytesseract.tesseract_cmd = tesseract_cmd
        data = pytesseract.image_to_data(
            image,
            lang="eng",
            config=cfg,
            output_type=pytesseract.Output.DICT,
            timeout=timeout,
        )
    except (pytesseract.TesseractNotFoundError, FileNotFoundError) as exc:
        raise TesseractUnavailableError(
            "Tesseract binary is missing.",
            code="TESSERACT_MISSING",
        ) from exc
    except RuntimeError as exc:
        # pytesseract raises RuntimeError on timeout
        if "timeout" in str(exc).lower():
            raise TimeoutError(f"Tesseract timed out after {timeout}s") from exc
        raise
    finally:
        pytesseract.pytesseract.tesseract_cmd = prev_cmd

    words = _build_word_records(data)
    if not words:
        return [], 0.0, 0.0
    mean_conf = sum(w.conf for w in words) / len(words)
    score = mean_conf * len(words)
    return words, mean_conf, score


def ocr_image_page(
    primary_image: np.ndarray,
    *,
    page_number: int,
    transform: BoxTransform,
    otsu_image: np.ndarray | None = None,
    tesseract_cmd: str | None = None,
    timeout: int = OCR_TIMEOUT_SECONDS,
) -> PageOcrResult:
    """Run Tesseract (--psm 6 and --psm 4) and return best PageOcrResult."""
    cmd = tesseract_cmd or get_settings().TESSERACT_CMD

    best_words: list[WordRecord] = []
    best_mean_conf = 0.0
    best_score = -1.0
    best_psm: int | None = None
    best_variant = "primary"
    warnings: list[str] = []

    def _evaluate_image(label: str, img: np.ndarray) -> bool:
        nonlocal best_words, best_mean_conf, best_score, best_psm, best_variant
        timed_out_or_crashed = False
        for psm in (6, 4):
            try:
                words, mean_conf, score = _run_single_tesseract(
                    img,
                    psm=psm,
                    tesseract_cmd=cmd,
                    timeout=timeout,
                )
            except TesseractUnavailableError:
                raise
            except TimeoutError:
                timed_out_or_crashed = True
                warnings.append(f"Page {page_number} OCR timed out on psm {psm}.")
                continue
            except (pytesseract.TesseractError, OSError, ValueError):
                timed_out_or_crashed = True
                warnings.append(f"Page {page_number} OCR failed on psm {psm}.")
                continue

            if score > best_score:
                best_score = score
                best_words = words
                best_mean_conf = mean_conf
                best_psm = psm
                best_variant = label
        return timed_out_or_crashed

    had_error = _evaluate_image("primary", primary_image)

    # Try Otsu binarisation fallback if primary yielded sparse or low-confidence text
    if otsu_image is not None and (len(best_words) < 5 or best_mean_conf < 65.0):
        had_error = _evaluate_image("otsu", otsu_image) or had_error

    if best_score < 0 and had_error:
        return PageOcrResult(
            page_number=page_number,
            words=[],
            lines=[],
            mean_conf=0.0,
            score=0.0,
            transform=transform,
            psm=None,
            variant_image="primary",
            failed=True,
            error_code="OCR_TIMEOUT_OR_ERROR",
            warnings=warnings,
        )

    lines = group_words_into_lines(best_words)
    return PageOcrResult(
        page_number=page_number,
        words=best_words,
        lines=lines,
        mean_conf=best_mean_conf,
        score=max(0.0, best_score),
        transform=transform,
        psm=best_psm,
        variant_image=best_variant,
        failed=False,
        warnings=warnings,
    )


def build_text_layer_page_result(
    words: list[WordRecord],
    *,
    page_number: int,
    page_width: float,
    page_height: float,
) -> PageOcrResult:
    """Wrap PyMuPDF born-digital PDF text-layer words into a PageOcrResult."""
    transform = BoxTransform.identity(max(1, round(page_width)), max(1, round(page_height)))
    lines = group_words_into_lines(words)
    mean_conf = (sum(w.conf for w in words) / len(words)) if words else 0.0
    return PageOcrResult(
        page_number=page_number,
        words=words,
        lines=lines,
        mean_conf=mean_conf,
        score=mean_conf * len(words),
        transform=transform,
        psm=None,
        variant_image="text_layer",
        used_text_layer=True,
        failed=False,
    )


def map_words_to_original_box(
    words: list[WordRecord],
    *,
    page_number: int,
    transform: BoxTransform,
) -> dict[str, int | float] | None:
    """Map the union box of `words` back to normalized [0, 1] original page coordinates."""
    if not words:
        return None
    min_x = min(w.left for w in words)
    min_y = min(w.top for w in words)
    max_x = max(w.left + w.width for w in words)
    max_y = max(w.top + w.height for w in words)
    x, y, w, h = transform.map_box_to_original(
        min_x,
        min_y,
        max(0.0, max_x - min_x),
        max(0.0, max_y - min_y),
    )
    return {
        "page": page_number,
        "x": round(x, 4),
        "y": round(y, 4),
        "w": round(w, 4),
        "h": round(h, 4),
    }
