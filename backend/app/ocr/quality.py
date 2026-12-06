"""Fast first-page image quality pre-check without OCR (05_OCR.md §2.1)."""

from __future__ import annotations

import math

import cv2
import numpy as np

from app.ocr.input import MIN_SHORT_SIDE_PX, load_first_page_for_precheck
from app.ocr.schema import QualityIssue, QualityIssueCode, QualityReport

# Configurable quality thresholds (05_OCR.md §2.1)
BLUR_LAPLACIAN_THRESHOLD = 80.0
DARK_MEAN_THRESHOLD = 70.0
GLARE_BRIGHT_PIXEL_MIN = 250
GLARE_FRACTION_THRESHOLD = 0.08
SKEW_WARN_DEGREES = 15.0
PRECHECK_MAX_SIDE_PX = 800
CUTOFF_BORDER_FRACTION_THRESHOLD = 0.01

_ISSUE_TIPS: dict[QualityIssueCode, str] = {
    "blurry": "Hold the camera steady and tap the page to focus before taking the photo.",
    "dark": "Move to a brighter area or turn on a room light.",
    "glare": "Tilt the phone or adjust lighting to avoid shiny reflections on the page.",
    "small": "Take a closer, higher-resolution photo (short side at least 600 px).",
    "cut_off": "Pull back slightly so all four edges of the page are visible.",
    "skewed": "Hold the phone flat above the page.",
}


def _downscale_gray(image_rgb: np.ndarray, max_side: int = PRECHECK_MAX_SIDE_PX) -> np.ndarray:
    gray = cv2.cvtColor(image_rgb, cv2.COLOR_RGB2GRAY)
    h, w = gray.shape[:2]
    longest = max(h, w)
    if longest > max_side:
        scale = max_side / float(longest)
        new_w = max(1, round(w * scale))
        new_h = max(1, round(h * scale))
        gray = cv2.resize(gray, (new_w, new_h), interpolation=cv2.INTER_AREA)
    return gray


def _detect_cutoff(gray: np.ndarray) -> tuple[bool, int]:
    """Detect whether foreground text touches image borders without margin on 2+ sides."""
    h, w = gray.shape[:2]
    if h < 16 or w < 16 or float(np.std(gray)) < 5.0:
        return False, 0

    # Combine Otsu (handles solid dark blocks wider than adaptive window) and adaptive
    # threshold (handles thin strokes under uneven lighting), gated against paper background.
    bg_level = float(np.percentile(gray, 90))
    _, otsu_inv = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    adaptive_inv = cv2.adaptiveThreshold(
        gray,
        255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv2.THRESH_BINARY_INV,
        31,
        15,
    )
    fg = ((otsu_inv > 0) | (adaptive_inv > 0)) & (gray < bg_level - 35.0)
    strip = 2
    sides_touching = 0

    top_ratio = float(np.mean(fg[:strip, :]))
    bottom_ratio = float(np.mean(fg[-strip:, :]))
    left_ratio = float(np.mean(fg[:, :strip]))
    right_ratio = float(np.mean(fg[:, -strip:]))

    for ratio in (top_ratio, bottom_ratio, left_ratio, right_ratio):
        if ratio > CUTOFF_BORDER_FRACTION_THRESHOLD:
            sides_touching += 1

    return sides_touching >= 2, sides_touching


def estimate_skew_degrees(gray: np.ndarray) -> float:
    """Estimate document text skew angle in degrees in [-45, 45]."""
    _, thresh = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    coords = np.column_stack(np.where(thresh > 0))
    if len(coords) < 50:
        return 0.0

    # minAreaRect expects (x, y) coordinates; coords is (row=y, col=x)
    pts = coords[:, ::-1].astype(np.float32)
    rect = cv2.minAreaRect(pts)
    box = cv2.boxPoints(rect)

    # Pick the longer edge of the minimum-area bounding box to avoid OpenCV angle conventions
    edge1 = box[1] - box[0]
    edge2 = box[2] - box[1]
    vec = edge1 if float(np.linalg.norm(edge1)) >= float(np.linalg.norm(edge2)) else edge2
    dx, dy = float(vec[0]), float(vec[1])
    if dx < 0:
        dx, dy = -dx, -dy

    angle = math.degrees(math.atan2(dy, dx))
    if angle > 45.0:
        angle -= 90.0
    elif angle < -45.0:
        angle += 90.0
    return float(angle)


def check_image_quality(
    image_rgb: np.ndarray,
    *,
    orig_width: int | None = None,
    orig_height: int | None = None,
) -> QualityReport:
    """Run quality checks on an RGB first-page image."""
    h, w = image_rgb.shape[:2]
    check_w = orig_width if orig_width is not None else w
    check_h = orig_height if orig_height is not None else h

    gray = _downscale_gray(image_rgb)
    laplacian_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    mean_brightness = float(np.mean(gray))
    glare_fraction = float(np.mean(gray >= GLARE_BRIGHT_PIXEL_MIN))
    cut_off, touching_sides = _detect_cutoff(gray)
    skew_deg = estimate_skew_degrees(gray)

    issues: list[QualityIssue] = []
    tips: list[str] = []

    if min(check_w, check_h) < MIN_SHORT_SIDE_PX:
        issues.append(
            QualityIssue(
                code="small",
                message=f"Image resolution is too small ({min(check_w, check_h)} px short side).",
            )
        )
        tips.append(_ISSUE_TIPS["small"])

    if laplacian_var < BLUR_LAPLACIAN_THRESHOLD:
        issues.append(
            QualityIssue(
                code="blurry",
                message="The image looks blurry and text may be hard to read.",
            )
        )
        tips.append(_ISSUE_TIPS["blurry"])

    if mean_brightness < DARK_MEAN_THRESHOLD:
        issues.append(
            QualityIssue(
                code="dark",
                message="The image is too dark.",
            )
        )
        tips.append(_ISSUE_TIPS["dark"])

    if glare_fraction > GLARE_FRACTION_THRESHOLD:
        issues.append(
            QualityIssue(
                code="glare",
                message="Bright glare or reflection covers part of the page.",
            )
        )
        tips.append(_ISSUE_TIPS["glare"])

    if cut_off:
        issues.append(
            QualityIssue(
                code="cut_off",
                message="Text appears cut off near the edges of the image.",
            )
        )
        tips.append(_ISSUE_TIPS["cut_off"])

    if abs(skew_deg) > SKEW_WARN_DEGREES:
        issues.append(
            QualityIssue(
                code="skewed",
                message="Slightly tilted; still readable after auto-straightening.",
            )
        )
        tips.append(_ISSUE_TIPS["skewed"])

    # `skewed` is informational; all other issues set ok=False (never blocking upload).
    ok = not any(issue.code != "skewed" for issue in issues)

    return QualityReport(
        ok=ok,
        issues=issues,
        tips=tips,
        metrics={
            "short_side_px": float(min(check_w, check_h)),
            "laplacian_var": laplacian_var,
            "mean_brightness": mean_brightness,
            "glare_fraction": glare_fraction,
            "touching_sides": float(touching_sides),
            "skew_degrees": skew_deg,
        },
    )


def check_quality(
    data: bytes,
    *,
    filename: str | None = None,
    content_type: str | None = None,
) -> QualityReport:
    """Run first-page quality pre-check on raw uploaded image or PDF bytes."""
    image_rgb, orig_w, orig_h = load_first_page_for_precheck(
        data,
        filename=filename,
        content_type=content_type,
    )
    return check_image_quality(image_rgb, orig_width=orig_w, orig_height=orig_h)
