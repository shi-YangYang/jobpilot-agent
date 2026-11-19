from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated
from uuid import uuid4

from fastapi import Depends, Header
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.automation.schemas import CompanionTokenRead, PairingCodeRead, PairingRequest, TokenRefresh
from app.core.config import Settings
from app.core.database import get_session
from app.core.errors import AppError
from app.models import CompanionAccessToken, CompanionCredential, PairingCode


def _now() -> datetime:
    return datetime.now(UTC)


def _hash(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


async def issue_access_token(
    session: AsyncSession, settings: Settings, credential: CompanionCredential
) -> str:
    now = _now()
    token = secrets.token_urlsafe(32)
    await session.execute(
        delete(CompanionAccessToken).where(CompanionAccessToken.expires_at <= now)
    )
    session.add(
        CompanionAccessToken(
            token_hash=_hash(token),
            credential_id=credential.id,
            expires_at=now + timedelta(seconds=settings.companion_token_ttl_seconds),
        )
    )
    return token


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
    if existing is not None:
        await session.delete(existing)
        await session.flush()
    session.add(credential)
    await session.flush()
    access_token = await issue_access_token(session, settings, credential)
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
    if existing is not None:
        await session.delete(existing)
        await session.flush()
    session.add(credential)
    await session.flush()
    access_token = await issue_access_token(session, settings, credential)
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
    access_token = await issue_access_token(session, settings, credential)
    credential.last_seen_at = _now()
    await session.commit()
    return CompanionTokenRead(
        access_token=access_token,
        expires_in=settings.companion_token_ttl_seconds,
    )


async def require_companion(
    authorization: Annotated[str | None, Header()] = None,
    session: AsyncSession = Depends(get_session),
) -> CompanionCredential:
    credential = await require_companion_for_revoke(authorization, session)
    if credential.revoked_at is not None:
        raise AppError(401, "companion_token_revoked", "Companion 凭证已经撤销。")
    return credential


async def require_companion_for_revoke(
    authorization: Annotated[str | None, Header()] = None,
    session: AsyncSession = Depends(get_session),
) -> CompanionCredential:
    if not authorization or not authorization.startswith("Bearer "):
        raise AppError(401, "companion_token_required", "需要 Companion Bearer Token。")
    credential = await session.scalar(
        select(CompanionCredential)
        .join(CompanionAccessToken, CompanionAccessToken.credential_id == CompanionCredential.id)
        .where(
            CompanionAccessToken.token_hash == _hash(authorization.removeprefix("Bearer ")),
            CompanionAccessToken.expires_at > _now(),
            CompanionCredential.expires_at > _now(),
        )
    )
    if credential is None:
        raise AppError(401, "companion_token_invalid", "Companion 凭证无效或已经过期。")
    return credential
