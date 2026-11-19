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


async def test_forged_access_token_is_rejected(client: AsyncClient) -> None:
    response = await client.get("/api/companion/readiness", headers={"Authorization": "Bearer forged"})
    assert response.status_code == 401


async def test_manual_pairing_is_disabled_by_default(client: AsyncClient) -> None:
    app.dependency_overrides[get_settings] = lambda: Settings(
        manual_pairing_enabled=False,
    )
    try:
        code = await client.post("/api/companion/pairing/code")
        exchange_response = await exchange(client, "123456", "disabled-pairing-device")
    finally:
        app.dependency_overrides.pop(get_settings, None)
    assert code.status_code == 404
    assert code.json()["code"] == "manual_pairing_disabled"
    assert exchange_response.status_code == 404


async def test_revoke_current_session_is_idempotent_for_persisted_state(
    client: AsyncClient,
) -> None:
    token = await exchange(client, await create_code(client), "revoke-regression-device")
    assert token.status_code == 200
    headers = {"Authorization": f"Bearer {token.json()['access_token']}"}
    revoked = await client.post("/api/companion/session/revoke", headers=headers)
    assert revoked.status_code == 204
    repeated = await client.post("/api/companion/session/revoke", headers=headers)
    assert repeated.status_code == 204
    denied = await client.get("/api/companion/readiness", headers=headers)
    assert denied.status_code == 401
    refresh = await client.post(
        "/api/companion/pairing/refresh",
        json={
            "refresh_token": token.json()["refresh_token"],
            "device_id": "revoke-regression-device",
        },
    )
    assert refresh.status_code == 401
