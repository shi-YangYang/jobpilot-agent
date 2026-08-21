from __future__ import annotations

import asyncio
import os
import sys
from collections.abc import AsyncIterator

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://jobpilot:jobpilot_local_only@127.0.0.1:5432/jobpilot"
)
os.environ.setdefault(
    "CHECKPOINT_DATABASE_URL",
    "postgresql://jobpilot:jobpilot_local_only@127.0.0.1:5432/jobpilot?sslmode=disable",
)
os.environ.setdefault("LLM_PROVIDER", "fake")
os.environ.setdefault("JOB_POLL_INTERVAL_SECONDS", "0.05")

if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

from app.core.database import SessionFactory  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture(scope="session")
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture(scope="session")
async def running_app() -> AsyncIterator[None]:
    async with app.router.lifespan_context(app):
        yield


@pytest.fixture
async def clean_business_data() -> AsyncIterator[None]:
    async with SessionFactory() as session:
        await session.execute(
            text(
                "TRUNCATE TABLE position_corrections, evaluation_results, evaluation_jobs, "
                "positions, user_profiles CASCADE"
            )
        )
        await session.commit()
    yield


@pytest.fixture
async def client(running_app: None, clean_business_data: None) -> AsyncIterator[AsyncClient]:
    del running_app, clean_business_data
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as api:
        yield api
