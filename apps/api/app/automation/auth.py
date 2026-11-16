from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any
from uuid import UUID, uuid4

from fastapi import Depends, Header
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.automation.crypto import EncryptionService
from app.automation.schemas import CompanionTokenRead, PairingCodeRead, PairingRequest, TokenRefresh
from app.core.config import Settings, get_settings
from app.core.database import get_session
from app.core.errors import AppError
from app.models import CompanionCredential, PairingCode


def _now() -> datetime:
    return datetime.now(UTC)


def _hash(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def _encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).decode().rstrip("=")


def _decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def _signing_key(settings: Settings) -> bytes:
    service = EncryptionService.from_settings(settings)
    return bytes.fromhex(service.identifier_hmac("companion-access-token-v1"))


def issue_access_token(settings: Settings, credential: CompanionCredential) -> str:
    now = _now()
    payload: dict[str, Any] = {
        "aud": "jobpilot-companion",
        "scope": "companion:commands companion:events companion:notifications",
        "sub": credential.device_id,
        "credential_id": str(credential.id),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=settings.companion_token_ttl_seconds)).timestamp()),
        "jti": secrets.token_hex(12),
    }
    encoded = _encode(json.dumps(payload, separators=(",", ":")).encode())
    signature = _encode(hmac.new(_signing_key(settings), encoded.encode(), hashlib.sha256).digest())
    return f"{encoded}.{signature}"


def decode_access_token(settings: Settings, token: str) -> dict[str, Any]:
    try:
        encoded, signature = token.split(".", maxsplit=1)
        expected = _encode(
            hmac.new(_signing_key(settings), encoded.encode(), hashlib.sha256).digest()
        )
        if not hmac.compare_digest(signature, expected):
            raise ValueError("signature mismatch")
        payload = json.loads(_decode(encoded))
        if payload.get("aud") != "jobpilot-companion":
            raise ValueError("audience mismatch")
        if "companion:commands" not in str(payload.get("scope", "")).split():
            raise ValueError("scope mismatch")
        if int(payload["exp"]) <= int(_now().timestamp()):
            raise ValueError("expired")
        UUID(str(payload["credential_id"]))
    except (KeyError, TypeError, ValueError, json.JSONDecodeError) as error:
        raise AppError(401, "companion_token_invalid", "Companion 凭证无效或已经过期。") from error
    return payload


async def create_pairing_code(session: AsyncSession) -> PairingCodeRead:
    for _ in range(10):
        code = f"{secrets.randbelow(1_000_000):06d}"
        if await session.scalar(select(PairingCode).where(PairingCode.code_hash == _hash(code))):
            continue
        expires_at = _now() + timedelta(minutes=5)
        session.add(PairingCode(code_hash=_hash(code), expires_at=expires_at))
        await session.commit()
        return PairingCodeRead(code=code, expires_at=expires_at)
    raise AppError(503, "pairing_code_unavailable", "暂时无法创建配对码，请稍后重试。")


async def exchange_pairing_code(
    session: AsyncSession, settings: Settings, payload: PairingRequest
) -> CompanionTokenRead:
    code = await session.scalar(
        select(PairingCode).where(PairingCode.code_hash == _hash(payload.code)).with_for_update()
    )
    if code is None or code.used_at is not None or code.expires_at <= _now():
        raise AppError(401, "pairing_code_invalid", "配对码无效、已使用或已经过期。")
    existing = await session.scalar(
        select(CompanionCredential).where(CompanionCredential.device_id == payload.device_id)
    )
    refresh_token = secrets.token_urlsafe(48)
    credential = CompanionCredential(
        id=uuid4(),
        credential_hash=_hash(refresh_token),
        device_id=payload.device_id,
        device_label=payload.device_label,
        expires_at=_now() + timedelta(days=settings.companion_refresh_ttl_days),
    )
    access_token = issue_access_token(settings, credential)
    if existing is not None:
        await session.delete(existing)
        await session.flush()
    session.add(credential)
    code.used_at = _now()
    await session.commit()
    return CompanionTokenRead(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=settings.companion_token_ttl_seconds,
    )


async def provision_companion_credential(
    session: AsyncSession,
    settings: Settings,
    *,
    device_id: str,
    device_label: str,
) -> CompanionTokenRead:
    """Create or rotate a desktop credential from the trusted container CLI."""
    EncryptionService.from_settings(settings)
    existing = await session.scalar(
        select(CompanionCredential)
        .where(CompanionCredential.device_id == device_id)
        .with_for_update()
    )
    refresh_token = secrets.token_urlsafe(48)
    credential = CompanionCredential(
        id=uuid4(),
        credential_hash=_hash(refresh_token),
        device_id=device_id,
        device_label=device_label,
        expires_at=_now() + timedelta(days=settings.companion_refresh_ttl_days),
    )
    access_token = issue_access_token(settings, credential)
    if existing is not None:
        await session.delete(existing)
        await session.flush()
    session.add(credential)
    await session.commit()
    return CompanionTokenRead(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=settings.companion_token_ttl_seconds,
    )


async def revoke_companion_credential(
    session: AsyncSession, credential: CompanionCredential
) -> None:
    if credential.revoked_at is None:
        credential.revoked_at = _now()
        await session.commit()


async def refresh_access_token(
    session: AsyncSession, settings: Settings, payload: TokenRefresh
) -> CompanionTokenRead:
    credential = await session.scalar(
        select(CompanionCredential).where(
            CompanionCredential.credential_hash == _hash(payload.refresh_token),
            CompanionCredential.device_id == payload.device_id,
        )
    )
    if credential is None or credential.revoked_at is not None or credential.expires_at <= _now():
        raise AppError(401, "refresh_token_invalid", "刷新凭证无效或已经撤销。")
    credential.last_seen_at = _now()
    await session.commit()
    return CompanionTokenRead(
        access_token=issue_access_token(settings, credential),
        expires_in=settings.companion_token_ttl_seconds,
    )


async def require_companion(
    authorization: Annotated[str | None, Header()] = None,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> CompanionCredential:
    if not authorization or not authorization.startswith("Bearer "):
        raise AppError(401, "companion_token_required", "需要 Companion Bearer Token。")
    payload = decode_access_token(settings, authorization.removeprefix("Bearer "))
    credential = await session.get(CompanionCredential, UUID(str(payload["credential_id"])))
    if (
        credential is None
        or credential.device_id != payload.get("sub")
        or credential.revoked_at is not None
        or credential.expires_at <= _now()
    ):
        raise AppError(401, "companion_token_revoked", "Companion 凭证已经撤销。")
    return credential


async def require_companion_for_revoke(
    authorization: Annotated[str | None, Header()] = None,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> CompanionCredential:
    if not authorization or not authorization.startswith("Bearer "):
        raise AppError(401, "companion_token_required", "需要 Companion Bearer Token。")
    payload = decode_access_token(settings, authorization.removeprefix("Bearer "))
    credential = await session.get(CompanionCredential, UUID(str(payload["credential_id"])))
    if (
        credential is None
        or credential.device_id != payload.get("sub")
        or credential.expires_at <= _now()
    ):
        raise AppError(401, "companion_token_revoked", "Companion 凭证已经撤销。")
    return credential
