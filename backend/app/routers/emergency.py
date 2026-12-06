"""Emergency (owner) router matching spec 04_API.md."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db
from app.models.user import User
from app.schemas.common import PublicEmergencyResponse
from app.schemas.emergency import (
    EmergencyContactIn,
    EmergencyContactOut,
    EmergencyProfilePayload,
    EmergencySuggestionItem,
    QrRotateResponse,
    QrStatusResponse,
    SuggestionActionResponse,
    TestAlertResponse,
)
from app.security import rate_limiter
from app.services import alerts_service, emergency_service, suggestions_service

router = APIRouter(tags=["emergency"])


@router.get("/emergency/profile", response_model=EmergencyProfilePayload)
def get_emergency_profile(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> EmergencyProfilePayload:
    """Return owner's emergency profile."""
    return emergency_service.get_emergency_profile(db, current_user)


@router.put("/emergency/profile", response_model=EmergencyProfilePayload)
def put_emergency_profile(
    payload: EmergencyProfilePayload,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> EmergencyProfilePayload:
    """Upsert owner's emergency profile."""
    return emergency_service.upsert_emergency_profile(db, current_user, payload, request)


@router.get("/emergency/preview", response_model=PublicEmergencyResponse)
def get_emergency_preview(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> PublicEmergencyResponse:
    """Preview exact public emergency payload using the same serializer."""
    return emergency_service.build_public_emergency_response(db, current_user)


@router.get("/emergency/contacts", response_model=list[EmergencyContactOut])
def list_emergency_contacts(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> list[EmergencyContactOut]:
    """List owner's emergency contacts."""
    return emergency_service.list_emergency_contacts(db, current_user)


@router.post(
    "/emergency/contacts",
    response_model=EmergencyContactOut,
    status_code=status.HTTP_201_CREATED,
)
def create_emergency_contact(
    payload: EmergencyContactIn,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> EmergencyContactOut:
    """Create an emergency contact (max 2)."""
    return emergency_service.create_emergency_contact(db, current_user, payload, request)


@router.put("/emergency/contacts/{contact_id}", response_model=EmergencyContactOut)
def update_emergency_contact(
    contact_id: str,
    payload: EmergencyContactIn,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> EmergencyContactOut:
    """Update an owned emergency contact."""
    return emergency_service.update_emergency_contact(
        db, current_user, contact_id, payload, request
    )


@router.delete("/emergency/contacts/{contact_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_emergency_contact(
    contact_id: str,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    """Delete an owned emergency contact."""
    emergency_service.delete_emergency_contact(db, current_user, contact_id, request)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/emergency/qr", response_model=QrStatusResponse)
def get_emergency_qr(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    download: int | None = Query(default=None),
) -> QrStatusResponse:
    """Return active QR metadata and PNG base64; audit qr_downloaded if download=1."""
    return emergency_service.get_active_qr(db, current_user, download=download, request=request)


@router.post("/emergency/qr", response_model=QrStatusResponse)
def create_emergency_qr(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> QrStatusResponse:
    """Create an emergency QR token if none exists."""
    return emergency_service.create_qr_if_missing(db, current_user, request)


@router.post("/emergency/qr/rotate", response_model=QrRotateResponse)
def rotate_emergency_qr(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> QrRotateResponse:
    """Rotate the active emergency QR token."""
    return emergency_service.rotate_qr(db, current_user, request)


@router.post("/emergency/test-alert", response_model=TestAlertResponse)
def send_test_alert(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> TestAlertResponse:
    """Trigger a test alert to the owner's configured emergency contacts."""
    rate_limiter.check(f"test-alert:{current_user.id}", limit=3, window_seconds=3600)
    return alerts_service.send_test_alert(db, current_user, request)


@router.get("/emergency/suggestions", response_model=list[EmergencySuggestionItem])
def list_emergency_suggestions(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> list[EmergencySuggestionItem]:
    """List pending emergency profile suggestions."""
    return suggestions_service.list_pending_suggestions(db, current_user)


@router.post(
    "/emergency/suggestions/{suggestion_id}/approve",
    response_model=SuggestionActionResponse,
)
def approve_emergency_suggestion(
    suggestion_id: str,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> SuggestionActionResponse:
    """Approve an emergency profile suggestion."""
    return suggestions_service.approve_suggestion(db, current_user, suggestion_id, request)


@router.post(
    "/emergency/suggestions/{suggestion_id}/dismiss",
    response_model=SuggestionActionResponse,
)
def dismiss_emergency_suggestion(
    suggestion_id: str,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> SuggestionActionResponse:
    """Dismiss an emergency profile suggestion."""
    return suggestions_service.dismiss_suggestion(db, current_user, suggestion_id, request)
