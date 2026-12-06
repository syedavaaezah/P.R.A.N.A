"""Public emergency router matching spec 04_API.md (unauthenticated, rate-limited)."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.deps import get_db
from app.schemas.common import PublicEmergencyResponse
from app.schemas.emergency import ScanAlertResponse
from app.security import get_client_ip, public_failure_blocker, rate_limiter
from app.services import alerts_service, emergency_service

router = APIRouter(tags=["public"])


@router.get("/public/emergency/{token}", response_model=PublicEmergencyResponse)
def get_public_emergency(
    token: str,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> PublicEmergencyResponse:
    """Return fixed public emergency view for an active QR token without login."""
    ip = get_client_ip(request)
    public_failure_blocker.check_blocked(ip)
    rate_limiter.check(f"public:{ip}", limit=30, window_seconds=60)

    response = emergency_service.get_public_emergency_by_token(db, token, request)
    if response is None:
        public_failure_blocker.record_failure(ip)
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Not found",
        )
    return response


@router.post("/public/emergency/{token}/scan", response_model=ScanAlertResponse)
def trigger_public_emergency_scan(
    token: str,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> ScanAlertResponse:
    """Trigger scan alert email on first emergency page load (respects 10-min cooldown)."""
    ip = get_client_ip(request)
    public_failure_blocker.check_blocked(ip)
    rate_limiter.check(f"public-scan:{ip}", limit=20, window_seconds=60)

    response = alerts_service.trigger_scan_alert(db, token, request, is_retry=False)
    if response is None:
        public_failure_blocker.record_failure(ip)
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Not found",
        )
    return response


@router.post("/public/emergency/{token}/retry-alert", response_model=ScanAlertResponse)
def retry_public_emergency_alert(
    token: str,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> ScanAlertResponse:
    """Retry a failed scan alert."""
    ip = get_client_ip(request)
    public_failure_blocker.check_blocked(ip)
    rate_limiter.check(f"public-retry:{ip}", limit=10, window_seconds=60)

    response = alerts_service.trigger_scan_alert(db, token, request, is_retry=True)
    if response is None:
        public_failure_blocker.record_failure(ip)
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Not found",
        )
    return response
