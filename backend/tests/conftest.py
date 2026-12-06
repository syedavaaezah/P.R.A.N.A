"""Shared pytest fixtures for PRANA backend foundation tests."""

import os

os.environ["ENVIRONMENT"] = "testing"
os.environ["FILE_ENCRYPTION_KEY"] = "MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA="

from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.deps import get_db
from app.main import app
from app.models import Base
from app.security import public_failure_blocker, rate_limiter


@pytest.fixture()
def isolated_db() -> Generator[sessionmaker[Session], None, None]:
    """Provide an isolated in-memory SQLite sessionmaker per test."""
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(
        bind=engine,
        autocommit=False,
        autoflush=False,
        expire_on_commit=False,
    )
    try:
        yield TestingSession
    finally:
        engine.dispose()


@pytest.fixture()
def api_client(
    isolated_db: sessionmaker[Session],
) -> Generator[tuple[TestClient, sessionmaker[Session]], None, None]:
    """TestClient wired to the main FastAPI app and an isolated SQLite DB."""

    def override_get_db() -> Generator[Session, None, None]:
        db = isolated_db()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    rate_limiter.reset()
    public_failure_blocker.reset()

    with TestClient(app) as client:
        yield client, isolated_db

    app.dependency_overrides.clear()
    rate_limiter.reset()
    public_failure_blocker.reset()
