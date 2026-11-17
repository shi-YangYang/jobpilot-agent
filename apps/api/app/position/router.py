from __future__ import annotations

import json
import re
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import Settings, get_settings
from app.core.database import get_session
from app.core.errors import AppError
from app.evaluation.service import (
    corrections_for_position,
    create_attempt,
    job_read,
    load_profile,
    profile_snapshot,
)
from app.models import EvaluationJob, EvaluationResult, Position, PositionCorrection
from app.position.stages import ARCHIVED, Scope, Stage, classification, filters
from app.schemas import (
    ArchiveRequest,
    CorrectionCreate,
    CorrectionRead,
    EvaluationAccepted,
    ParsedJob,
    PositionDetail,
    PositionList,
    PositionSummary,
    TrackingPatch,
)

router = APIRouter(prefix="/positions", tags=["positions"])
_EVIDENCE_STATUS_TARGET = re.compile(r"^evidence_items\.(\d+)\.status$")
_PARSED_JOB_FIELDS = frozenset(ParsedJob.model_fields)


def _summary(position: Position) -> PositionSummary:
    summary = PositionSummary.model_validate(position)
    summary.list_scope, summary.application_stage = classification(position.application_status)
    return summary


@router.get("", response_model=PositionList)
async def list_positions(
    application_status: str | None = None,
    scope: Scope | None = None,
    stage: Stage | None = None,
    query: str | None = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
    session: AsyncSession = Depends(get_session),
) -> PositionList:
    condition = Position.application_status == application_status if application_status else None
    conditions = filters(scope, stage, query)
    statement = (
        select(Position, EvaluationResult)
        .outerjoin(EvaluationResult, EvaluationResult.job_id == Position.latest_succeeded_job_id)
        .where(*conditions)
    )
    count_query = select(func.count(Position.id)).where(*conditions)
    if condition is not None:
        statement = statement.where(condition)
        count_query = count_query.where(condition)
    positions = (
        await session.execute(
            statement.order_by(Position.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()
    total = int((await session.scalar(count_query)) or 0)
    summaries: list[PositionSummary] = []
    for position, result in positions:
        summary = _summary(position)
        if result:
            summary.latest_score = float(result.total_score)
            summary.recommendation = result.recommendation
        summaries.append(summary)
    return PositionList(
        items=summaries,
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/{position_id}", response_model=PositionDetail)
async def get_position(
    position_id: UUID, session: AsyncSession = Depends(get_session)
) -> PositionDetail:
    position = await session.scalar(
        select(Position)
        .options(
            selectinload(Position.jobs).selectinload(EvaluationJob.result),
            selectinload(Position.corrections),
        )
        .where(Position.id == position_id)
    )
    if position is None:
        raise AppError(404, "position_not_found", "未找到该岗位记录。")
    return PositionDetail(
        **_summary(position).model_dump(),
        jd_text=position.jd_text,
        last_contact_at=position.last_contact_at,
        jobs=[
            job_read(job)
            for job in sorted(position.jobs, key=lambda item: item.queued_at, reverse=True)
        ],
        corrections=[CorrectionRead.model_validate(row) for row in position.corrections],
    )


@router.patch("/{position_id}/tracking", response_model=PositionSummary)
async def patch_tracking(
    position_id: UUID,
    payload: TrackingPatch,
    session: AsyncSession = Depends(get_session),
) -> PositionSummary:
    position = await session.get(Position, position_id)
    if position is None:
        raise AppError(404, "position_not_found", "未找到该岗位记录。")
    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        raise AppError(422, "tracking_empty", "请至少提交一个需要更新的跟踪字段。")
    if "application_status" in changes:
        if changes["application_status"] is None:
            raise AppError(422, "status_required", "请选择投递阶段。")
        if position.application_status in ARCHIVED:
            raise AppError(409, "restore_required", "请先恢复归档岗位。")
        if changes["application_status"] in ARCHIVED:
            position.archived_from_status = position.application_status
    for field, value in changes.items():
        setattr(position, field, value)
    await session.commit()
    await session.refresh(position)
    return _summary(position)


@router.post("/{position_id}/archive", response_model=PositionSummary)
async def archive_position(position_id: UUID, session: AsyncSession = Depends(get_session)):
    position = await session.get(Position, position_id)
    if position is None:
        raise AppError(404, "position_not_found", "未找到该岗位记录。")
    if position.application_status not in ARCHIVED:
        position.archived_from_status = position.application_status
        position.application_status = "withdrawn"
        await session.commit()
        await session.refresh(position)
    return _summary(position)


@router.post("/{position_id}/restore", response_model=PositionSummary)
async def restore_position(
    position_id: UUID, payload: ArchiveRequest, session: AsyncSession = Depends(get_session)
):
    position = await session.get(Position, position_id)
    if position is None:
        raise AppError(404, "position_not_found", "未找到该岗位记录。")
    if position.application_status not in ARCHIVED:
        raise AppError(409, "not_archived", "该岗位未归档。")
    destination = position.archived_from_status or payload.restore_to
    if not destination:
        raise AppError(422, "restore_selection_required", "历史进度未知，请选择收藏或投递阶段。")
    position.application_status = destination
    position.archived_from_status = None
    await session.commit()
    await session.refresh(position)
    return _summary(position)


@router.post("/{position_id}/corrections", response_model=CorrectionRead, status_code=201)
async def create_correction(
    position_id: UUID,
    payload: CorrectionCreate,
    session: AsyncSession = Depends(get_session),
) -> CorrectionRead:
    position = await session.get(Position, position_id)
    if position is None:
        raise AppError(404, "position_not_found", "未找到该岗位记录。")
    source = await session.get(EvaluationJob, payload.source_job_id)
    if source is None or source.position_id != position.id or source.status != "succeeded":
        raise AppError(422, "correction_source_invalid", "修正必须引用该岗位的成功评估。")
    if payload.target_path.startswith("parsed_job."):
        parsed_field = payload.target_path.removeprefix("parsed_job.")
        if parsed_field not in _PARSED_JOB_FIELDS:
            raise AppError(422, "correction_path_invalid", "只能修正允许的岗位字段。")
        if payload.corrected_value is not None:
            quote = (
                payload.corrected_value
                if isinstance(payload.corrected_value, str)
                else json.dumps(
                    payload.corrected_value,
                    ensure_ascii=False,
                    sort_keys=True,
                    default=str,
                )
            )
            if not quote or len(quote) > 500:
                raise AppError(
                    422,
                    "correction_value_invalid",
                    "岗位字段修正值必须能保存为不超过 500 字的证据。",
                )
    else:
        match = _EVIDENCE_STATUS_TARGET.fullmatch(payload.target_path)
        if match is None:
            raise AppError(422, "correction_path_invalid", "只能修正允许的单项匹配状态。")
        source_result = await session.get(EvaluationResult, source.id)
        item_index = int(match.group(1))
        if source_result is None or item_index >= len(source_result.evidence_items):
            raise AppError(422, "correction_path_invalid", "修正引用的匹配项不存在。")
        if payload.corrected_value not in {"matched", "missing", "conflict", "unknown"}:
            raise AppError(
                422,
                "correction_value_invalid",
                "匹配状态只能修正为 matched、missing、conflict 或 unknown。",
            )
    correction = PositionCorrection(position_id=position.id, **payload.model_dump())
    session.add(correction)
    await session.commit()
    await session.refresh(correction)
    return CorrectionRead.model_validate(correction)


@router.post("/{position_id}/evaluations", response_model=EvaluationAccepted, status_code=202)
async def reevaluate_position(
    position_id: UUID,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> EvaluationAccepted:
    position = await session.get(Position, position_id)
    if position is None:
        raise AppError(404, "position_not_found", "未找到该岗位记录。")
    active = await session.scalar(
        select(EvaluationJob).where(
            EvaluationJob.position_id == position_id,
            EvaluationJob.status.in_(["queued", "running"]),
        )
    )
    if active is not None:
        raise AppError(409, "evaluation_in_progress", "该岗位已有正在进行的评估。")
    profile = await load_profile(session)
    corrections = await corrections_for_position(session, position.id)
    return await create_attempt(
        session,
        settings,
        position=position,
        profile_snapshot=profile_snapshot(profile),
        corrections=corrections,
        previous_job_id=position.latest_succeeded_job_id,
    )


@router.delete("/{position_id}", status_code=204)
async def delete_position(
    position_id: UUID,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> Response:
    position = await session.scalar(
        select(Position).options(selectinload(Position.jobs)).where(Position.id == position_id)
    )
    if position is None:
        raise AppError(404, "position_not_found", "未找到该岗位记录。")
    if any(job.status in {"queued", "running"} for job in position.jobs):
        raise AppError(409, "position_busy", "岗位仍有进行中的评估，暂时不能删除。")
    worker = request.app.state.worker
    try:
        await worker.delete_threads([job.workflow_thread_id for job in position.jobs])
    except Exception as exc:
        raise AppError(
            409, "checkpoint_delete_failed", "工作流记录清理失败，岗位未删除。", retryable=True
        ) from exc
    await session.delete(position)
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
