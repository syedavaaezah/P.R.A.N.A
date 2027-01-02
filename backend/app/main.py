"""FastAPI application entrypoint, middleware, logging redaction, and health check."""

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

from app.config import get_settings
from app.routers import (
    audit,
    auth,
    documents,
    emergency,
    guidance,
    home,
    labs,
    public,
    push,
    records,
    reminders,
    sharing,
)
from app.routers import settings as settings_router
from app.security import RedactingFilter

MAX_JSON_BODY_BYTES = 1_048_576  # 1 MB


def configure_logging() -> None:
    """Attach RedactingFilter to loggers and handlers without duplicating handlers."""
    redacting_filter = RedactingFilter()
    for logger_name in ("", "uvicorn", "uvicorn.access", "uvicorn.error", "app"):
        logger = logging.getLogger(logger_name)
        if not any(isinstance(f, RedactingFilter) for f in logger.filters):
            logger.addFilter(redacting_filter)
        for handler in logger.handlers:
            if not any(isinstance(f, RedactingFilter) for f in handler.filters):
                handler.addFilter(redacting_filter)


def create_app() -> FastAPI:
    """Construct and configure the PRANA FastAPI application."""
    configure_logging()
    settings = get_settings()

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        stop_event = asyncio.Event()
        try:
            from app.db import SessionLocal
            from app.services.documents_service import recover_stuck_document_processing
            recovery_db = SessionLocal()
            try:
                recover_stuck_document_processing(recovery_db)
            finally:
                recovery_db.close()
        except (SQLAlchemyError, OSError, RuntimeError):
            logging.getLogger("app").exception("OCR stuck-job recovery failed")
        async def reminder_loop() -> None:
            while not stop_event.is_set():
                try:
                    from app.db import SessionLocal
                    from app.services.push_service import deliver_due_reminders
                    db = SessionLocal()
                    try:
                        await asyncio.to_thread(deliver_due_reminders, db)
                    finally:
                        db.close()
                except (SQLAlchemyError, RuntimeError, OSError):
                    logging.getLogger("app").exception("Reminder Web Push delivery failed")
                try:
                    await asyncio.wait_for(stop_event.wait(), timeout=60)
                except TimeoutError:
                    pass
        task = asyncio.create_task(reminder_loop())
        yield
        stop_event.set()
        await task

    application = FastAPI(
        title="PRANA API",
        version="0.1.0",
        openapi_url="/openapi.json",
        lifespan=lifespan,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_frontend_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @application.middleware("http")
    async def limit_json_body_middleware(request: Request, call_next) -> Response:
        content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
        if content_type == "application/json" or content_type.endswith("+json"):
            content_length = request.headers.get("content-length")
            if content_length is not None:
                try:
                    if int(content_length) > MAX_JSON_BODY_BYTES:
                        return JSONResponse(
                            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                            content={"detail": "Payload too large"},
                        )
                except ValueError:
                    return JSONResponse(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        content={"detail": "Invalid Content-Length"},
                    )

            chunks: list[bytes] = []
            total_bytes = 0
            async for chunk in request.stream():
                total_bytes += len(chunk)
                if total_bytes > MAX_JSON_BODY_BYTES:
                    return JSONResponse(
                        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                        content={"detail": "Payload too large"},
                    )
                chunks.append(chunk)

            body = b"".join(chunks)

            async def _replay_receive() -> dict[str, object]:
                return {"type": "http.request", "body": body, "more_body": False}

            request._receive = _replay_receive
            request._body = body

        return await call_next(request)

    @application.middleware("http")
    async def security_headers_middleware(request: Request, call_next) -> Response:
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        if request.url.path in ("/docs", "/docs/oauth2-redirect", "/redoc"):
            response.headers["Content-Security-Policy"] = (
                "default-src 'self'; "
                "img-src 'self' data: https://fastapi.tiangolo.com; "
                "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
                "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
                "connect-src 'self'; "
                "frame-ancestors 'none'; "
                "base-uri 'self'; "
                "form-action 'self'"
            )
        else:
            connect_origins = " ".join(settings.allowed_frontend_origins)
            response.headers["Content-Security-Policy"] = (
                "default-src 'self'; "
                "img-src 'self' data:; "
                "style-src 'self' 'unsafe-inline'; "
                "script-src 'self'; "
                f"connect-src 'self' {connect_origins}; "
                "frame-ancestors 'none'; "
                "base-uri 'self'; "
                "form-action 'self'"
            )
        return response

    application.include_router(auth.router, prefix="/api")
    application.include_router(settings_router.router, prefix="/api")
    application.include_router(push.router, prefix="/api")
    application.include_router(documents.router, prefix="/api")
    application.include_router(records.router, prefix="/api")
    application.include_router(labs.router, prefix="/api")
    application.include_router(home.router, prefix="/api")
    application.include_router(reminders.router, prefix="/api")
    application.include_router(guidance.router, prefix="/api")
    application.include_router(emergency.router, prefix="/api")
    application.include_router(public.router, prefix="/api")
    application.include_router(sharing.router, prefix="/api")
    application.include_router(audit.router, prefix="/api")

    @application.get("/health", tags=["health"])
    @application.get("/api/health", tags=["health"])
    def health() -> dict[str, str]:
        """Liveness check endpoint."""
        return {"status": "ok"}

    return application


app = create_app()
