"""Drug and lab-test dictionary loading and fuzzy matching (05_OCR.md §2.5, §2.6, §9)."""

from __future__ import annotations

import csv
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from rapidfuzz import fuzz, process

BACKEND_DIR = Path(__file__).resolve().parents[2]
DEFAULT_DRUGS_CSV = BACKEND_DIR / "data" / "drugs.csv"
DEFAULT_LAB_TESTS_CSV = BACKEND_DIR / "data" / "lab_tests.csv"

DRUG_ACCEPT_THRESHOLD = 92.0
DRUG_SUGGEST_THRESHOLD = 75.0
LAB_TEST_MATCH_THRESHOLD = 88.0

_FORM_STRIP_RE = re.compile(
    r"\b(tab|tablet|tablets|cap|capsule|capsules|syp|syrup|inj|injection|"
    r"oint|ointment|drop|drops|gel|cream|inhaler|powder|susp|suspension)\b\.?",
    re.IGNORECASE,
)
_DOSE_STRIP_RE = re.compile(
    r"\b\d+(?:\.\d+)?\s*(?:mg|mcg|µg|ug|g|ml|iu|%)(?:\s*/\s*\d+\s*ml)?\b",
    re.IGNORECASE,
)
_MULTISPACE_RE = re.compile(r"\s+")


@dataclass(frozen=True)
class DrugEntry:
    """Single canonical drug row from `data/drugs.csv`."""

    name: str
    generic_name: str
    aliases: tuple[str, ...]
    default_form: str


@dataclass(frozen=True)
class DrugMatchResult:
    """Result of fuzzy-matching a parsed drug string against `drugs.csv`."""

    matched_name: str | None
    score: float
    top3_suggestions: list[str]
    accepted: bool
    flagged: bool
    suggestion: str | None


@dataclass(frozen=True)
class LabTestEntry:
    """Single canonical lab test row from `data/lab_tests.csv`."""

    test_key: str
    display_name: str
    aliases: tuple[str, ...]
    default_unit: str
    default_ref_low: float | None
    default_ref_high: float | None
    plausible_min: float | None
    plausible_max: float | None
    sex_specific: bool


@dataclass(frozen=True)
class LabTestMatchResult:
    """Result of matching a parsed lab test name against `lab_tests.csv`."""

    entry: LabTestEntry | None
    test_key: str | None
    display_name: str | None
    score: float


def _parse_optional_float(raw: str | None) -> float | None:
    text = (raw or "").strip()
    if not text:
        return None
    return float(text)


def _clean_drug_query(text: str) -> str:
    cleaned = _FORM_STRIP_RE.sub(" ", text)
    cleaned = _DOSE_STRIP_RE.sub(" ", cleaned)
    cleaned = re.sub(r"^[\d\.\)\(\-\s]+", "", cleaned)
    cleaned = re.sub(r"[^\w\s\-/]", " ", cleaned)
    return _MULTISPACE_RE.sub(" ", cleaned).strip()


