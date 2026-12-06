"""CLI entrypoint for `python -m app.ocr.eval`."""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence

from app.ocr.eval.metrics import format_diff, format_summary_table
from app.ocr.eval.runner import (
    PipelineNotImplementedError,
    discover_sample_pairs,
    resolve_sample_dir,
    run_evaluation,
)


def build_parser() -> argparse.ArgumentParser:
    """Build the `app.ocr.eval` CLI argument parser."""
    parser = argparse.ArgumentParser(
        prog="python -m app.ocr.eval",
        description="PRANA OCR evaluation harness.",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    run_parser = subparsers.add_parser(
        "run",
        help="Evaluate the OCR pipeline against a sample set.",
    )
    run_parser.add_argument(
        "--set",
        dest="sample_set",
        default="samples",
        help="Sample set name under eval/ (e.g. samples, samples_handwritten) or directory path.",
    )
    run_parser.add_argument(
        "--variant",
        choices=("noprep", "basic", "full"),
        default="full",
        help="Preprocessing variant to evaluate.",
    )
    run_parser.add_argument(
        "--diff",
        action="store_true",
        help="Print expected vs got, confidence, and raw OCR line for failing fields.",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """Execute the OCR evaluation CLI."""
    parser = build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)

    if args.command == "run":
        try:
            sample_dir = resolve_sample_dir(args.sample_set)
            pairs = discover_sample_pairs(sample_dir)
            summary, result_path = run_evaluation(
                set_ref=args.sample_set,
                variant=args.variant,
            )
        except PipelineNotImplementedError as exc:
            print(
                f"{exc}\n"
                f"Validated {len(pairs)} sample pair(s) in '{sample_dir}'. "
                "No predictions or result files were generated.",
                file=sys.stderr,
            )
            return 1
        except (FileNotFoundError, ValueError) as exc:
            print(f"Evaluation error: {exc}", file=sys.stderr)
            return 1

        print(format_summary_table(summary))
        if args.diff:
            print(format_diff(summary.diffs))
        print(f"\nSaved results to: {result_path}")
        return 0

    parser.print_help()
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
