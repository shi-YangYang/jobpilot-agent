from __future__ import annotations

from decimal import Decimal

from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.errors import AppError
from app.models import UserProfile
from app.schemas import ProfileRead, ProfileWrite

router = APIRouter(prefix="/profile", tags=["profile"])


def _read(profile: UserProfile) -> ProfileRead:
    return ProfileRead.model_validate(profile)


@router.get("", response_model=ProfileRead)
async def get_profile(session: AsyncSession = Depends(get_session)) -> ProfileRead:
    profile = await session.scalar(select(UserProfile).where(UserProfile.singleton_key == "local"))
    if profile is None:
        raise AppError(status.HTTP_404_NOT_FOUND, "profile_not_found", "尚未创建用户画像。")
    return _read(profile)


@router.put("", response_model=ProfileRead)
async def put_profile(
    payload: ProfileWrite, session: AsyncSession = Depends(get_session)
) -> ProfileRead:
    profile = await session.scalar(select(UserProfile).where(UserProfile.singleton_key == "local"))
    data = payload.model_dump(mode="json")
    if profile is None:
        profile = UserProfile(singleton_key="local")
        session.add(profile)
    else:
        profile.version += 1
    profile.target_roles = data["target_roles"]
    profile.skills = data["skills"]
    profile.total_years = (
        Decimal(str(payload.total_years)) if payload.total_years is not None else None
    )
    profile.projects = data["projects"]
    profile.education = data["education"]
    profile.preferences = data["preferences"]
    profile.field_sources = data["field_sources"]
    await session.commit()
    await session.refresh(profile)
    return _read(profile)
