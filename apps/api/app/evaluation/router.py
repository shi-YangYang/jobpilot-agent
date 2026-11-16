from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.core.database import get_session
from app.core.errors import AppError
from app.evaluation.service import (
    create_attempt,
    create_evaluation,
    get_job_with_result,
    job_read,
)
from app.models import Position
from app.schemas import EvaluationAccepted, EvaluationCreate, EvaluationJobRead

router = APIRouter(prefix="/evaluations", tags=["evaluations"])


@router.post("", response_model=EvaluationAccepted, status_code=status.HTTP_202_ACCEPTED)
async def post_evaluation(
    payload: EvaluationCreate,
    response: Response,
    idempotency_key: Annotated[str, Header(alias="Idempotency-Key", min_length=8, max_length=100)],
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> EvaluationAccepted:
    accepted = await create_evaluation(
        session, settings, jd_text=payload.jd_text, idempotency_key=idempotency_key
    )
    if accepted.deduplicated:
        response.headers["Idempotent-Replayed"] = "true"
    return accepted


@router.get("/{job_id}", response_model=EvaluationJobRead)
async def get_evaluation(
    job_id: UUID, session: AsyncSession = Depends(get_session)
) -> EvaluationJobRead:
    job = await get_job_with_result(session, job_id)
    if job is None:
        raise AppError(404, "evaluation_not_found", "未找到该评估任务。")
    return job_read(job)


@router.post("/{job_id}/retry", response_model=EvaluationAccepted, status_code=202)
async def retry_evaluation(
    job_id: UUID,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> EvaluationAccepted:
    job = await get_job_with_result(session, job_id)
    if job is None:
        raise AppError(404, "evaluation_not_found", "未找到该评估任务。")
    if job.status != "failed":
        raise AppError(409, "evaluation_not_retryable", "只有失败的评估任务可以重试。")
    position = await session.get(Position, job.position_id)
    if position is None:
        raise AppError(404, "position_not_found", "岗位记录已不存在。")
    return await create_attempt(
        session,
        settings,
        position=position,
        profile_snapshot=job.profile_snapshot,
        corrections=job.input_corrections,
        previous_job_id=job.id,
    )
