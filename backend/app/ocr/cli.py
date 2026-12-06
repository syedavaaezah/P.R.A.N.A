"""Standalone CLI for inspecting OCR pipeline output on a single document (05_OCR.md §1)."""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence
from pathlib import Path

from app.ocr.pipeline import run_ocr_pipeline


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m app.ocr.cli",
        description="Run PRANA OCR pipeline on a local file and print structured JSON.",
    )
    parser.add_argument("file", type=Path, help="Path to PNG/JPG/PDF document.")
    parser.add_argument(
        "--doc-type",
        choices=("auto", "prescription", "lab_report"),
        default="auto",
    )
    parser.add_argument(
        "--variant",
        choices=("noprep", "basic", "full"),
        default="full",
    )
    parser.add_argument("--handwritten", action="store_true")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)
    if not args.file.is_file():
        print(f"File not found: {args.file}", file=sys.stderr)
        return 1

    result = run_ocr_pipeline(
        args.file.read_bytes(),
        filename=args.file.name,
        requested_doc_type=args.doc_type,
        handwritten=args.handwritten,
        variant=args.variant,
    )
    print(json.dumps(result.to_api_detail_dict("cli-preview"), indent=2))
    return 0 if result.status != "failed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
