"""Doctor sharing router matching spec 04_API.md."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db
from app.models.user import User
from app.schemas.sharing import (
    PublicShareResponse,
    ShareCreateRequest,
    ShareCreateResponse,
    ShareListItem,
)
from app.security import get_client_ip, public_failure_blocker, rate_limiter
from app.services import sharing_service

router = APIRouter(tags=["sharing"])


@router.post("/shares", response_model=ShareCreateResponse, status_code=status.HTTP_201_CREATED)
def create_share_link(
    payload: ShareCreateRequest,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> ShareCreateResponse:
    """Create a scoped doctor share link for confirmed records."""
    return sharing_service.create_share_link(db, current_user, payload, request)


@router.get("/shares", response_model=list[ShareListItem])
def list_share_links(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> list[ShareListItem]:
    """List owner's doctor share links."""
    return sharing_service.list_share_links(db, current_user)


@router.delete("/shares/{share_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_share_link(
    share_id: str,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    """Revoke a doctor share link immediately."""
    sharing_service.revoke_share_link(db, current_user, share_id, request)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/public/share/{token}", response_model=PublicShareResponse)
def get_public_share(
    token: str,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> PublicShareResponse:
    """Public doctor view for a scoped, active share link (unauthenticated)."""
    ip = get_client_ip(request)
    public_failure_blocker.check_blocked(ip)
    rate_limiter.check(f"public-share:{ip}", limit=30, window_seconds=60)

    response = sharing_service.get_public_share_by_token(db, token, request)
    if response is None:
        public_failure_blocker.record_failure(ip)
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Not found",
        )
    return response
