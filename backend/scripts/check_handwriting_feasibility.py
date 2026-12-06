"""10-sample Google Cloud Vision handwriting feasibility check (05_OCR.md §10.7).

Usage:
    python -m scripts.check_handwriting_feasibility --dir ../samples_handwritten_deid
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from app.ocr.dictionaries import get_drug_dictionary
from app.ocr.engine import PageOcrResult, group_words_into_lines
from app.ocr.handwriting import (
    _create_vision_client,
    call_cloud_vision_on_page,
    prepare_handwriting_page_jpeg,
)
from app.ocr.input import load_document_pages
from app.ocr.parse_prescription import parse_prescription


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Run 10-sample Cloud Vision handwriting feasibility check (05_OCR.md §10.7).",
    )
    parser.add_argument("--dir", type=Path, required=True, help="Directory with de-identified images.")
    parser.add_argument("--limit", type=int, default=10)
    args = parser.parse_args()

    if not args.dir.is_dir():
        print(f"Directory not found: {args.dir}", file=sys.stderr)
        return 1

    if not os.environ.get("GOOGLE_APPLICATION_CREDENTIALS"):
        print("GOOGLE_APPLICATION_CREDENTIALS is not set.", file=sys.stderr)
        return 1

    client, vmod = _create_vision_client()
    drug_dict = get_drug_dictionary()

    files = [
        p for p in sorted(args.dir.iterdir())
        if p.is_file() and p.suffix.lower() in {".jpg", ".jpeg", ".png", ".pdf"}
    ][: args.limit]

    if not files:
        print(f"No image/PDF files found in {args.dir}", file=sys.stderr)
        return 1

    for path in files:
        doc_input = load_document_pages(path.read_bytes(), filename=path.name)
        page = doc_input.pages[0]
        assert page.image_rgb is not None
        jpeg_bytes, transform = prepare_handwriting_page_jpeg(page.image_rgb)
        words = call_cloud_vision_on_page(jpeg_bytes, client=client, vision_mod=vmod)
        lines = group_words_into_lines(words)
        mean_conf = (sum(w.conf for w in words) / len(words)) if words else 0.0
        pr = PageOcrResult(
            page_number=1,
            words=words,
            lines=lines,
            mean_conf=mean_conf,
            score=mean_conf * len(words),
            transform=transform,
        )
        rx = parse_prescription([pr], handwriting=True, drug_dict=drug_dict)
        print(f"=== {path.name} (words={len(words)}, mean_conf={mean_conf:.1f}%) ===")
        for ln in lines:
            print(f"  [{ln.mean_conf:.0f}%] {ln.text}")
        for idx, item in enumerate(rx.items):
            dn = item.fields["drug_name"]
            print(
                f"  -> item[{idx}]: drug={dn.value!r} top3={dn.top3_suggestions} "
                f"strength={item.fields['strength'].value!r} freq={item.fields['frequency'].value!r}"
            )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
