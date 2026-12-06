"""Generate synthetic prescription and lab-report images + `.truth.json` pairs (06_MOCK_DATA_AND_BUILD_PLAN.md §4).

Usage (from backend/):
    .\\.venv\\Scripts\\python.exe -m scripts.make_synthetic_docs --out ../samples_synthetic --prescriptions 30 --labs 30
"""

from __future__ import annotations

import argparse
import json
import random
from datetime import date
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from app.ocr.dictionaries import get_drug_dictionary, get_lab_test_dictionary

DEFAULT_OUT_DIR = Path(__file__).resolve().parents[2] / "samples_synthetic"

_CLINIC_NAMES = (
    "City Care Clinic",
    "Sunrise Medical Centre",
    "Lotus Health Clinic",
    "Green Valley Hospital",
    "Aarogya Nursing Home",
    "Metro Care Medical Centre",
)
_DOCTOR_NAMES = (
    "Dr. S. Rao",
    "Dr. Ananya Sharma",
    "Dr. Vikram Mehta",
    "Dr. Kavita Iyer",
    "Dr. Rajesh Kulkarni",
    "Dr. Priya Nair",
)
_LAB_NAMES = (
    "Metro Diagnostics Laboratory",
    "Precision Pathology Lab",
    "Apollo Health Diagnostics",
    "CareWell Clinical Laboratory",
    "Central Pathology Centre",
)
_REPORT_NAMES = (
    "Comprehensive Metabolic Panel",
    "Diabetes & Lipid Profile",
    "Complete Health Checkup Report",
    "Renal & Thyroid Panel",
    "Routine Biochemistry Report",
)
_PATIENT_NAMES = (
    "Aarav Patel",
    "Sneha Gupta",
    "Rohan Verma",
    "Meera Krishnan",
    "Karan Malhotra",
)

_STRENGTHS_BY_FORM = {
    "tablet": ("10 mg", "20 mg", "40 mg", "50 mg", "100 mg", "250 mg", "500 mg", "650 mg"),
    "capsule": ("20 mg", "40 mg", "100 mg", "250 mg", "500 mg"),
    "syrup": ("5 ml", "10 ml", "15 ml"),
    "injection": ("10 IU", "20 mg", "100 mg"),
    "ointment": ("1%", "2%"),
    "cream": ("1%", "2%"),
    "drops": ("0.5%", "1%"),
    "inhaler": ("100 mcg", "200 mcg"),
    "powder": ("5 g", "10 g"),
}
_PREFIX_BY_FORM = {
    "tablet": "Tab",
    "capsule": "Cap",
    "syrup": "Syp",
    "injection": "Inj",
    "ointment": "Oint",
    "cream": "Cream",
    "drops": "Drops",
    "inhaler": "Tab",
    "powder": "Tab",
}
_FREQUENCIES = ("1-0-0", "0-0-1", "1-0-1", "1-1-1", "OD", "BD", "TDS", "HS")
_DURATIONS = ("5 days", "7 days", "10 days", "15 days", "30 days", "2 weeks")
_TIMINGS = ("After food", "Before food", "With food", "Bedtime")

_FONT_CANDIDATES = (
    "arial.ttf",
    "calibri.ttf",
    "times.ttf",
    "georgia.ttf",
    "verdana.ttf",
    "DejaVuSans.ttf",
    "LiberationSans-Regular.ttf",
    "NotoSans-Regular.ttf",
)


def _load_available_fonts() -> list[str]:
    found: list[str] = []
    for name in _FONT_CANDIDATES:
        try:
            ImageFont.truetype(name, 22)
            found.append(name)
        except OSError:
            win_path = Path("C:/Windows/Fonts") / name
            if win_path.is_file():
                found.append(str(win_path))
    return found


