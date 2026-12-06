"""Switchable image preprocessing pipeline with inverse box coordinate tracking (05_OCR.md §2.2)."""

from __future__ import annotations

import cv2
import numpy as np
import pytesseract

from app.config import get_settings
from app.ocr.quality import estimate_skew_degrees
from app.ocr.schema import (
    BoxTransform,
    PreprocessConfig,
    PreprocessResult,
    PreprocessVariant,
)


def _matrix_to_tuple(
    matrix: np.ndarray,
) -> tuple[
    tuple[float, float, float],
    tuple[float, float, float],
    tuple[float, float, float],
]:
    return (
        (float(matrix[0, 0]), float(matrix[0, 1]), float(matrix[0, 2])),
        (float(matrix[1, 0]), float(matrix[1, 1]), float(matrix[1, 2])),
        (float(matrix[2, 0]), float(matrix[2, 1]), float(matrix[2, 2])),
    )


def _order_quad_points(pts: np.ndarray) -> np.ndarray:
    """Order 4 points as [top-left, top-right, bottom-right, bottom-left]."""
    rect = np.zeros((4, 2), dtype=np.float32)
    sums = pts.sum(axis=1)
    diffs = np.diff(pts, axis=1).reshape(-1)
    rect[0] = pts[np.argmin(sums)]
    rect[2] = pts[np.argmax(sums)]
    rect[1] = pts[np.argmin(diffs)]
    rect[3] = pts[np.argmax(diffs)]
    return rect


def _find_page_quadrilateral(
    gray: np.ndarray,
    *,
    min_area_ratio: float,
) -> np.ndarray | None:
    """Return ordered 4-corner quadrilateral if a page contour covers > min_area_ratio."""
    h, w = gray.shape[:2]
    image_area = float(h * w)
    if image_area <= 0:
        return None

    blurred = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = cv2.Canny(blurred, 50, 150)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    closed = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, kernel)

    contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None

    contours = sorted(contours, key=cv2.contourArea, reverse=True)[:5]
    for cnt in contours:
        area = float(cv2.contourArea(cnt))
        if area <= min_area_ratio * image_area:
            continue
        peri = cv2.arcLength(cnt, True)
        approx = cv2.approxPolyDP(cnt, 0.02 * peri, True)
        if len(approx) == 4:
            return _order_quad_points(approx.reshape(4, 2).astype(np.float32))
    return None


def _detect_osd_rotation(
    image: np.ndarray,
    *,
    tesseract_cmd: str,
    min_confidence: float,
) -> tuple[int, str | None]:
    """Run Tesseract OSD (`--psm 0`) to detect 90/180/270 rotation at high confidence."""
    prev_cmd = pytesseract.pytesseract.tesseract_cmd
    try:
        pytesseract.pytesseract.tesseract_cmd = tesseract_cmd
        osd = pytesseract.image_to_osd(
            image,
            config="--psm 0",
            output_type=pytesseract.Output.DICT,
        )
    except (
        pytesseract.TesseractError,
        pytesseract.TesseractNotFoundError,
        OSError,
        RuntimeError,
        ValueError,
    ) as exc:
        return 0, f"OSD skipped: {exc}"
    finally:
        pytesseract.pytesseract.tesseract_cmd = prev_cmd

    rotate = int(osd.get("rotate", 0) or 0)
    conf = float(osd.get("orientation_conf", 0.0) or 0.0)
    if conf < min_confidence or rotate not in (90, 180, 270):
        return 0, None
    return rotate, None


def _apply_osd_rotation(image: np.ndarray, rotate_deg: int) -> tuple[np.ndarray, np.ndarray]:
    """Rotate image by 90/180/270 clockwise and return (rotated_image, 3x3_matrix)."""
    h, w = image.shape[:2]
    if rotate_deg == 90:
        rotated = cv2.rotate(image, cv2.ROTATE_90_CLOCKWISE)
        mat = np.array(
            [[0.0, -1.0, float(h - 1)], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]],
            dtype=np.float64,
        )
        return rotated, mat
    if rotate_deg == 180:
        rotated = cv2.rotate(image, cv2.ROTATE_180)
        mat = np.array(
            [[-1.0, 0.0, float(w - 1)], [0.0, -1.0, float(h - 1)], [0.0, 0.0, 1.0]],
            dtype=np.float64,
        )
        return rotated, mat
    if rotate_deg == 270:
        rotated = cv2.rotate(image, cv2.ROTATE_90_COUNTERCLOCKWISE)
        mat = np.array(
            [[0.0, 1.0, 0.0], [-1.0, 0.0, float(w - 1)], [0.0, 0.0, 1.0]],
            dtype=np.float64,
        )
        return rotated, mat
    return image, np.eye(3, dtype=np.float64)


