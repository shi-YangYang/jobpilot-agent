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
os.environ["LLM_PROVIDER"] = "fake"
os.environ["LLM_API_KEY"] = ""
os.environ["LLM_BASE_URL"] = "https://provider.invalid"
os.environ.setdefault("JOB_POLL_INTERVAL_SECONDS", "0.05")
os.environ.setdefault("AUTOMATION_MASTER_KEY", "am9icGlsb3Qtc3BlYzAwMi10ZXN0LWtleS0wMDAwMDA=")
os.environ.setdefault("MANUAL_PAIRING_ENABLED", "true")

if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

from app.core.database import SessionFactory  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture(scope="session")
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture(scope="session")
async def running_app() -> AsyncIterator[None]:
    if os.environ.get("JOBPILOT_TEST_DATABASE_SCOPE") == "isolated_sqlite":
        from pathlib import Path
        from app.core.sqlite_migrations import upgrade_database
        upgrade_database(Path(os.environ["DATABASE_URL"].removeprefix("sqlite+aiosqlite:///")))
    async with app.router.lifespan_context(app):
        yield


@pytest.fixture
async def clean_business_data() -> AsyncIterator[None]:
    if os.environ.get("JOBPILOT_TEST_DATABASE_SCOPE") == "isolated_sqlite":
        from pathlib import Path
        from sqlalchemy import delete
        from app.core.database import Base
        database = Path(os.environ["DATABASE_URL"].removeprefix("sqlite+aiosqlite:///"))
        if not database.resolve().is_relative_to(Path("/tmp/jobpilot-spec006").resolve()):
            raise RuntimeError("refusing_nonisolated_sqlite")
        async with SessionFactory() as session:
            for table in reversed(Base.metadata.sorted_tables):
                await session.execute(delete(table))
            await session.commit()
        yield
        return
    if os.environ.get("JOBPILOT_TEST_DATABASE_SCOPE") != "isolated_compose_project":
        raise RuntimeError(
            "refusing_to_truncate_nonisolated_database: run tests through "
            "scripts/test-spec002.ps1 or compose.spec002.yaml"
        )
    async with SessionFactory() as session:
        await session.execute(
            text(
                "TRUNCATE TABLE companion_events, connector_status, companion_credentials, "
                "pairing_codes, notifications, calendar_events, approval_items, "
                "automation_actions, automation_llm_usages, conversation_messages, "
                "conversations, job_versions, "
                "platform_positions, automation_runs, message_templates, search_tasks, "
                "automation_settings, position_corrections, evaluation_results, "
                "evaluation_jobs, positions, user_profiles CASCADE"
            )
        )
        await session.commit()
    yield


@pytest.fixture
async def client(running_app: None, clean_business_data: None) -> AsyncIterator[AsyncClient]:
    del running_app, clean_business_data
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as api:
        yield api