def _get_font(font_path: str | None, size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    if font_path:
        try:
            return ImageFont.truetype(font_path, size)
        except OSError:
            pass
    return ImageFont.load_default()


def _random_unambiguous_date(rng: random.Random) -> date:
    # Ensure day >= 13 so dd/mm/yyyy is unambiguous across parsers
    year = rng.randint(2022, 2026)
    month = rng.randint(1, 10)
    day = rng.randint(13, 28)
    return date(year, month, day)


def _degrade_image(img_rgb: np.ndarray, level: str, rng: random.Random) -> tuple[np.ndarray, str]:
    if level == "clean":
        return img_rgb, ".png"

    h, w = img_rgb.shape[:2]
    working = img_rgb.copy()

    if level == "mild":
        angle = rng.uniform(-3.0, 3.0)
        mat = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), angle, 1.0)
        working = cv2.warpAffine(working, mat, (w, h), borderValue=(245, 245, 245))
        # Subtle global brightness shift
        shift = rng.uniform(-12.0, 8.0)
        working = np.clip(working.astype(np.float32) + shift, 0, 255).astype(np.uint8)
        return working, ".jpg"

    # Hard degradation: rotation up to ±8 deg, mild perspective warp, shadow gradient, blur, crease, noise
    angle = rng.choice([-1, 1]) * rng.uniform(3.5, 7.5)
    mat = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), angle, 0.96)
    working = cv2.warpAffine(working, mat, (w, h), borderValue=(238, 238, 238))

    # Mild perspective warp
    dx = w * rng.uniform(0.01, 0.025)
    dy = h * rng.uniform(0.01, 0.025)
    src = np.float32([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]])
    dst = np.float32([[dx, dy], [w - 1 - dx, 0], [w - 1, h - 1 - dy], [0, h - 1]])
    pmat = cv2.getPerspectiveTransform(src, dst)
    working = cv2.warpPerspective(working, pmat, (w, h), borderValue=(235, 235, 235))

    # Uneven lighting / shadow gradient
    grad = np.linspace(0.78, 1.0, w, dtype=np.float32)[None, :, None]
    working = np.clip(working.astype(np.float32) * grad, 0, 255).astype(np.uint8)

    # Slight gaussian blur + light noise
    working = cv2.GaussianBlur(working, (3, 3), sigmaX=0.7)
    np_rng = np.random.default_rng(rng.randint(0, 1_000_000))
    noise = np_rng.normal(0.0, 5.0, working.shape).astype(np.float32)
    working = np.clip(working.astype(np.float32) + noise, 0, 255).astype(np.uint8)

    # Slight horizontal crease line
    crease_y = rng.randint(int(h * 0.3), int(h * 0.7))
    cv2.line(working, (40, crease_y), (w - 40, crease_y + rng.randint(-8, 8)), (210, 210, 210), 2)
    return working, ".jpg"


def _save_image(img_rgb: np.ndarray, out_path: Path, ext: str, level: str, rng: random.Random) -> None:
    pil = Image.fromarray(img_rgb)
    if ext == ".png":
        pil.save(out_path, format="PNG")
    else:
        q = rng.randint(68, 82) if level == "mild" else rng.randint(42, 62)
        pil.save(out_path, format="JPEG", quality=q)