class DrugDictionary:
    """In-memory index over `drugs.csv` for fuzzy matching and autocomplete."""

    def __init__(self, entries: list[DrugEntry]) -> None:
        self.entries = entries
        self._term_to_canonical: dict[str, str] = {}
        self._terms_lower: list[str] = []
        self._canonical_names: list[str] = []

        seen_canonical: set[str] = set()
        for entry in entries:
            if entry.name not in seen_canonical:
                seen_canonical.add(entry.name)
                self._canonical_names.append(entry.name)

            terms = [entry.name, entry.generic_name, *entry.aliases]
            for term in terms:
                norm = _MULTISPACE_RE.sub(" ", term.strip().lower())
                if norm and norm not in self._term_to_canonical:
                    self._term_to_canonical[norm] = entry.name
                    self._terms_lower.append(norm)

    def match(self, raw_name: str, *, handwritten: bool = False) -> DrugMatchResult:
        """Match an extracted drug name using RapidFuzz WRatio (05_OCR.md §2.5, §10.3)."""
        cleaned = _clean_drug_query(raw_name)
        if not cleaned or not self._terms_lower:
            return DrugMatchResult(
                matched_name=None,
                score=0.0,
                top3_suggestions=[],
                accepted=False,
                flagged=True,
                suggestion=None,
            )

        query = cleaned.lower()
        # Exact hit short-circuits cleanly
        if query in self._term_to_canonical:
            canonical = self._term_to_canonical[query]
            top3 = self._top_unique_canonicals(query, limit=3)
            if canonical not in top3:
                top3 = [canonical, *top3][:3]
            if handwritten:
                # 05_OCR.md §10.3: Drug names are NEVER auto-accepted for handwriting
                return DrugMatchResult(
                    matched_name=canonical,
                    score=100.0,
                    top3_suggestions=top3,
                    accepted=False,
                    flagged=True,
                    suggestion=canonical,
                )
            return DrugMatchResult(
                matched_name=canonical,
                score=100.0,
                top3_suggestions=top3,
                accepted=True,
                flagged=False,
                suggestion=None,
            )

        best = process.extractOne(query, self._terms_lower, scorer=fuzz.WRatio)
        if best is None:
            return DrugMatchResult(
                matched_name=None,
                score=0.0,
                top3_suggestions=[],
                accepted=False,
                flagged=True,
                suggestion=None,
            )

        matched_term, score, _ = best
        canonical = self._term_to_canonical[matched_term]
        top3 = self._top_unique_canonicals(query, limit=3)
        score_f = float(score)

        if handwritten:
            # Handwriting: never auto-accept; show suggestion whenever >= 75
            suggestion = canonical if score_f >= DRUG_SUGGEST_THRESHOLD else None
            return DrugMatchResult(
                matched_name=canonical if score_f >= DRUG_SUGGEST_THRESHOLD else None,
                score=score_f,
                top3_suggestions=top3,
                accepted=False,
                flagged=True,
                suggestion=suggestion,
            )

        if score_f >= DRUG_ACCEPT_THRESHOLD:
            return DrugMatchResult(
                matched_name=canonical,
                score=score_f,
                top3_suggestions=top3,
                accepted=True,
                flagged=False,
                suggestion=None,
            )
        if score_f >= DRUG_SUGGEST_THRESHOLD:
            return DrugMatchResult(
                matched_name=canonical,
                score=score_f,
                top3_suggestions=top3,
                accepted=False,
                flagged=True,
                suggestion=canonical,
            )
        return DrugMatchResult(
            matched_name=None,
            score=score_f,
            top3_suggestions=top3,
            accepted=False,
            flagged=True,
            suggestion=None,
        )

    def _top_unique_canonicals(self, query: str, *, limit: int = 3) -> list[str]:
        candidates = process.extract(query, self._terms_lower, scorer=fuzz.WRatio, limit=12)
        seen: set[str] = set()
        results: list[str] = []
        for term, score, _ in candidates:
            if score < 55.0:
                continue
            canonical = self._term_to_canonical[term]
            if canonical not in seen:
                seen.add(canonical)
                results.append(canonical)
                if len(results) >= limit:
                    break
        return results

    def autocomplete(self, query: str, *, limit: int = 10) -> list[dict[str, str]]:
        """Return matching drugs for assisted manual entry autocomplete."""
        q = query.strip().lower()
        if not q:
            return [
                {"name": e.name, "generic_name": e.generic_name, "default_form": e.default_form}
                for e in self.entries[:limit]
            ]

        prefix_hits: list[DrugEntry] = []
        substr_hits: list[DrugEntry] = []
        seen: set[str] = set()

        for entry in self.entries:
            terms = [entry.name, entry.generic_name, *entry.aliases]
            if any(t.lower().startswith(q) for t in terms):
                if entry.name not in seen:
                    seen.add(entry.name)
                    prefix_hits.append(entry)
            elif entry.name not in seen and any(q in t.lower() for t in terms):
                seen.add(entry.name)
                substr_hits.append(entry)

        combined = (prefix_hits + substr_hits)[:limit]
        if len(combined) < limit:
            fuzzy = process.extract(q, self._terms_lower, scorer=fuzz.WRatio, limit=limit * 2)
            by_name = {e.name: e for e in self.entries}
            for term, score, _ in fuzzy:
                if score < 65.0:
                    continue
                canonical = self._term_to_canonical[term]
                if canonical not in seen and canonical in by_name:
                    seen.add(canonical)
                    combined.append(by_name[canonical])
                    if len(combined) >= limit:
                        break

        return [
            {"name": e.name, "generic_name": e.generic_name, "default_form": e.default_form}
            for e in combined[:limit]
        ]


