from __future__ import annotations

import asyncio
import contextlib
import logging
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import selectinload

from app.core.checkpoints import checkpoint_context
from app.core.config import Settings
from app.core.database import SessionFactory
from app.evaluation.ownership import goal_evaluation_allowed
from app.evaluation.workflow import WorkflowState, build_workflow
from app.models import EvaluationJob, EvaluationResult, Position
from app.providers.base import LLMProvider, ProviderFailure, Usage
from app.schemas import JobAnalysisOutput

logger = logging.getLogger(__name__)


def _elapsed_ms(start: datetime, end: datetime) -> int:
    return max(0, int((end - start).total_seconds() * 1000))


async def recover_interrupted_jobs() -> None:
    now = datetime.now(UTC)
    async with SessionFactory() as session:
        await session.execute(
            update(EvaluationJob)
            .where(EvaluationJob.status == "running")
            .values(
                status="failed",
                progress_stage="interrupted",
                error_code="worker_interrupted",
                error_summary="评估因后端重启而中断，请点击重试。",
                finished_at=now,
            )
        )
        await session.commit()


class EvaluationWorker:
    def __init__(self, settings: Settings, provider: LLMProvider) -> None:
        self.settings = settings
        self.provider = provider
        self.ready = False
        self._stop = asyncio.Event()
        self._tasks: list[asyncio.Task[None]] = []
        self._checkpointer_context: Any = None
        self.checkpointer: Any = None
        self.graph: Any = None

    async def start(self) -> None:
        self._checkpointer_context = checkpoint_context(self.settings.checkpoint_database_url)
        checkpointer = await self._checkpointer_context.__aenter__()
        self.checkpointer = checkpointer
        await checkpointer.setup()
        self.graph = build_workflow(self.provider, self.settings, checkpointer, self._before_model)
        await self._recover_interrupted()
        self._tasks = [
            asyncio.create_task(self._run(index), name=f"evaluation-worker-{index}")
            for index in range(self.settings.job_worker_concurrency)
        ]
        self.ready = True

    async def stop(self) -> None:
        self.ready = False
        self._stop.set()
        for task in self._tasks:
            task.cancel()
        for task in self._tasks:
            with contextlib.suppress(asyncio.CancelledError):
                await task
        if self._checkpointer_context is not None:
            await self._checkpointer_context.__aexit__(None, None, None)

    async def delete_threads(self, thread_ids: list[str]) -> None:
        if self.checkpointer is None:
            raise RuntimeError("工作流存储尚未就绪")
        for thread_id in thread_ids:
            await self.checkpointer.adelete_thread(thread_id)

    async def _recover_interrupted(self) -> None:
        await recover_interrupted_jobs()

    async def _claim(self) -> UUID | None:
        now = datetime.now(UTC)
        async with SessionFactory() as session:
            statement = (
                select(EvaluationJob)
                .where(EvaluationJob.status == "queued")
                .order_by(EvaluationJob.queued_at)
                .limit(1)
            )
            job = await session.scalar(statement)
            if job is None:
                return None
            if not await goal_evaluation_allowed(session, job):
                await session.execute(
                    update(EvaluationJob)
                    .where(EvaluationJob.id == job.id, EvaluationJob.status == "queued")
                    .values(
                        status="failed",
                        progress_stage="stopped",
                        error_code="goal_invalidated",
                        finished_at=now,
                        error_summary="目标已暂停或变化，本次评估未启动。",
                        estimated_cost_usd=0,
                    )
                )
                await session.commit()
                return None
            claimed = await session.execute(
                update(EvaluationJob)
                .where(EvaluationJob.id == job.id, EvaluationJob.status == "queued")
                .values(
                    status="running",
                    progress_stage="preparing",
                    started_at=now,
                    queue_ms=_elapsed_ms(job.queued_at, now),
                )
                .returning(EvaluationJob.id)
            )
            claimed_id = claimed.scalar_one_or_none()
            await session.commit()
            return claimed_id

    async def _before_model(self, state: WorkflowState) -> None:
        job_id = state.get("evaluation_job_id")
        if job_id is None:
            raise ProviderFailure("evaluation_missing", "评估任务不存在。")
        async with SessionFactory() as session:
            job = await session.get(EvaluationJob, UUID(job_id))
            if (
                job is None
                or job.status != "running"
                or not await goal_evaluation_allowed(session, job)
            ):
                raise ProviderFailure("goal_invalidated", "目标已暂停或变化，评估已停止。")
            # Release the business write lock before making a billed request.
            await session.commit()

    async def _run(self, worker_index: int) -> None:
        del worker_index
        while not self._stop.is_set():
            try:
                job_id = await self._claim()
            except OperationalError as error:
                if "locked" not in str(error.orig).lower():
                    raise
                # Only a database claim is retried, never external execution.
                await asyncio.sleep(self.settings.job_poll_interval_seconds)
                continue
            if job_id is None:
                await asyncio.sleep(self.settings.job_poll_interval_seconds)
                continue
            await self._execute(job_id)

    async def _execute(self, job_id: UUID) -> None:
        assert self.graph is not None
        try:
            async with SessionFactory() as session:
                job = await session.scalar(
                    select(EvaluationJob)
                    .options(selectinload(EvaluationJob.position))
                    .where(EvaluationJob.id == job_id)
                )
                if job is None or job.status != "running":
                    return
                if not await goal_evaluation_allowed(session, job):
                    raise ProviderFailure("goal_invalidated", "目标已暂停或变化，评估已停止。")
                jd_text = job.position.jd_text
                profile_snapshot = job.profile_snapshot
                corrections = job.input_corrections
                thread_id = job.workflow_thread_id
                max_input_tokens = job.input_token_budget or self.settings.llm_max_input_tokens
                max_output_tokens = job.output_token_budget or self.settings.llm_max_output_tokens
                max_provider_requests = (
                    job.provider_request_budget or self.settings.llm_max_provider_requests
                )
                await session.commit()
            state = cast(
                WorkflowState,
                {
                    "evaluation_job_id": str(job_id),
                    "jd_text": jd_text,
                    "profile": profile_snapshot,
                    "corrections": corrections,
                    "max_input_tokens": max_input_tokens,
                    "max_output_tokens": max_output_tokens,
                    "max_provider_requests": max_provider_requests,
                },
            )
            output = await self.graph.ainvoke(
                state,
                config={"configurable": {"thread_id": thread_id}},
            )
            await self._succeed(job_id, output)
        except ProviderFailure as error:
            await self._fail(job_id, error.code, error.summary, error.usage)
        except ValueError:
            await self._fail(job_id, "evidence_validation_failed", "模型证据无法验证，评估未保存。")
        except asyncio.CancelledError:
            raise
        except Exception as error:
            logger.exception(
                "Evaluation workflow failed unexpectedly",
                extra={"job_id": str(job_id), "error_type": type(error).__name__},
            )
            await self._fail(job_id, "workflow_failed", "评估流程发生内部错误，请重试。")

    async def _succeed(self, job_id: UUID, output: dict[str, Any]) -> None:
        finished = datetime.now(UTC)
        analysis = JobAnalysisOutput.model_validate(output["analysis"])
        scoring = output["scoring"]
        async with SessionFactory() as session:
            job = await session.get(EvaluationJob, job_id)
            if job is None or job.status != "running" or job.started_at is None:
                return
            current = await goal_evaluation_allowed(session, job)
            job.finished_at = finished
            job.execution_ms = _elapsed_ms(job.started_at, finished)
            job.retry_ms = int(output.get("retry_ms", 0))
            job.input_tokens = int(output.get("input_tokens", 0))
            job.output_tokens = int(output.get("output_tokens", 0))
            job.provider_requests = int(output.get("provider_requests", 0))
            job.estimated_cost_usd = (
                Decimal(job.input_tokens) * self.settings.llm_input_cost_per_million_usd
                + Decimal(job.output_tokens) * self.settings.llm_output_cost_per_million_usd
            ) / Decimal(1_000_000)
            if not current:
                job.status, job.progress_stage = "failed", "stopped"
                job.error_code = "goal_invalidated"
                job.error_summary = "目标已暂停或变化，已结算调用用量，未保存过期结果。"
                await session.commit()
                return
            result = EvaluationResult(
                job_id=job.id,
                parsed_job=analysis.parsed_job.model_dump(mode="json"),
                evidence_items=[row.model_dump(mode="json") for row in analysis.evidence_items],
                dimension_scores=scoring["dimension_scores"],
                total_score=Decimal(str(scoring["total_score"])),
                evidence_coverage=Decimal(str(scoring["evidence_coverage"])),
                confidence=Decimal(str(scoring["confidence"])),
                recommendation=scoring["recommendation"],
                reasons=analysis.reasons,
                hard_conflicts=scoring["hard_conflicts"],
                gaps=scoring["gaps"],
                requested_information=scoring["requested_information"],
                interview_prep=output["interview"],
                generated_at=finished,
            )
            session.add(result)
            job.status = "succeeded"
            job.progress_stage = "completed"
            position = await session.get(Position, job.position_id)
            if position is not None:
                position.latest_succeeded_job_id = job.id
                parsed = analysis.parsed_job
                position.title = (
                    str(parsed.title.value)
                    if parsed.title.status == "extracted"
                    else position.title
                )
                position.company = (
                    str(parsed.company.value)
                    if parsed.company.status == "extracted"
                    else position.company
                )
                position.location = (
                    str(parsed.location.value)
                    if parsed.location.status == "extracted"
                    else position.location
                )
            await session.commit()

    async def _fail(
        self, job_id: UUID, code: str, summary: str, usage: Usage | None = None
    ) -> None:
        finished = datetime.now(UTC)
        actual_usage = usage or Usage()
        async with SessionFactory() as session:
            job = await session.get(EvaluationJob, job_id)
            if job is None or job.status != "running":
                return
            job.status = "failed"
            job.progress_stage = "failed"
            job.error_code = code
            job.error_summary = summary[:500]
            job.finished_at = finished
            if job.started_at is not None:
                job.execution_ms = _elapsed_ms(job.started_at, finished)
            job.retry_ms = actual_usage.retry_ms
            job.input_tokens = actual_usage.input_tokens
            job.output_tokens = actual_usage.output_tokens
            job.provider_requests = actual_usage.requests
            job.estimated_cost_usd = (
                Decimal(job.input_tokens) * self.settings.llm_input_cost_per_million_usd
                + Decimal(job.output_tokens) * self.settings.llm_output_cost_per_million_usd
            ) / Decimal(1_000_000)
            await session.commit()
