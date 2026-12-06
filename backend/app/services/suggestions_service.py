"""Emergency profile suggestions service (list, approve, dismiss)."""

from datetime import UTC, datetime

from fastapi import HTTPException, Request, status
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.models.emergency import EmergencyProfile, EmergencySuggestion
from app.models.user import User
from app.schemas.emergency import EmergencySuggestionItem, SuggestionActionResponse
from app.services.audit_service import record_audit
from app.services.emergency_service import _ensure_utc_iso

MAX_LIST_ITEMS = 8


def _format_reason(suggestion: EmergencySuggestion) -> str:
    payload = suggestion.payload or {}
    if suggestion.kind == "add_condition" and payload.get("drug_name"):
        return f"Suggested from confirmed prescription ({payload['drug_name']})"
    if suggestion.kind == "add_medication":
        return "Detected in confirmed prescription"
    if suggestion.kind == "remove_medication":
        return "Medication may no longer be active"
    return "Detected in your confirmed records"


def list_pending_suggestions(db: Session, user: User) -> list[EmergencySuggestionItem]:
    """Return owner's pending emergency profile suggestions."""
    rows = db.scalars(
        select(EmergencySuggestion)
        .where(
            EmergencySuggestion.user_id == user.id,
            EmergencySuggestion.status == "pending",
        )
        .order_by(desc(EmergencySuggestion.created_at))
    ).all()

    return [
        EmergencySuggestionItem(
            id=row.id,
            kind=row.kind,
            payload=row.payload or {},
            reason=_format_reason(row),
            created_at=_ensure_utc_iso(row.created_at),
        )
        for row in rows
    ]


def _get_owned_suggestion(db: Session, user: User, suggestion_id: str) -> EmergencySuggestion:
    suggestion = db.scalar(
        select(EmergencySuggestion).where(
            EmergencySuggestion.id == suggestion_id,
            EmergencySuggestion.user_id == user.id,
        )
    )
    if suggestion is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Suggestion not found",
        )
    if suggestion.status != "pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Suggestion has already been resolved",
        )
    return suggestion


def _get_or_create_profile(db: Session, user: User, now: datetime) -> EmergencyProfile:
    profile = db.scalar(select(EmergencyProfile).where(EmergencyProfile.user_id == user.id))
    if profile is not None:
        return profile
    profile = EmergencyProfile(
        user_id=user.id,
        blood_group="unknown",
        allergies=[],
        conditions=[],
        headline_condition_key=None,
        critical_medications=[],
        notes="",
        notify_on_scan=True,
        profile_updated_at=now,
    )
    db.add(profile)
    db.flush()
    return profile


def approve_suggestion(
    db: Session,
    user: User,
    suggestion_id: str,
    request: Request,
) -> SuggestionActionResponse:
    """Approve a pending suggestion and apply it to the owner's EmergencyProfile."""
    suggestion = _get_owned_suggestion(db, user, suggestion_id)
    now = datetime.now(UTC)
    profile = _get_or_create_profile(db, user, now)
    payload = suggestion.payload or {}

    if suggestion.kind == "add_medication":
        name = str(payload.get("name") or "").strip()
        dose = str(payload.get("dose") or "").strip()
        if name:
            meds = list(profile.critical_medications or [])
            existing_names = {str(m.get("name") or "").strip().lower() for m in meds}
            if name.lower() not in existing_names and len(meds) < MAX_LIST_ITEMS:
                meds.append({"name": name, "dose": dose})
                profile.critical_medications = meds
    elif suggestion.kind == "remove_medication":
        target = str(payload.get("name") or "").strip().lower()
        if target:
            profile.critical_medications = [
                m for m in (profile.critical_medications or [])
                if str(m.get("name") or "").strip().lower() != target
            ]
    elif suggestion.kind == "add_condition":
        label = str(payload.get("label") or "").strip()
        guidance_key = payload.get("guidance_key")
        if label:
            conds = list(profile.conditions or [])
            existing = {
                str(c.get("guidance_key") or c.get("label") or "").strip().lower()
                for c in conds
            }
            key_check = str(guidance_key or label).strip().lower()
            if key_check not in existing and len(conds) < MAX_LIST_ITEMS:
                conds.append({"label": label, "guidance_key": guidance_key})
                profile.conditions = conds

    profile.profile_updated_at = now
    suggestion.status = "approved"
    suggestion.resolved_at = now

    record_audit(
        db,
        user_id=user.id,
        event_type="suggestion_approved",
        actor_type="owner",
        actor_ref=user.id,
        request=request,
        result="success",
        details={"suggestion_id": suggestion.id, "kind": suggestion.kind},
    )
    db.commit()
    return SuggestionActionResponse(id=suggestion.id, status="approved")


def dismiss_suggestion(
    db: Session,
    user: User,
    suggestion_id: str,
    request: Request,
) -> SuggestionActionResponse:
    """Dismiss a pending suggestion without modifying the EmergencyProfile."""
    suggestion = _get_owned_suggestion(db, user, suggestion_id)
    now = datetime.now(UTC)

    suggestion.status = "dismissed"
    suggestion.resolved_at = now

    record_audit(
        db,
        user_id=user.id,
        event_type="suggestion_dismissed",
        actor_type="owner",
        actor_ref=user.id,
        request=request,
        result="success",
        details={"suggestion_id": suggestion.id, "kind": suggestion.kind},
    )
    db.commit()
    return SuggestionActionResponse(id=suggestion.id, status="dismissed")
