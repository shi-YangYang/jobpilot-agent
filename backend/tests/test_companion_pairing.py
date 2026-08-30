from __future__ import annotations

import base64
from uuid import uuid4

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import func, select

from app.automation.crypto import EncryptionService
from app.automation.service import get_or_create_settings, validate_desktop_encryption_key
from app.core.config import Settings, get_settings
from app.core.database import SessionFactory
from app.core.errors import AppError
from app.main import app
from app.models import AutomationAction, CompanionCredential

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


async def test_manual_pairing_is_disabled_by_default(client: AsyncClient) -> None:
    app.dependency_overrides[get_settings] = lambda: Settings(
        automation_master_key="am9icGlsb3Qtc3BlYzAwMi10ZXN0LWtleS0wMDAwMDA=",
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


async def test_desktop_runtime_rejects_a_stored_key_fingerprint_mismatch(
    client: AsyncClient,
) -> None:
    del client
    async with SessionFactory() as session:
        automation = await get_or_create_settings(session)
        automation.encryption_key_fingerprint = "0" * 64
        await session.commit()
        with pytest.raises(AppError) as captured:
            await validate_desktop_encryption_key(session, get_settings())
    assert captured.value.code == "automation_key_mismatch"


async def test_legacy_encrypted_action_is_verified_before_key_fingerprint_is_saved(
    client: AsyncClient,
) -> None:
    del client
    correct_settings = get_settings()
    crypto = EncryptionService.from_settings(correct_settings)
    action_id = uuid4()
    encrypted = crypto.encrypt_json(
        {"kind": "synthetic-upgrade-probe"},
        record_id=action_id,
        field="payload",
    )
    async with SessionFactory() as session:
        automation = await get_or_create_settings(session)
        session.add(
            AutomationAction(
                id=action_id,
                kind="send_reply",
                target_hmac="a" * 64,
                idempotency_key="synthetic-upgrade-key-probe",
                trigger_source="synthetic",
                policy_snapshot={"version": 1},
                payload_ciphertext=encrypted.ciphertext,
                payload_nonce=encrypted.nonce,
                key_version=encrypted.key_version,
                status="planned",
            )
        )
        await session.commit()

        wrong_settings = Settings(
            automation_master_key=base64.b64encode(b"x" * 32).decode(),
            desktop_runtime_managed=True,
        )
        with pytest.raises(AppError) as captured:
            await validate_desktop_encryption_key(session, wrong_settings)
        assert captured.value.code == "automation_key_mismatch"
        await session.refresh(automation)
        assert automation.encryption_key_fingerprint is None

        await validate_desktop_encryption_key(session, correct_settings)
        await session.refresh(automation)
        assert automation.encryption_key_fingerprint == crypto.identifier_hmac(
            "desktop-runtime-encryption-key-v1"
        )
