"""Authentication router matching spec 04_API.md."""

from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from app.config import get_settings
from app.deps import get_current_user, get_db
from app.models.user import User
from app.schemas.auth import (
    LoginRequest,
    LoginResponse,
    MeResponse,
    RefreshResponse,
    RegisterRequest,
    RegisterResponse,
    UserSummary,
    VerificationConfirmRequest,
    VerificationConfirmResponse,
    VerificationSendRequest,
    VerificationSendResponse,
)
from app.security import get_client_ip, rate_limiter
from app.services import auth_service, verification_service

router = APIRouter(tags=["auth"])

REFRESH_COOKIE_NAME = "refresh_token"
REFRESH_COOKIE_PATH = "/api/auth"


@router.post("/auth/verify-contact/send", response_model=VerificationSendResponse)
def send_verification_code(
    payload: VerificationSendRequest,
    request: Request,
) -> VerificationSendResponse:
    """Send a short-lived registration verification code."""
    rate_limiter.check(f"verify-send:{get_client_ip(request)}", limit=5, window_seconds=60)
    return VerificationSendResponse(**verification_service.send_code(payload.channel, payload.target))


@router.post("/auth/verify-contact/confirm", response_model=VerificationConfirmResponse)
def confirm_verification_code(payload: VerificationConfirmRequest) -> VerificationConfirmResponse:
    """Confirm a registration code and issue a one-time verification token."""
    result = verification_service.confirm_code(payload.channel, payload.target, payload.code)
    return VerificationConfirmResponse(**result)


def _set_refresh_cookie(response: Response, raw_refresh: str) -> None:
    """Set HttpOnly refresh token cookie per spec 03_DATA_AND_AUTH.md."""
    settings = get_settings()
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=raw_refresh,
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite="none" if settings.COOKIE_SECURE else "lax",
        path=REFRESH_COOKIE_PATH,
    )


def _clear_refresh_cookie(response: Response) -> None:
    """Clear the refresh token cookie on logout."""
    settings = get_settings()
    response.delete_cookie(
        key=REFRESH_COOKIE_NAME,
        path=REFRESH_COOKIE_PATH,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite="none" if settings.COOKIE_SECURE else "lax",
    )


@router.post(
    "/auth/register",
    response_model=RegisterResponse,
    status_code=status.HTTP_201_CREATED,
)
def register(
    payload: RegisterRequest,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> RegisterResponse:
    """Register a new patient account (rate-limited 10/min/IP)."""
    rate_limiter.check(f"register:{get_client_ip(request)}", limit=10, window_seconds=60)
    if payload.verification_token is not None:
        if not verification_service.consume_token_for_registration(
            payload.verification_token,
            str(payload.email),
            payload.phone,
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid or expired verification token",
            )
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Contact verification is required",
        )
    user = auth_service.register_user(db, payload)
    return RegisterResponse(user=UserSummary.model_validate(user))


@router.post("/auth/login", response_model=LoginResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
) -> LoginResponse:
    """Authenticate user, issue access token, and set HttpOnly refresh cookie (5/min/IP)."""
    rate_limiter.check(f"login:{get_client_ip(request)}", limit=5, window_seconds=60)
    access_token, expires_in, raw_refresh, user = auth_service.login_user(db, payload, request)
    _set_refresh_cookie(response, raw_refresh)
    return LoginResponse(
        access_token=access_token,
        expires_in=expires_in,
        user=UserSummary.model_validate(user),
    )


@router.post("/auth/refresh", response_model=RefreshResponse)
def refresh(
    request: Request,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
    refresh_token: Annotated[str | None, Cookie(alias=REFRESH_COOKIE_NAME)] = None,
) -> RefreshResponse:
    """Rotate refresh token and issue a new access token."""
    access_token, expires_in, new_raw_refresh = auth_service.refresh_session(
        db, refresh_token, request
    )
    _set_refresh_cookie(response, new_raw_refresh)
    return RefreshResponse(access_token=access_token, expires_in=expires_in)


@router.post("/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    request: Request,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
    refresh_token: Annotated[str | None, Cookie(alias=REFRESH_COOKIE_NAME)] = None,
) -> Response:
    """Revoke refresh token and clear refresh cookie."""
    auth_service.logout_user(db, refresh_token, request)
    _clear_refresh_cookie(response)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/me", response_model=MeResponse)
def me(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> MeResponse:
    """Return current authenticated user profile and onboarding status."""
    return auth_service.get_me_payload(db, current_user)
