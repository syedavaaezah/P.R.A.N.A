"""Internal OCR pipeline data models, configuration, and box transform utilities."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

import numpy as np

QualityIssueCode = Literal["blurry", "dark", "glare", "small", "cut_off", "skewed"]
PreprocessVariant = Literal["noprep", "basic", "full"]


class InputValidationError(ValueError):
    """Raised when an uploaded document fails input validation."""


@dataclass(frozen=True)
class WordRecord:
    """Word-level OCR or PDF text-layer record.

    `conf` uses the 0-100 scale (`100.0` for born-digital PDF text-layer words,
    corresponding to normalized confidence `1.0`).
    """

    text: str
    conf: float
    left: float
    top: float
    width: float
    height: float
    block: int = 0
    par: int = 0
    line: int = 0


@dataclass
class PageInput:
    """Normalized page representation returned by input handling."""

    page_number: int
    width: float
    height: float
    image_rgb: np.ndarray | None = None
    text_layer_words: list[WordRecord] = field(default_factory=list)
    used_text_layer: bool = False


@dataclass
class DocumentInput:
    """Validated input document ready for preprocessing or text-layer consumption."""

    pages: list[PageInput]
    page_count: int
    is_pdf: bool
    warnings: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class QualityIssue:
    """Single image quality pre-check issue."""

    code: QualityIssueCode
    message: str


@dataclass
class QualityReport:
    """Result of the fast first-page quality pre-check."""

    ok: bool
    issues: list[QualityIssue] = field(default_factory=list)
    tips: list[str] = field(default_factory=list)
    metrics: dict[str, float] = field(default_factory=dict)


@dataclass(frozen=True)
class BoxTransform:
    """Tracks cumulative geometric transforms so processed boxes map back to original [0, 1]."""

    orig_width: int
    orig_height: int
    proc_width: int
    proc_height: int
    inv_matrix: tuple[
        tuple[float, float, float],
        tuple[float, float, float],
        tuple[float, float, float],
    ] = (
        (1.0, 0.0, 0.0),
        (0.0, 1.0, 0.0),
        (0.0, 0.0, 1.0),
    )

    @classmethod
    def identity(cls, width: int, height: int) -> BoxTransform:
        """Create an identity transform for an unprocessed image."""
        return cls(
            orig_width=width,
            orig_height=height,
            proc_width=width,
            proc_height=height,
        )

    def map_box_to_original(
        self,
        left: float,
        top: float,
        width: float,
        height: float,
    ) -> tuple[float, float, float, float]:
        """Map a processed-image pixel box to normalized `(x, y, w, h)` in `[0.0, 1.0]`."""
        if self.orig_width <= 0 or self.orig_height <= 0:
            return (0.0, 0.0, 0.0, 0.0)

        corners = np.array(
            [
                [left, top, 1.0],
                [left + width, top, 1.0],
                [left + width, top + height, 1.0],
                [left, top + height, 1.0],
            ],
            dtype=np.float64,
        )
        inv = np.array(self.inv_matrix, dtype=np.float64)
        projected = (inv @ corners.T).T
        denom = np.where(np.abs(projected[:, 2:3]) < 1e-9, 1e-9, projected[:, 2:3])
        pts = projected[:, :2] / denom

        min_x = float(np.clip(np.min(pts[:, 0]) / self.orig_width, 0.0, 1.0))
        min_y = float(np.clip(np.min(pts[:, 1]) / self.orig_height, 0.0, 1.0))
        max_x = float(np.clip(np.max(pts[:, 0]) / self.orig_width, 0.0, 1.0))
        max_y = float(np.clip(np.max(pts[:, 1]) / self.orig_height, 0.0, 1.0))

        return (min_x, min_y, max(0.0, max_x - min_x), max(0.0, max_y - min_y))


@dataclass(frozen=True)
class PreprocessConfig:
    """Switchable preprocessing configuration for `noprep`, `basic`, and `full` variants.

    Variant presets:
    - `noprep`: preserves original image without any preprocessing steps.
    - `basic`: resize (~2000 px), grayscale, deskew (±15°), adaptive + Otsu binarisation.
    - `full`: resize, grayscale, illumination correction, fastNlMeansDenoising(h=10),
      deskew + optional high-confidence Tesseract OSD, adaptive + Otsu binarisation,
      and optional perspective crop (largest quad > 40% image area).
    """

    variant: PreprocessVariant = "full"
    resize: bool = True
    grayscale: bool = True
    illumination_correction: bool = True
    denoise: bool = True
    deskew: bool = True
    osd: bool = True
    binarise: bool = True
    perspective_crop: bool = True

    target_width: int = 2000
    max_width: int = 3000
    denoise_h: float = 10.0
    max_deskew_degrees: float = 15.0
    adaptive_block_size: int = 31
    adaptive_c: int = 15
    min_perspective_area_ratio: float = 0.40
    osd_min_confidence: float = 2.0
    tesseract_cmd: str | None = None

    @classmethod
    def from_variant(
        cls,
        variant: PreprocessVariant = "full",
        **overrides: Any,
    ) -> PreprocessConfig:
        """Build a `PreprocessConfig` preset with optional per-step overrides."""
        if variant == "noprep":
            base: dict[str, Any] = {
                "variant": "noprep",
                "resize": False,
                "grayscale": False,
                "illumination_correction": False,
                "denoise": False,
                "deskew": False,
                "osd": False,
                "binarise": False,
                "perspective_crop": False,
            }
        elif variant == "basic":
            base = {
                "variant": "basic",
                "resize": True,
                "grayscale": True,
                "illumination_correction": False,
                "denoise": False,
                "deskew": True,
                "osd": False,
                "binarise": True,
                "perspective_crop": False,
            }
        elif variant == "full":
            base = {
                "variant": "full",
                "resize": True,
                "grayscale": True,
                "illumination_correction": True,
                "denoise": True,
                "deskew": True,
                "osd": True,
                "binarise": True,
                "perspective_crop": True,
            }
        else:
            raise ValueError(f"Unsupported preprocessing variant: {variant!r}")

        base.update(overrides)
        return cls(**base)


@dataclass
class PreprocessResult:
    """Output of preprocessing a page image."""

    primary_image: np.ndarray
    otsu_image: np.ndarray | None
    transform: BoxTransform
    applied_steps: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
