from __future__ import annotations

import re
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import Settings
from app.core.errors import AppError
from app.models import EvaluationJob, Position, PositionCorrection, UserProfile
from app.schemas import (
    DimensionScore,
    EvaluationAccepted,
    EvaluationJobRead,
    EvaluationResultRead,
    EvidenceItem,
    InterviewQuestion,
    ParsedJob,
    ProfileRead,
)


def validate_jd_length(jd_text: str, settings: Settings) -> None:
    if len(jd_text) < settings.min_jd_characters:
        raise AppError(422, "jd_too_short", "JD 内容过短，请粘贴包含职责和要求的完整职位描述。")
    if len(jd_text) > settings.max_jd_characters:
        raise AppError(
            422,
            "jd_too_long",
            f"JD 最多允许 {settings.max_jd_characters} 个字符，请在保留完整要求后缩短内容。",
        )


def validate_jd(jd_text: str, settings: Settings) -> None:
    validate_jd_length(jd_text, settings)
    signals = re.findall(
        r"岗位|职位|职责|要求|技能|经验|负责|任职|role|responsibilit|requirement|experience",
        jd_text,
        flags=re.IGNORECASE,
    )
    if len(signals) < 2:
        raise AppError(422, "jd_invalid", "输入看起来不像完整 JD，请补充岗位职责和任职要求。")


def profile_snapshot(profile: UserProfile) -> dict[str, Any]:
    return ProfileRead.model_validate(profile).model_dump(mode="json")


def result_read(job: EvaluationJob) -> EvaluationResultRead | None:
    if job.status != "succeeded" or job.result is None:
        return None
    result = job.result
    return EvaluationResultRead(
        parsed_job=ParsedJob.model_validate(result.parsed_job),
        evidence_items=[EvidenceItem.model_validate(item) for item in result.evidence_items],
        dimension_scores=[DimensionScore.model_validate(item) for item in result.dimension_scores],
        total_score=result.total_score,
        evidence_coverage=result.evidence_coverage,
        confidence=result.confidence,
        recommendation=result.recommendation,  # type: ignore[arg-type]
        reasons=[
            reason
            for reason in result.reasons
            if not (job.provider == "fake" and reason == "Fake Provider 生成的可复现分析")
        ],
        hard_conflicts=result.hard_conflicts,
        gaps=result.gaps,
        requested_information=result.requested_information,
        interview_prep=[InterviewQuestion.model_validate(item) for item in result.interview_prep],
        generated_at=result.generated_at,
        scoring_version=job.scoring_version,
    )


def job_read(job: EvaluationJob) -> EvaluationJobRead:
    return EvaluationJobRead(
        id=job.id,
        position_id=job.position_id,
        previous_job_id=job.previous_job_id,
        status=job.status,  # type: ignore[arg-type]
        progress_stage=job.progress_stage,
        queued_at=job.queued_at,
        started_at=job.started_at,
        finished_at=job.finished_at,
        queue_ms=job.queue_ms,
        execution_ms=job.execution_ms,
        retry_ms=job.retry_ms,
        error_code=job.error_code,
        error_summary=job.error_summary,
        prompt_version=job.prompt_version,
        scoring_version=job.scoring_version,
        provider=job.provider,
        model=job.model,
        input_tokens=job.input_tokens,
        output_tokens=job.output_tokens,
        provider_requests=job.provider_requests,
        estimated_cost_usd=job.estimated_cost_usd,
        result=result_read(job),
    )


async def load_profile(session: AsyncSession) -> UserProfile:
    profile = await session.scalar(select(UserProfile).where(UserProfile.singleton_key == "local"))
    if profile is None:
        raise AppError(409, "profile_required", "请先创建用户画像，再分析岗位。")
    return profile


async def create_evaluation(
    session: AsyncSession,
    settings: Settings,
    *,
    jd_text: str,
    idempotency_key: str,
) -> EvaluationAccepted:
    validate_jd(jd_text, settings)
    existing = await session.scalar(
        select(EvaluationJob).where(EvaluationJob.idempotency_key == idempotency_key)
    )
    if existing is not None:
        return EvaluationAccepted(
            job_id=existing.id,
            position_id=existing.position_id,
            status=existing.status,  # type: ignore[arg-type]
            deduplicated=True,
        )
    profile = await load_profile(session)
    position = Position(jd_text=jd_text, application_status="saved")
    session.add(position)
    await session.flush()
    job_id = uuid4()
    job = EvaluationJob(
        id=job_id,
        position_id=position.id,
        idempotency_key=idempotency_key,
        status="queued",
        profile_snapshot=profile_snapshot(profile),
        input_corrections=[],
        workflow_thread_id=str(job_id),
        progress_stage="queued",
        prompt_version=settings.prompt_version,
        scoring_version=settings.scoring_version,
        provider=settings.llm_provider,
        model="jobpilot-fake-v0.1" if settings.llm_provider == "fake" else settings.llm_model,
    )
    session.add(job)
    await session.commit()
    return EvaluationAccepted(job_id=job.id, position_id=position.id, status="queued")


async def create_attempt(
    session: AsyncSession,
    settings: Settings,
    *,
    position: Position,
    profile_snapshot: dict[str, Any],
    corrections: list[dict[str, Any]],
    previous_job_id: UUID | None,
) -> EvaluationAccepted:
    job_id = uuid4()
    job = EvaluationJob(
        id=job_id,
        position_id=position.id,
        previous_job_id=previous_job_id,
        idempotency_key=str(uuid4()),
        status="queued",
        profile_snapshot=profile_snapshot,
        input_corrections=corrections,
        workflow_thread_id=str(job_id),
        progress_stage="queued",
        prompt_version=settings.prompt_version,
        scoring_version=settings.scoring_version,
        provider=settings.llm_provider,
        model="jobpilot-fake-v0.1" if settings.llm_provider == "fake" else settings.llm_model,
    )
    session.add(job)
    await session.commit()
    return EvaluationAccepted(job_id=job.id, position_id=position.id, status="queued")


async def corrections_for_position(
    session: AsyncSession, position_id: UUID
) -> list[dict[str, Any]]:
    rows = (
        await session.scalars(
            select(PositionCorrection)
            .where(PositionCorrection.position_id == position_id)
            .order_by(PositionCorrection.created_at)
        )
    ).all()
    return [
        {
            "target_path": row.target_path,
            "original_value": row.original_value,
            "corrected_value": row.corrected_value,
            "source_type": "correction",
        }
        for row in rows
    ]


async def get_job_with_result(session: AsyncSession, job_id: UUID) -> EvaluationJob | None:
    return await session.scalar(
        select(EvaluationJob)
        .options(selectinload(EvaluationJob.result))
        .where(EvaluationJob.id == job_id)
    )