def _generate_prescription_sample(
    rng: random.Random,
    template_idx: int,
    font_path: str | None,
) -> tuple[np.ndarray, dict[str, Any]]:
    drug_dict = get_drug_dictionary()
    usable_drugs = [e for e in drug_dict.entries if e.default_form in _PREFIX_BY_FORM]
    chosen = rng.sample(usable_drugs, k=rng.randint(2, 5))

    clinic = rng.choice(_CLINIC_NAMES)
    doctor = rng.choice(_DOCTOR_NAMES)
    patient = rng.choice(_PATIENT_NAMES)
    rec_date = _random_unambiguous_date(rng)
    date_str = rec_date.strftime("%d/%m/%Y")

    w, h = 1240, 1754
    img = Image.new("RGB", (w, h), color=(252, 252, 250))
    draw = ImageDraw.Draw(img)
    f_title = _get_font(font_path, 36)
    f_sub = _get_font(font_path, 24)
    f_body = _get_font(font_path, 24)
    f_small = _get_font(font_path, 20)

    if template_idx == 0:
        draw.text((80, 60), clinic, fill=(15, 23, 42), font=f_title)
        draw.text((80, 115), f"{doctor} MBBS, MD", fill=(30, 41, 59), font=f_sub)
        draw.text((820, 115), f"Date: {date_str}", fill=(30, 41, 59), font=f_sub)
        draw.line([(70, 165), (w - 70, 165)], fill=(100, 116, 139), width=2)
        draw.text((80, 190), f"Patient: {patient}   Age: {rng.randint(24, 68)} yrs", fill=(51, 65, 85), font=f_small)
        y = 260
    elif template_idx == 1:
        draw.rectangle([(0, 0), (w, 150)], fill=(14, 116, 144))
        draw.text((80, 40), clinic, fill=(255, 255, 255), font=f_title)
        draw.text((80, 95), f"{doctor}  |  Reg. No. 48291", fill=(236, 254, 255), font=f_small)
        draw.text((80, 180), f"Date: {date_str}", fill=(15, 23, 42), font=f_sub)
        draw.text((520, 180), f"Patient: {patient}", fill=(15, 23, 42), font=f_small)
        y = 250
    else:
        draw.text((380, 60), clinic, fill=(15, 23, 42), font=f_title)
        draw.text((430, 115), f"{doctor} MBBS", fill=(30, 41, 59), font=f_sub)
        draw.line([(80, 160), (w - 80, 160)], fill=(15, 23, 42), width=2)
        draw.text((80, 185), f"Name: {patient}", fill=(51, 65, 85), font=f_small)
        draw.text((820, 185), f"Date: {date_str}", fill=(15, 23, 42), font=f_sub)
        y = 250

    draw.text((80, y), "Rx", fill=(15, 23, 42), font=f_title)
    y += 65

    truth_items: list[dict[str, Any]] = []
    for idx, drug in enumerate(chosen, start=1):
        form = drug.default_form if drug.default_form in _PREFIX_BY_FORM else "tablet"
        prefix = _PREFIX_BY_FORM[form]
        strength = rng.choice(_STRENGTHS_BY_FORM.get(form, ("500 mg",)))
        freq = rng.choice(_FREQUENCIES)
        duration = rng.choice(_DURATIONS)
        timing = rng.choice(_TIMINGS)

        if template_idx == 1:
            line1 = f"{idx}. {prefix} {drug.name} {strength}   {freq}"
            line2 = f"    {timing} for {duration}"
            draw.text((90, y), line1, fill=(15, 23, 42), font=f_body)
            draw.text((130, y + 36), line2, fill=(30, 41, 59), font=f_small)
            y += 100
        else:
            line = f"{idx}. {prefix} {drug.name} {strength} {freq} {timing.lower()} x {duration}"
            draw.text((90, y), line, fill=(15, 23, 42), font=f_body)
            y += 72

        truth_items.append(
            {
                "kind": "prescription_item",
                "fields": {
                    "drug_name": drug.name,
                    "strength": strength,
                    "form": form,
                    "frequency": freq,
                    "duration": duration,
                    "timing": timing,
                },
            }
        )

    draw.line([(80, y + 40), (w - 80, y + 40)], fill=(203, 213, 225), width=1)
    draw.text((80, y + 65), "Advice: Take medicines regularly and drink plenty of water.", fill=(71, 85, 105), font=f_small)

    truth = {
        "doc_type": "prescription",
        "header": {
            "record_date": rec_date.isoformat(),
            "doctor_name": doctor,
            "clinic_name": clinic,
        },
        "items": truth_items,
        "lab_items": [],
    }
    return np.array(img, dtype=np.uint8, copy=True), truth