class LabTestDictionary:
    """In-memory index over `lab_tests.csv` for alias normalisation and sanity ranges."""

    def __init__(self, entries: list[LabTestEntry]) -> None:
        self.entries = entries
        self._by_key = {e.test_key: e for e in entries}
        self._alias_to_entry: dict[str, LabTestEntry] = {}
        self._aliases_lower: list[str] = []

        for entry in entries:
            terms = [entry.display_name, entry.test_key.replace("_", " "), *entry.aliases]
            for term in terms:
                norm = _MULTISPACE_RE.sub(" ", term.strip().lower())
                if norm and norm not in self._alias_to_entry:
                    self._alias_to_entry[norm] = entry
                    self._aliases_lower.append(norm)

    def get(self, test_key: str) -> LabTestEntry | None:
        return self._by_key.get(test_key)

    def match(self, raw_test_name: str) -> LabTestMatchResult:
        """Match a lab test name via exact or fuzzy (>= 88) alias lookup."""
        cleaned = _MULTISPACE_RE.sub(" ", raw_test_name.strip()).strip(" :-")
        if not cleaned or not self._aliases_lower:
            return LabTestMatchResult(entry=None, test_key=None, display_name=None, score=0.0)

        norm = cleaned.lower()
        if norm in self._alias_to_entry:
            entry = self._alias_to_entry[norm]
            return LabTestMatchResult(
                entry=entry,
                test_key=entry.test_key,
                display_name=entry.display_name,
                score=100.0,
            )

        best = process.extractOne(norm, self._aliases_lower, scorer=fuzz.WRatio)
        if best is None:
            return LabTestMatchResult(entry=None, test_key=None, display_name=None, score=0.0)

        matched_alias, score, _ = best
        score_f = float(score)
        if score_f >= LAB_TEST_MATCH_THRESHOLD:
            entry = self._alias_to_entry[matched_alias]
            return LabTestMatchResult(
                entry=entry,
                test_key=entry.test_key,
                display_name=entry.display_name,
                score=score_f,
            )
        return LabTestMatchResult(entry=None, test_key=None, display_name=None, score=score_f)


def load_drug_dictionary(csv_path: Path = DEFAULT_DRUGS_CSV) -> DrugDictionary:
    """Load `drugs.csv` from disk."""
    entries: list[DrugEntry] = []
    with csv_path.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            name = (row.get("name") or "").strip()
            if not name:
                continue
            generic = (row.get("generic_name") or name).strip()
            aliases = tuple(
                part.strip()
                for part in (row.get("aliases") or "").split(";")
                if part.strip()
            )
            default_form = (row.get("form") or "").strip().lower()
            entries.append(
                DrugEntry(
                    name=name,
                    generic_name=generic,
                    aliases=aliases,
                    default_form=default_form,
                )
            )
    return DrugDictionary(entries)


def load_lab_test_dictionary(csv_path: Path = DEFAULT_LAB_TESTS_CSV) -> LabTestDictionary:
    """Load `lab_tests.csv` from disk."""
    entries: list[LabTestEntry] = []
    with csv_path.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            key = (row.get("test_key") or "").strip()
            display_name = (row.get("display_name") or "").strip()
            if not key or not display_name:
                continue
            aliases = tuple(
                part.strip()
                for part in (row.get("aliases") or "").split(";")
                if part.strip()
            )
            entries.append(
                LabTestEntry(
                    test_key=key,
                    display_name=display_name,
                    aliases=aliases,
                    default_unit=(row.get("default_unit") or "").strip(),
                    default_ref_low=_parse_optional_float(row.get("default_ref_low")),
                    default_ref_high=_parse_optional_float(row.get("default_ref_high")),
                    plausible_min=_parse_optional_float(row.get("plausible_min")),
                    plausible_max=_parse_optional_float(row.get("plausible_max")),
                    sex_specific=(row.get("sex_specific") or "").strip().lower() == "true",
                )
            )
    return LabTestDictionary(entries)


@lru_cache(maxsize=1)
def get_drug_dictionary() -> DrugDictionary:
    """Return cached default drug dictionary."""
    return load_drug_dictionary()


@lru_cache(maxsize=1)
def get_lab_test_dictionary() -> LabTestDictionary:
    """Return cached default lab-test dictionary."""
    return load_lab_test_dictionary()
