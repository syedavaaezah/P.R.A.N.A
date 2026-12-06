"""Owner Web Push subscription routes."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from app.config import get_settings
from app.deps import get_current_user, get_db
from app.models.reminder import PushSubscription
from app.models.user import User
from app.schemas.common import StatusResponse
from app.schemas.settings_push import (
    PushSubscribeRequest,
    PushTestResponse,
    PushUnsubscribeRequest,
    VapidPublicKeyResponse,
)
from app.security import rate_limiter
from app.services import push_service

router = APIRouter(tags=["push"])


@router.get("/push/vapid-public-key", response_model=VapidPublicKeyResponse)
def get_vapid_public_key(
    current_user: Annotated[User, Depends(get_current_user)],
) -> VapidPublicKeyResponse:
    """Return configured VAPID public key."""
    return VapidPublicKeyResponse(key=get_settings().VAPID_PUBLIC_KEY)


@router.post("/push/subscribe", response_model=StatusResponse)
def subscribe_push(
    payload: PushSubscribeRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> StatusResponse:
    """Register or update an idempotent browser push subscription."""
    subscription = db.query(PushSubscription).filter(PushSubscription.endpoint == payload.endpoint).first()
    if subscription is not None and subscription.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Not found")
    if subscription is None:
        subscription = PushSubscription(
            user_id=current_user.id,
            endpoint=payload.endpoint,
            p256dh=payload.keys.p256dh,
            auth=payload.keys.auth,
            user_agent=payload.user_agent,
        )
        db.add(subscription)
    else:
        subscription.p256dh = payload.keys.p256dh
        subscription.auth = payload.keys.auth
        subscription.user_agent = payload.user_agent
    db.commit()
    return StatusResponse(status="subscribed")


@router.delete("/push/subscribe", status_code=status.HTTP_204_NO_CONTENT)
def unsubscribe_push(
    payload: PushUnsubscribeRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    """Remove an owner's browser push subscription."""
    subscription = db.query(PushSubscription).filter(
        PushSubscription.endpoint == payload.endpoint,
        PushSubscription.user_id == current_user.id,
    ).first()
    if subscription is None:
        raise HTTPException(status_code=404, detail="Not found")
    db.delete(subscription)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/push/test", response_model=PushTestResponse)
def send_test_push(
    current_user: Annotated[User, Depends(get_current_user)],
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> PushTestResponse:
    """Send a test push to the owner's persisted subscriptions."""
    rate_limiter.check(f"push-test:{current_user.id}", limit=3, window_seconds=3600)
    settings = get_settings()
    if not settings.VAPID_PRIVATE_KEY or not settings.VAPID_PUBLIC_KEY:
        raise HTTPException(status_code=503, detail="Web Push is not configured")
    try:
        sent = push_service.send_test_push(db, current_user.id)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return PushTestResponse(sent=sent)