def _generate_lab_sample(
    rng: random.Random,
    template_idx: int,
    font_path: str | None,
) -> tuple[np.ndarray, dict[str, Any]]:
    lab_dict = get_lab_test_dictionary()
    chosen = rng.sample(lab_dict.entries, k=rng.randint(4, 10))

    lab_name = rng.choice(_LAB_NAMES)
    report_name = rng.choice(_REPORT_NAMES)
    patient = rng.choice(_PATIENT_NAMES)
    sample_dt = _random_unambiguous_date(rng)
    date_str = sample_dt.strftime("%d/%m/%Y")

    w, h = 1240, 1754
    img = Image.new("RGB", (w, h), color=(253, 253, 253))
    draw = ImageDraw.Draw(img)
    f_title = _get_font(font_path, 34)
    f_sub = _get_font(font_path, 22)
    f_body = _get_font(font_path, 22)
    f_small = _get_font(font_path, 19)

    if template_idx == 1:
        draw.rectangle([(0, 0), (w, 145)], fill=(30, 58, 95))
        draw.text((70, 35), lab_name, fill=(255, 255, 255), font=f_title)
        draw.text((70, 88), report_name, fill=(226, 232, 240), font=f_sub)
        y = 175
    else:
        draw.text((70, 55), lab_name, fill=(15, 23, 42), font=f_title)
        draw.text((70, 105), report_name, fill=(30, 41, 59), font=f_sub)
        draw.line([(70, 148), (w - 70, 148)], fill=(100, 116, 139), width=2)
        y = 170

    draw.text((70, y), f"Patient: {patient}", fill=(51, 65, 85), font=f_small)
    draw.text((760, y), f"Collected: {date_str}", fill=(15, 23, 42), font=f_small)
    y += 55

    # Table header with clear column alignment
    draw.rectangle([(65, y - 8), (w - 65, y + 34)], fill=(241, 245, 249))
    draw.text((80, y), "Test", fill=(15, 23, 42), font=f_sub)
    draw.text((480, y), "Result", fill=(15, 23, 42), font=f_sub)
    draw.text((700, y), "Units", fill=(15, 23, 42), font=f_sub)
    draw.text((900, y), "Reference Range", fill=(15, 23, 42), font=f_sub)
    y += 55

    truth_labs: list[dict[str, Any]] = []
    for row_idx, entry in enumerate(chosen):
        low = entry.default_ref_low if entry.default_ref_low is not None else 1.0
        high = entry.default_ref_high if entry.default_ref_high is not None else 100.0
        span = max(1.0, high - low)
        # Generate mix of normal and out-of-range values inside plausible bounds
        mode = rng.choice(["normal", "normal", "high", "low"])
        if mode == "high":
            val_num = round(high + span * rng.uniform(0.08, 0.35), 1)
            flag_str = "high"
            flag_badge = "H"
        elif mode == "low" and low > span * 0.25:
            val_num = round(max(entry.plausible_min or 0.5, low - span * rng.uniform(0.08, 0.25)), 1)
            flag_str = "low"
            flag_badge = "L"
        else:
            val_num = round(rng.uniform(low + span * 0.1, high - span * 0.1), 1)
            flag_str = "normal"
            flag_badge = ""

        if high >= 1000:
            val_text = str(round(val_num))
            ref_text = f"{int(low)}-{int(high)}"
        else:
            val_text = f"{val_num:.1f}"
            ref_text = f"{low:g}-{high:g}"

        if template_idx == 1 and row_idx % 2 == 1:
            draw.rectangle([(65, y - 6), (w - 65, y + 32)], fill=(248, 250, 252))

        draw.text((80, y), entry.display_name, fill=(15, 23, 42), font=f_body)
        val_display = f"{val_text} {flag_badge}".strip()
        draw.text((480, y), val_display, fill=(15, 23, 42), font=f_body)
        draw.text((700, y), entry.default_unit, fill=(15, 23, 42), font=f_body)
        draw.text((900, y), ref_text, fill=(15, 23, 42), font=f_body)
        y += 52

        truth_labs.append(
            {
                "test_name": entry.display_name,
                "value": val_text,
                "unit": entry.default_unit,
                "ref_range": ref_text,
                "flag": flag_str,
            }
        )

    draw.text((70, y + 30), "End of report", fill=(100, 116, 139), font=f_small)

    truth = {
        "doc_type": "lab_report",
        "header": {
            "report_name": report_name,
            "lab_name": lab_name,
            "sample_date": sample_dt.isoformat(),
        },
        "items": [],
        "lab_items": truth_labs,
    }
    return np.array(img, dtype=np.uint8, copy=True), truth


def generate_synthetic_dataset(
    *,
    out_dir: Path,
    prescriptions: int = 30,
    labs: int = 30,
    levels: tuple[str, ...] = ("clean", "mild", "hard"),
    seed: int = 42,
) -> int:
    """Generate synthetic documents and `.truth.json` files across degradation levels."""
    rng = random.Random(seed)
    fonts = _load_available_fonts()
    out_dir.mkdir(parents=True, exist_ok=True)
    written = 0

    for idx in range(prescriptions):
        font_path = fonts[idx % len(fonts)] if fonts else None
        base_img, truth = _generate_prescription_sample(rng, idx % 3, font_path)
        for level in levels:
            degraded, ext = _degrade_image(base_img, level, rng)
            stem = f"rx_{idx + 1:02d}_{level}"
            _save_image(degraded, out_dir / f"{stem}{ext}", ext, level, rng)
            (out_dir / f"{stem}.truth.json").write_text(json.dumps(truth, indent=2), encoding="utf-8")
            written += 1

    for idx in range(labs):
        font_path = fonts[idx % len(fonts)] if fonts else None
        base_img, truth = _generate_lab_sample(rng, idx % 3, font_path)
        for level in levels:
            degraded, ext = _degrade_image(base_img, level, rng)
            stem = f"lab_{idx + 1:02d}_{level}"
            _save_image(degraded, out_dir / f"{stem}{ext}", ext, level, rng)
            (out_dir / f"{stem}.truth.json").write_text(json.dumps(truth, indent=2), encoding="utf-8")
            written += 1

    return written


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate synthetic PRANA OCR evaluation documents.")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--prescriptions", type=int, default=30)
    parser.add_argument("--labs", type=int, default=30)
    parser.add_argument("--levels", default="clean,mild,hard")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    levels = tuple(part.strip() for part in args.levels.split(",") if part.strip())
    count = generate_synthetic_dataset(
        out_dir=args.out,
        prescriptions=args.prescriptions,
        labs=args.labs,
        levels=levels,
        seed=args.seed,
    )
    print(f"Generated {count} synthetic document pair(s) in {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