def preprocess_image(
    image_rgb: np.ndarray,
    config: PreprocessConfig | None = None,
    *,
    variant: PreprocessVariant = "full",
) -> PreprocessResult:
    """Preprocess an RGB page image according to `config` (or `variant` preset).

    When `variant == "noprep"` (all steps disabled), preserves the original image
    unchanged with an identity `BoxTransform`.
    """
    cfg = config if config is not None else PreprocessConfig.from_variant(variant)
    orig_h, orig_w = image_rgb.shape[:2]

    if not any(
        (
            cfg.resize,
            cfg.grayscale,
            cfg.illumination_correction,
            cfg.denoise,
            cfg.osd,
            cfg.deskew,
            cfg.binarise,
            cfg.perspective_crop,
        )
    ):
        return PreprocessResult(
            primary_image=image_rgb.copy(),
            otsu_image=None,
            transform=BoxTransform.identity(orig_w, orig_h),
            applied_steps=[],
            warnings=[],
        )

    working = image_rgb.copy()
    total_matrix = np.eye(3, dtype=np.float64)
    applied_steps: list[str] = []
    warnings: list[str] = []

    # 1. Resize: target ~2000 px width, never above 3000 px
    if cfg.resize:
        cur_h, cur_w = working.shape[:2]
        desired_w = min(cfg.target_width, cfg.max_width)
        if cur_w != desired_w and cur_w > 0:
            scale = desired_w / float(cur_w)
            new_w = min(cfg.max_width, max(1, round(cur_w * scale)))
            new_h = max(1, round(cur_h * (new_w / float(cur_w))))
            sx = new_w / float(cur_w)
            sy = new_h / float(cur_h)
            interp = cv2.INTER_CUBIC if sx > 1.0 else cv2.INTER_AREA
            working = cv2.resize(working, (new_w, new_h), interpolation=interp)
            scale_mat = np.array(
                [[sx, 0.0, 0.0], [0.0, sy, 0.0], [0.0, 0.0, 1.0]],
                dtype=np.float64,
            )
            total_matrix = scale_mat @ total_matrix
            applied_steps.append("resize")

    # 2. Grayscale
    if cfg.grayscale and working.ndim == 3:
        working = cv2.cvtColor(working, cv2.COLOR_RGB2GRAY)
        applied_steps.append("grayscale")

    # 3. Illumination correction
    if cfg.illumination_correction:
        gray = working if working.ndim == 2 else cv2.cvtColor(working, cv2.COLOR_RGB2GRAY)
        cur_h, cur_w = gray.shape[:2]
        ksize = max(51, (min(cur_h, cur_w) // 15) | 1)
        sigma = ksize / 3.0
        bg = cv2.GaussianBlur(gray, (ksize, ksize), sigmaX=sigma)
        working = cv2.divide(gray, np.maximum(bg, 1), scale=255)
        applied_steps.append("illumination_correction")

    # 4. Light denoise
    if cfg.denoise:
        if working.ndim == 2:
            working = cv2.fastNlMeansDenoising(working, h=cfg.denoise_h)
        else:
            working = cv2.fastNlMeansDenoisingColored(working, h=cfg.denoise_h)
        applied_steps.append("denoise")

    # 5a. Optional 90/180/270 orientation correction via Tesseract OSD
    if cfg.osd:
        tesseract_cmd = cfg.tesseract_cmd or get_settings().TESSERACT_CMD
        rotate_deg, osd_warning = _detect_osd_rotation(
            working,
            tesseract_cmd=tesseract_cmd,
            min_confidence=cfg.osd_min_confidence,
        )
        if osd_warning:
            warnings.append(osd_warning)
        elif rotate_deg in (90, 180, 270):
            working, rot_mat = _apply_osd_rotation(working, rotate_deg)
            total_matrix = rot_mat @ total_matrix
            applied_steps.append(f"osd_{rotate_deg}")
            warnings.append(f"Page rotated {rotate_deg} degrees; auto-corrected.")

    # 5b. Small-angle deskew (±15°)
    if cfg.deskew:
        gray_for_skew = (
            working if working.ndim == 2 else cv2.cvtColor(working, cv2.COLOR_RGB2GRAY)
        )
        angle = estimate_skew_degrees(gray_for_skew)
        if 0.2 < abs(angle) <= cfg.max_deskew_degrees:
            cur_h, cur_w = working.shape[:2]
            center = (cur_w / 2.0, cur_h / 2.0)
            rot_2x3 = cv2.getRotationMatrix2D(center, angle, 1.0)
            border_val: int | tuple[int, int, int] = 255 if working.ndim == 2 else (255, 255, 255)
            working = cv2.warpAffine(
                working,
                rot_2x3,
                (cur_w, cur_h),
                flags=cv2.INTER_LINEAR,
                borderMode=cv2.BORDER_CONSTANT,
                borderValue=border_val,
            )
            skew_mat = np.vstack([rot_2x3, np.array([0.0, 0.0, 1.0], dtype=np.float64)])
            total_matrix = skew_mat @ total_matrix
            applied_steps.append("deskew")

    # Keep grayscale copy before binarisation for optional perspective quad detection
    gray_before_bin = working if working.ndim == 2 else cv2.cvtColor(working, cv2.COLOR_RGB2GRAY)

    # 6. Binarisation (adaptive Gaussian + Otsu variant)
    otsu_image: np.ndarray | None = None
    if cfg.binarise:
        block_size = cfg.adaptive_block_size if cfg.adaptive_block_size % 2 == 1 else cfg.adaptive_block_size + 1
        adaptive = cv2.adaptiveThreshold(
            gray_before_bin,
            255,
            cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
            cv2.THRESH_BINARY,
            block_size,
            cfg.adaptive_c,
        )
        _, otsu_image = cv2.threshold(
            gray_before_bin,
            0,
            255,
            cv2.THRESH_BINARY + cv2.THRESH_OTSU,
        )
        working = adaptive
        applied_steps.append("binarise")

    # 7. Optional page-border / perspective crop (area > 40% of image)
    if cfg.perspective_crop:
        quad = _find_page_quadrilateral(
            gray_before_bin,
            min_area_ratio=cfg.min_perspective_area_ratio,
        )
        if quad is not None:
            tl, tr, br, bl = quad
            width_top = float(np.linalg.norm(tr - tl))
            width_bottom = float(np.linalg.norm(br - bl))
            height_right = float(np.linalg.norm(tr - br))
            height_left = float(np.linalg.norm(tl - bl))
            dst_w = max(1, round(max(width_top, width_bottom)))
            dst_h = max(1, round(max(height_left, height_right)))
            dst_pts = np.array(
                [
                    [0.0, 0.0],
                    [float(dst_w - 1), 0.0],
                    [float(dst_w - 1), float(dst_h - 1)],
                    [0.0, float(dst_h - 1)],
                ],
                dtype=np.float32,
            )
            persp_mat = cv2.getPerspectiveTransform(quad, dst_pts).astype(np.float64)
            if abs(float(np.linalg.det(persp_mat))) > 1e-6:
                working = cv2.warpPerspective(working, persp_mat, (dst_w, dst_h))
                if otsu_image is not None:
                    otsu_image = cv2.warpPerspective(otsu_image, persp_mat, (dst_w, dst_h))
                total_matrix = persp_mat @ total_matrix
                applied_steps.append("perspective_crop")

    proc_h, proc_w = working.shape[:2]
    inv_matrix = np.linalg.inv(total_matrix)
    transform = BoxTransform(
        orig_width=orig_w,
        orig_height=orig_h,
        proc_width=proc_w,
        proc_height=proc_h,
        inv_matrix=_matrix_to_tuple(inv_matrix),
    )

    return PreprocessResult(
        primary_image=working,
        otsu_image=otsu_image,
        transform=transform,
        applied_steps=applied_steps,
        warnings=warnings,
    )
