"""First-aid guidance loader honoring reviewed status and SHOW_UNREVIEWED_GUIDANCE."""

import json
from functools import lru_cache
from typing import Any

from app.config import get_settings
from app.schemas.common import EmergencyGuidanceItem
from app.schemas.emergency import GuidanceConditionSummary


@lru_cache(maxsize=1)
def _load_guidance_data(path_str: str) -> dict[str, dict[str, Any]]:
    """Load guidance conditions dictionary from JSON file."""
    with open(path_str, encoding="utf-8") as f:
        data = json.load(f)
    conditions = data.get("conditions", {})
    if not isinstance(conditions, dict):
        return {}
    return conditions


def _is_entry_visible(entry: dict[str, Any], show_unreviewed: bool) -> bool:
    """Return True if the entry is clinically reviewed or demo unreviewed mode is enabled."""
    return bool(entry.get("reviewed", False)) or show_unreviewed


def list_guidance_conditions() -> list[GuidanceConditionSummary]:
    """Return all guidance conditions with availability reflecting review status."""
    settings = get_settings()
    conditions = _load_guidance_data(str(settings.FIRST_AID_GUIDANCE_PATH))
    result: list[GuidanceConditionSummary] = []
    for key, entry in conditions.items():
        if not _is_entry_visible(entry, settings.SHOW_UNREVIEWED_GUIDANCE):
            continue
        result.append(
            GuidanceConditionSummary(
                key=key,
                display_name=str(entry.get("display_name", key)),
                headline=str(entry.get("headline", "")),
                available=True,
            )
        )
    return result


def get_guidance_entry(key: str) -> tuple[str, EmergencyGuidanceItem] | None:
    """Return (headline_text, EmergencyGuidanceItem) if key exists and is visible."""
    settings = get_settings()
    conditions = _load_guidance_data(str(settings.FIRST_AID_GUIDANCE_PATH))
    entry = conditions.get(key)
    if entry is None or not _is_entry_visible(entry, settings.SHOW_UNREVIEWED_GUIDANCE):
        return None

    item = EmergencyGuidanceItem(
        key=key,
        display_name=str(entry.get("display_name", key)),
        look_for=str(entry.get("look_for", "")),
        do=[str(x) for x in entry.get("do", [])],
        dont=[str(x) for x in entry.get("dont", [])],
        call_108_if=[str(x) for x in entry.get("call_108_if", [])],
        reviewed=bool(entry.get("reviewed", False)),
    )
    return str(entry.get("headline", "")), item
