from __future__ import annotations

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import func, select

from app.core.config import Settings, get_settings
from app.core.database import SessionFactory
from app.main import app
from app.models import CompanionCredential

pytestmark = pytest.mark.anyio


async def create_code(client: AsyncClient) -> str:
    response = await client.post("/api/companion/pairing/code")
    assert response.status_code == 201
    return str(response.json()["code"])


async def exchange(client: AsyncClient, code: str, device_id: str) -> Response:
    return await client.post(
        "/api/companion/pairing",
        json={
            "code": code,
            "device_id": device_id,
            "device_label": "Pairing regression Companion",
            "device_nonce": "pairing-regression-nonce",
        },
    )


async def test_repairing_same_device_rotates_credential(client: AsyncClient) -> None:
    device_id = "pairing-regression-device"
    first = await exchange(client, await create_code(client), device_id)
    assert first.status_code == 200

    second = await exchange(client, await create_code(client), device_id)
    assert second.status_code == 200
    assert second.json()["refresh_token"] != first.json()["refresh_token"]

    old_access = await client.get(
        "/api/companion/readiness",
        headers={"Authorization": f"Bearer {first.json()['access_token']}"},
    )
    assert old_access.status_code == 401
    old_refresh = await client.post(
        "/api/companion/pairing/refresh",
        json={"refresh_token": first.json()["refresh_token"], "device_id": device_id},
    )
    assert old_refresh.status_code == 401
    new_access = await client.get(
        "/api/companion/readiness",
        headers={"Authorization": f"Bearer {second.json()['access_token']}"},
    )
    assert new_access.status_code == 200

    async with SessionFactory() as session:
        count = await session.scalar(
            select(func.count())
            .select_from(CompanionCredential)
            .where(CompanionCredential.device_id == device_id)
        )
    assert count == 1


async def test_missing_key_does_not_consume_pairing_code(client: AsyncClient) -> None:
    code = await create_code(client)
    valid_settings = get_settings()
    app.dependency_overrides[get_settings] = lambda: Settings(automation_master_key="")
    try:
        failed = await exchange(client, code, "missing-key-regression-device")
    finally:
        app.dependency_overrides.pop(get_settings, None)

    assert failed.status_code == 503
    assert failed.json()["code"] == "automation_key_missing"

    app.dependency_overrides[get_settings] = lambda: valid_settings
    try:
        retried = await exchange(client, code, "missing-key-regression-device")
    finally:
        app.dependency_overrides.pop(get_settings, None)
    assert retried.status_code == 200
