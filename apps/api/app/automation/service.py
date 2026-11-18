from __future__ import annotations

import hashlib
import json
import re
from datetime import UTC, datetime, time, timedelta
from decimal import Decimal
from typing import Any, cast
from urllib.parse import urlsplit
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import and_, case, delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.automation.crypto import EncryptionService
from app.automation.schemas import (
    ActionRead,
    ActionRequest,
    ApprovalRead,
    AutomationRunCreate,
    AutomationRunRead,
    AutomationSettingsRead,
    AutomationSettingsWrite,
    CalendarEventRead,
    ClaimReference,
    ConversationMessageRead,
    ConversationRead,
    InboundIntent,
    InterviewCandidate,
    MessageTemplateRead,
    MessageTemplateWrite,
    NotificationRead,
    PersonalizedOutreach,
    SearchTaskRead,
    SearchTaskWrite,
)
from app.core.config import Settings
from app.core.errors import AppError
from app.evaluation.service import profile_snapshot, validate_jd
from app.models import (
    ApprovalItem,
    AutomationAction,
    AutomationLLMUsage,
    AutomationRun,
    AutomationSettings,
    CalendarEvent,
    ConnectorStatus,
    Conversation,
    ConversationMessage,
    EvaluationJob,
    EvaluationResult,
    JobVersion,
    MessageTemplate,
    Notification,
    PlatformPosition,
    Position,
    SearchTask,
    UserProfile,
)
from app.providers.base import LLMProvider, ProviderFailure, Usage

RISK_ACK_VERSION = "boss-risk-v2026.08"
CONNECTOR_VERSION = "boss-web-v2026.08"
HIGH_RISK_ACTIONS = {
    "send_attachment",
    "confirm_interview",
    "change_interview",
    "cancel_interview",
    "reject",
    "offer",
    "onboarding",
}
CONTACT_ACTIONS = {"send_outreach", "send_reply", "send_follow_up"}
LOW_RISK_INTENTS = {
    "greeting",
    "received",
    "request_jd",
    "location",
    "tech_stack",
    "recruiting_process",
}
HIGH_RISK_INTENTS = {
    "salary",
    "interview",
    "offer",
    "rejection",
    "onboarding",
    "personal_information",
    "attachment",
    "departure_reason",
    "non_compete",
    "scam",
    "unknown",
}
SENSITIVE_MESSAGE_PATTERNS = (
    re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)"),
    re.compile(r"(?:微信|wechat|手机号|电话|住址|身份证|简历|作品集|附件)", re.IGNORECASE),
)


def now_utc() -> datetime:
    return datetime.now(UTC)


def local_day_bounds(
    timezone: str, current: datetime | None = None
) -> tuple[datetime, datetime, str]:
    zone = ZoneInfo(timezone)
    local = (current or now_utc()).astimezone(zone)
    start_local = datetime.combine(local.date(), time.min, tzinfo=zone)
    end_local = start_local + timedelta(days=1)
    return start_local.astimezone(UTC), end_local.astimezone(UTC), local.date().isoformat()


async def get_or_create_settings(session: AsyncSession) -> AutomationSettings:
    row = await session.scalar(
        select(AutomationSettings).where(AutomationSettings.singleton_key == "local")
    )
    if row is None:
        row = AutomationSettings(singleton_key="local")
        session.add(row)
        await session.flush()
    connector = await session.scalar(
        select(ConnectorStatus).where(ConnectorStatus.connector == "boss")
    )
    if connector is None:
        session.add(
            ConnectorStatus(
                connector="boss",
                version=CONNECTOR_VERSION,
                state="disabled",
            )
        )
    return row


async def validate_desktop_encryption_key(session: AsyncSession, settings: Settings) -> None:
    crypto = EncryptionService.from_settings(settings)
    row = await get_or_create_settings(session)
    fingerprint = crypto.identifier_hmac("desktop-runtime-encryption-key-v1")
    if row.encryption_key_fingerprint is not None:
        if row.encryption_key_fingerprint != fingerprint:
            raise AppError(
                503,
                "automation_key_mismatch",
                "当前加密密钥与既有数据不匹配；已停止启动以保护历史数据。",
            )
        await session.commit()
        return
    probes: list[tuple[Any, str, str, str, int]] = []
    job_version = await session.scalar(select(JobVersion).limit(1))
    if job_version is not None:
        probes.append(
            (
                job_version.id,
                job_version.ciphertext,
                job_version.nonce,
                "jd",
                job_version.key_version,
            )
        )
    platform_position = await session.scalar(select(PlatformPosition).limit(1))
    if platform_position is not None:
        probes.append(
            (
                platform_position.id,
                platform_position.encrypted_external_id,
                platform_position.external_id_nonce,
                "external_id",
                platform_position.key_version,
            )
        )
    conversation = await session.scalar(select(Conversation).limit(1))
    if conversation is not None:
        probes.append(
            (
                conversation.id,
                conversation.encrypted_thread_id,
                conversation.thread_nonce,
                "thread_id",
                conversation.key_version,
            )
        )
    message = await session.scalar(select(ConversationMessage).limit(1))
    if message is not None:
        probes.append((message.id, message.ciphertext, message.nonce, "body", message.key_version))
    action = await session.scalar(select(AutomationAction).limit(1))
    if action is not None:
        probes.append(
            (
                action.id,
                action.payload_ciphertext,
                action.payload_nonce,
                "payload",
                action.key_version,
            )
        )
    approval = await session.scalar(select(ApprovalItem).limit(1))
    if approval is not None:
        probes.append(
            (
                approval.id,
                approval.summary_ciphertext,
                approval.summary_nonce,
                "summary",
                approval.key_version,
            )
        )
    calendar = await session.scalar(select(CalendarEvent).limit(1))
    if calendar is not None:
        probes.append(
            (
                calendar.id,
                calendar.details_ciphertext,
                calendar.nonce,
                "details",
                calendar.key_version,
            )
        )
    try:
        for record_id, ciphertext, nonce, field, key_version in probes:
            crypto.decrypt(
                ciphertext,
                nonce,
                record_id=record_id,
                field=field,
                key_version=key_version,
            )
    except AppError as error:
        raise AppError(
            503,
            "automation_key_mismatch",
            "当前加密密钥与既有数据不匹配；已停止启动以保护历史数据。",
        ) from error
    row.encryption_key_fingerprint = fingerprint
    await session.commit()


async def readiness(
    session: AsyncSession, settings: Settings, row: AutomationSettings | None = None
) -> tuple[bool, list[str]]:
    row = row or await get_or_create_settings(session)
    missing: list[str] = []
    if not settings.automation_available:
        missing.append("automation_master_key")
    if not settings.boss_connector_compatible:
        missing.append("connector_compatible")
    if row.risk_ack_at is None or row.risk_ack_version != RISK_ACK_VERSION:
        missing.append("risk_acknowledgement")
    if not row.window_start or not row.window_end:
        missing.append("allowed_window")
    enabled_searches = await session.scalar(
        select(func.count(SearchTask.id)).where(SearchTask.enabled.is_(True))
    )
    if not enabled_searches:
        missing.append("enabled_search_task")
    approved_templates = await session.scalar(
        select(func.count(MessageTemplate.id)).where(
            MessageTemplate.kind == "outreach",
            MessageTemplate.enabled.is_(True),
            MessageTemplate.approved_at.is_not(None),
        )
    )
    if not approved_templates:
        missing.append("approved_outreach_template")
    connector = await session.scalar(
        select(ConnectorStatus).where(ConnectorStatus.connector == "boss")
    )
    if (
        connector is not None
        and connector.state == "incompatible"
        and "connector_compatible" not in missing
    ):
        missing.append("connector_compatible")
    return not missing, missing


async def settings_read(
    session: AsyncSession, settings: Settings, row: AutomationSettings | None = None
) -> AutomationSettingsRead:
    row = row or await get_or_create_settings(session)
    configured, _ = await readiness(session, settings, row)
    return AutomationSettingsRead(
        id=row.id,
        risk_acknowledged=row.risk_ack_at is not None,
        risk_ack_at=row.risk_ack_at,
        risk_ack_version=row.risk_ack_version,
        enabled=row.enabled,
        emergency_stopped=row.emergency_stopped,
        timezone=row.timezone,
        window_start=row.window_start,
        window_end=row.window_end,
        minimum_score=row.minimum_score,
        minimum_coverage=row.minimum_coverage,
        daily_evaluation_limit=row.daily_evaluation_limit,
        daily_contact_limit=row.daily_contact_limit,
        daily_provider_request_limit=row.daily_provider_request_limit,
        daily_token_limit=row.daily_token_limit,
        daily_cost_limit_usd=row.daily_cost_limit_usd,
        run_page_limit=row.run_page_limit,
        run_job_limit=row.run_job_limit,
        run_action_limit=row.run_action_limit,
        run_duration_seconds=row.run_duration_seconds,
        policy_version=row.policy_version,
        automation_available=settings.automation_available,
        configured=configured,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


async def lock_automation_settings(session: AsyncSession) -> AutomationSettings | None:
    return await session.scalar(
        select(AutomationSettings)
        .where(AutomationSettings.singleton_key == "local")
        .with_for_update()
        .execution_options(populate_existing=True)
    )


async def _has_pending_unknown_result(session: AsyncSession) -> bool:
    return bool(
        await session.scalar(
            select(ApprovalItem.id)
            .where(ApprovalItem.kind == "unknown_action_result", ApprovalItem.status == "pending")
            .limit(1)
        )
    )


async def require_unknown_results_reviewed(session: AsyncSession) -> None:
    if await _has_pending_unknown_result(session):
        raise AppError(
            409, "unknown_result_pending", "请先到消息中核对结果未知的动作，再开始新运行。"
        )


async def _settle_emergency_stop(session: AsyncSession, settings: Settings) -> None:
    """Caller holds the settings lock; preserve terminal history and never replay actions."""
    finished_at = now_utc()
    await session.execute(
        update(AutomationAction)
        .where(AutomationAction.status == "planned")
        .values(
            status="cancelled",
            result_code="emergency_stop",
            safe_error="动作已被紧急停止阻止。",
            finished_at=finished_at,
        )
    )
    actions = (
        await session.scalars(
            select(AutomationAction)
            .where(
                or_(
                    AutomationAction.status == "executing",
                    and_(
                        AutomationAction.status == "unknown",
                        AutomationAction.result_code == "stopped_after_start",
                    ),
                )
            )
            .with_for_update()
        )
    ).all()
    for action in actions:
        if action.status == "executing":
            action.status = "unknown"
            action.result_code = "stopped_after_start"
            action.safe_error = "动作开始后触发紧急停止，平台结果需要人工确认。"
            action.finished_at = finished_at
            action.lease_owner = None
            action.lease_expires_at = None
        # A previous decision remains final, including after upgrade/repeated stops.
        existing = await session.scalar(
            select(ApprovalItem.id)
            .where(
                ApprovalItem.kind == "unknown_action_result",
                ApprovalItem.related_action_id == action.id,
            )
            .limit(1)
        )
        if existing is None:
            await create_approval(
                session,
                EncryptionService.from_settings(settings),
                kind="unknown_action_result",
                source="emergency_stop",
                summary="紧急停止时动作结果未知，禁止自动重试，请到 BOSS 人工核对。",
                payload={"action_id": str(action.id), "result_code": action.result_code},
                position_id=action.position_id,
                related_action_id=action.id,
            )
    runs = (
        await session.scalars(
            select(AutomationRun)
            .where(AutomationRun.status.in_(("planned", "running")))
            .with_for_update()
        )
    ).all()
    for run in runs:
        unknown = await session.scalar(
            select(AutomationAction.id)
            .where(
                AutomationAction.run_id == run.id,
                AutomationAction.status == "unknown",
            )
            .limit(1)
        )
        run.status = "unknown" if unknown is not None else "stopped"
        run.stop_reason = "emergency_stop"
        run.finished_at = finished_at


async def update_settings(
    session: AsyncSession, settings: Settings, payload: AutomationSettingsWrite
) -> AutomationSettingsRead:
    row = await lock_automation_settings(session)
    if row is None:
        row = await get_or_create_settings(session)
    values = payload.model_dump(exclude={"risk_acknowledged"})
    for name, value in values.items():
        setattr(row, name, value)
    if payload.risk_acknowledged:
        if row.risk_ack_version != RISK_ACK_VERSION:
            row.risk_ack_at = now_utc()
            row.risk_ack_version = RISK_ACK_VERSION
    else:
        row.risk_ack_at = None
        row.risk_ack_version = None
        row.enabled = False
    row.policy_version += 1
    result = await settings_read(session, settings, row)
    await session.commit()
    return result


async def set_connector_enabled(
    session: AsyncSession, settings: Settings, enabled: bool
) -> AutomationSettingsRead:
    row = await session.scalar(
        select(AutomationSettings)
        .where(AutomationSettings.singleton_key == "local")
        .with_for_update()
    )
    if row is None:
        row = await get_or_create_settings(session)
    if row.emergency_stopped:
        await _settle_emergency_stop(session, settings)
    if enabled:
        await require_unknown_results_reviewed(session)
        configured, _missing = await readiness(session, settings, row)
        if not configured:
            raise AppError(
                409,
                "automation_not_configured",
                "启用前必须完成风险确认、搜索任务、时段、预算和消息模板配置。",
                field_errors=[],
            )
        row.emergency_stopped = False
    row.enabled = enabled
    connector = await session.scalar(
        select(ConnectorStatus).where(ConnectorStatus.connector == "boss")
    )
    if connector is not None:
        connector.state = "ready" if enabled else "disabled"
        connector.risk_ack_version = row.risk_ack_version
    row.policy_version += 1
    result = await settings_read(session, settings, row)
    await session.commit()
    return result


async def emergency_stop(
    session: AsyncSession, settings: Settings, stopped: bool
) -> AutomationSettingsRead:
    row = await session.scalar(
        select(AutomationSettings)
        .where(AutomationSettings.singleton_key == "local")
        .with_for_update()
    )
    if row is None:
        row = await get_or_create_settings(session)
    row.emergency_stopped = stopped
    if stopped:
        row.enabled = False
        await _settle_emergency_stop(session, settings)
        await safe_notification(
            session,
            type_="automation_stopped",
            summary="自动化已紧急停止；未开始动作已取消。",
            dedupe_key=f"emergency-stop:{now_utc().strftime('%Y%m%d%H%M')}",
        )
    row.policy_version += 1
    result = await settings_read(session, settings, row)
    await session.commit()
    return result


def search_task_read(row: SearchTask) -> SearchTaskRead:
    return SearchTaskRead.model_validate(row)


async def create_search_task(session: AsyncSession, payload: SearchTaskWrite) -> SearchTaskRead:
    row = SearchTask(**payload.model_dump())
    session.add(row)
    await session.commit()
    return search_task_read(row)


async def update_search_task(
    session: AsyncSession, task_id: UUID, payload: SearchTaskWrite
) -> SearchTaskRead:
    row = await session.get(SearchTask, task_id)
    if row is None:
        raise AppError(404, "search_task_not_found", "未找到该搜索任务。")
    for name, value in payload.model_dump().items():
        setattr(row, name, value)
    row.version += 1
    if not payload.enabled:
        await cancel_task_pending_actions(session, task_id)
    await session.commit()
    return search_task_read(row)


async def delete_search_task(session: AsyncSession, task_id: UUID) -> None:
    row = await session.get(SearchTask, task_id)
    if row is None:
        raise AppError(404, "search_task_not_found", "未找到该搜索任务。")
    await cancel_task_pending_actions(session, task_id)
    await session.delete(row)
    await session.commit()


async def cancel_task_pending_actions(session: AsyncSession, task_id: UUID) -> None:
    position_ids = select(PlatformPosition.position_id).where(
        PlatformPosition.source_task_ids.contains([str(task_id)])
    )
    run_ids = select(AutomationRun.id).where(AutomationRun.search_task_id == task_id)
    await session.execute(
        update(AutomationAction)
        .where(
            AutomationAction.status == "planned",
            or_(
                AutomationAction.run_id.in_(run_ids),
                and_(
                    AutomationAction.kind == "send_follow_up",
                    AutomationAction.position_id.in_(position_ids),
                ),
            ),
        )
        .values(
            status="cancelled",
            result_code="search_task_disabled",
            safe_error="搜索任务已停用，未执行动作已取消。",
            finished_at=now_utc(),
        )
    )


def template_read(row: MessageTemplate) -> MessageTemplateRead:
    return MessageTemplateRead(
        id=row.id,
        kind=row.kind,  # type: ignore[arg-type]
        name=row.name,
        body=row.body,
        tone=row.tone,
        forbidden_terms=row.forbidden_terms,
        approved=row.approved_at is not None,
        approved_at=row.approved_at,
        enabled=row.enabled,
        version=row.version,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


async def create_template(
    session: AsyncSession, payload: MessageTemplateWrite
) -> MessageTemplateRead:
    row = MessageTemplate(
        **payload.model_dump(exclude={"approved"}),
        approved_at=now_utc() if payload.approved else None,
    )
    session.add(row)
    await session.commit()
    return template_read(row)


async def update_template(
    session: AsyncSession, template_id: UUID, payload: MessageTemplateWrite
) -> MessageTemplateRead:
    row = await session.get(MessageTemplate, template_id)
    if row is None:
        raise AppError(404, "template_not_found", "未找到该消息模板。")
    changed_content = row.body != payload.body or row.tone != payload.tone
    for name, value in payload.model_dump(exclude={"approved"}).items():
        setattr(row, name, value)
    row.approved_at = now_utc() if payload.approved else None
    if changed_content:
        row.version += 1
    await session.commit()
    return template_read(row)


def policy_snapshot(row: AutomationSettings) -> dict[str, Any]:
    return {
        "version": row.policy_version,
        "timezone": row.timezone,
        "window_start": row.window_start,
        "window_end": row.window_end,
        "minimum_score": str(row.minimum_score),
        "minimum_coverage": str(row.minimum_coverage),
        "daily_evaluation_limit": row.daily_evaluation_limit,
        "daily_contact_limit": row.daily_contact_limit,
        "daily_provider_request_limit": row.daily_provider_request_limit,
        "daily_token_limit": row.daily_token_limit,
        "daily_cost_limit_usd": str(row.daily_cost_limit_usd),
        "run_page_limit": row.run_page_limit,
        "run_job_limit": row.run_job_limit,
        "run_action_limit": row.run_action_limit,
        "run_duration_seconds": row.run_duration_seconds,
        "risk_ack_version": row.risk_ack_version,
    }


def budget_snapshot(row: AutomationSettings) -> dict[str, Any]:
    return {
        "pages": row.run_page_limit,
        "jobs": row.run_job_limit,
        "actions": row.run_action_limit,
        "duration_seconds": row.run_duration_seconds,
        "provider_requests": row.daily_provider_request_limit,
        "tokens": row.daily_token_limit,
        "cost_usd": str(row.daily_cost_limit_usd),
    }


async def create_run(
    session: AsyncSession, settings: Settings, payload: AutomationRunCreate
) -> AutomationRunRead:
    row = await session.scalar(
        select(AutomationSettings)
        .where(AutomationSettings.singleton_key == "local")
        .with_for_update()
    )
    if row is None or not row.enabled or row.emergency_stopped:
        raise AppError(409, "automation_disabled", "自动化未启用或已经停止。")
    await require_unknown_results_reviewed(session)
    if not within_window(row):
        raise AppError(409, "outside_allowed_window", "当前不在用户允许的自动化时段内。")
    configured, _ = await readiness(session, settings, row)
    if not configured:
        raise AppError(409, "automation_not_configured", "自动化配置不完整。")
    task = await session.scalar(
        select(SearchTask).where(SearchTask.id == payload.search_task_id).with_for_update()
    )
    if task is None or not task.enabled:
        raise AppError(409, "search_task_disabled", "搜索任务不存在或未启用。")
    active = await session.scalar(
        select(AutomationRun).where(
            AutomationRun.search_task_id == task.id,
            AutomationRun.status.in_(("planned", "running")),
        )
    )
    if active is not None:
        raise AppError(409, "search_task_running", "同一搜索任务不得并发运行。")
    _, _, bucket = local_day_bounds(row.timezone)
    if payload.kind == "scheduled":
        scheduled = await session.scalar(
            select(AutomationRun).where(
                AutomationRun.search_task_id == task.id,
                AutomationRun.kind == "scheduled",
                AutomationRun.date_bucket == bucket,
            )
        )
        if scheduled is not None:
            return AutomationRunRead.model_validate(scheduled)
    run = AutomationRun(
        kind=payload.kind,
        search_task_id=task.id,
        date_bucket=bucket,
        status="planned",
        budget_snapshot=budget_snapshot(row),
        counts={"discovered": 0, "evaluated": 0, "contacted": 0},
    )
    session.add(run)
    await session.flush()
    await queue_search_action(session, settings, row, task, run)
    await session.commit()
    return AutomationRunRead.model_validate(run)


async def queue_search_action(
    session: AsyncSession,
    settings: Settings,
    automation: AutomationSettings,
    task: SearchTask,
    run: AutomationRun,
) -> AutomationAction:
    crypto = EncryptionService.from_settings(settings)
    action_id = uuid4()
    payload = {
        "run_id": str(run.id),
        "search_task_id": str(task.id),
        "target_external_id": str(task.id),
        "keywords": task.keywords,
        "city": task.city,
        "salary_min": task.salary_min,
        "salary_max": task.salary_max,
        "experience": task.experience,
        "education": task.education,
        "excluded_companies": task.excluded_companies,
        "limit": min(automation.run_job_limit, automation.daily_evaluation_limit),
        "page_limit": automation.run_page_limit,
    }
    encrypted = crypto.encrypt_json(payload, record_id=action_id, field="payload")
    action = AutomationAction(
        id=action_id,
        run_id=run.id,
        kind="open_search",
        target_hmac=crypto.identifier_hmac(str(task.id)),
        idempotency_key=hashlib.sha256(f"run:{run.id}:open-search".encode()).hexdigest(),
        trigger_source=run.kind,
        policy_snapshot=policy_snapshot(automation),
        payload_ciphertext=encrypted.ciphertext,
        payload_nonce=encrypted.nonce,
        key_version=encrypted.key_version,
        status="planned",
    )
    session.add(action)
    return action


def within_window(row: AutomationSettings, current: datetime | None = None) -> bool:
    if not row.window_start or not row.window_end:
        return False
    local = (current or now_utc()).astimezone(ZoneInfo(row.timezone)).time().replace(tzinfo=None)
    start = time.fromisoformat(row.window_start)
    end = time.fromisoformat(row.window_end)
    return start <= local <= end if start <= end else local >= start or local <= end


async def stop_run_for_budget(session: AsyncSession, run: AutomationRun, reason: str) -> None:
    if run.status not in {"completed", "failed", "cancelled", "stopped"}:
        run.status = "stopped"
        run.stop_reason = reason
        run.finished_at = now_utc()
    await session.execute(
        update(AutomationAction)
        .where(
            AutomationAction.run_id == run.id,
            AutomationAction.status == "planned",
        )
        .values(
            status="cancelled",
            result_code=reason,
            safe_error="批次已达到配置预算，未开始动作已取消。",
            finished_at=now_utc(),
        )
    )


def run_duration_exhausted(run: AutomationRun) -> bool:
    limit = int(run.budget_snapshot.get("duration_seconds", 0))
    return limit <= 0 or now_utc() >= (run.started_at or run.created_at) + timedelta(seconds=limit)


async def daily_evaluation_budget_usage(
    session: AsyncSession,
    automation: AutomationSettings,
) -> dict[str, Decimal | int]:
    start, end, _ = local_day_bounds(automation.timezone)
    usage = (
        await session.execute(
            select(
                func.count(EvaluationJob.id),
                func.coalesce(
                    func.sum(
                        case(
                            (
                                EvaluationJob.status.in_(("queued", "running")),
                                func.coalesce(
                                    EvaluationJob.provider_request_budget,
                                    EvaluationJob.provider_requests,
                                ),
                            ),
                            else_=EvaluationJob.provider_requests,
                        )
                    ),
                    0,
                ),
                func.coalesce(
                    func.sum(
                        case(
                            (
                                EvaluationJob.status.in_(("queued", "running")),
                                func.coalesce(
                                    EvaluationJob.input_token_budget,
                                    EvaluationJob.input_tokens,
                                )
                                + func.coalesce(
                                    EvaluationJob.output_token_budget,
                                    EvaluationJob.output_tokens,
                                ),
                            ),
                            else_=EvaluationJob.input_tokens + EvaluationJob.output_tokens,
                        )
                    ),
                    0,
                ),
                func.coalesce(func.sum(EvaluationJob.estimated_cost_usd), Decimal("0")),
            ).where(EvaluationJob.queued_at >= start, EvaluationJob.queued_at < end)
        )
    ).one()
    automation_usage = (
        await session.execute(
            select(
                func.coalesce(func.sum(AutomationLLMUsage.provider_requests), 0),
                func.coalesce(
                    func.sum(AutomationLLMUsage.input_tokens + AutomationLLMUsage.output_tokens),
                    0,
                ),
                func.coalesce(func.sum(AutomationLLMUsage.estimated_cost_usd), Decimal("0")),
            ).where(
                AutomationLLMUsage.created_at >= start,
                AutomationLLMUsage.created_at < end,
            )
        )
    ).one()
    return {
        "evaluations": int(usage[0] or 0),
        "provider_requests": int(usage[1] or 0) + int(automation_usage[0] or 0),
        "tokens": int(usage[2] or 0) + int(automation_usage[1] or 0),
        "cost_usd": Decimal(usage[3] or 0) + Decimal(automation_usage[2] or 0),
    }


def daily_evaluation_budget_reason(
    usage: dict[str, Decimal | int], automation: AutomationSettings
) -> str | None:
    if int(usage["evaluations"]) >= automation.daily_evaluation_limit:
        return "daily_evaluation_limit"
    if int(usage["provider_requests"]) >= automation.daily_provider_request_limit:
        return "provider_requests"
    if int(usage["tokens"]) >= automation.daily_token_limit:
        return "tokens"
    cost = Decimal(usage["cost_usd"])
    if cost > 0 and cost >= automation.daily_cost_limit_usd:
        return "cost_usd"
    return None


def evaluation_job_budgets(
    usage: dict[str, Decimal | int], automation: AutomationSettings, settings: Settings
) -> tuple[int, int, int]:
    provider_requests = min(
        settings.llm_max_provider_requests,
        automation.daily_provider_request_limit - int(usage["provider_requests"]),
    )
    remaining_tokens = min(
        settings.llm_max_input_tokens + settings.llm_max_output_tokens,
        automation.daily_token_limit - int(usage["tokens"]),
    )
    total_default_tokens = settings.llm_max_input_tokens + settings.llm_max_output_tokens
    input_tokens = max(
        0,
        min(
            settings.llm_max_input_tokens,
            remaining_tokens * settings.llm_max_input_tokens // total_default_tokens,
        ),
    )
    output_tokens = max(0, min(settings.llm_max_output_tokens, remaining_tokens - input_tokens))
    remaining_cost = automation.daily_cost_limit_usd - Decimal(usage["cost_usd"])
    if remaining_cost >= 0 and (
        settings.llm_input_cost_per_million_usd > 0 or settings.llm_output_cost_per_million_usd > 0
    ):
        input_cost_share = (
            remaining_cost * Decimal(settings.llm_max_input_tokens) / Decimal(total_default_tokens)
        )
        output_cost_share = remaining_cost - input_cost_share
        if settings.llm_input_cost_per_million_usd > 0:
            input_tokens = min(
                input_tokens,
                int(
                    input_cost_share * Decimal(1_000_000) / settings.llm_input_cost_per_million_usd
                ),
            )
        if settings.llm_output_cost_per_million_usd > 0:
            output_tokens = min(
                output_tokens,
                int(
                    output_cost_share
                    * Decimal(1_000_000)
                    / settings.llm_output_cost_per_million_usd
                ),
            )
    return provider_requests, input_tokens, output_tokens


def provider_usage_cost(settings: Settings, usage: Usage) -> Decimal:
    return (
        Decimal(usage.input_tokens) * settings.llm_input_cost_per_million_usd
        + Decimal(usage.output_tokens) * settings.llm_output_cost_per_million_usd
    ) / Decimal(1_000_000)


async def persist_automation_llm_usage(
    session: AsyncSession,
    settings: Settings,
    *,
    purpose: str,
    source_ref: str,
    status: str,
    usage: Usage,
    run_id: UUID | None = None,
) -> None:
    reservation = await session.scalar(
        select(AutomationLLMUsage).where(
            AutomationLLMUsage.source_ref == source_ref[:128],
            AutomationLLMUsage.purpose == purpose,
            AutomationLLMUsage.status == "reserved",
        )
    )
    if reservation is not None:
        reservation.status = status
        reservation.input_tokens = usage.input_tokens
        reservation.output_tokens = usage.output_tokens
        reservation.provider_requests = usage.requests
        reservation.estimated_cost_usd = provider_usage_cost(settings, usage)
        await session.commit()
        return
    session.add(
        AutomationLLMUsage(
            run_id=run_id,
            purpose=purpose,
            source_ref=source_ref[:128],
            status=status,
            input_tokens=usage.input_tokens,
            output_tokens=usage.output_tokens,
            provider_requests=usage.requests,
            estimated_cost_usd=provider_usage_cost(settings, usage),
        )
    )


async def analyze_inbound_content(
    session: AsyncSession,
    settings: Settings,
    provider: LLMProvider,
    *,
    position_id: UUID,
    body: str,
    platform_time: datetime,
    source_ref: str,
) -> tuple[InboundIntent, InterviewCandidate | None]:
    automation = await session.scalar(
        select(AutomationSettings)
        .where(AutomationSettings.singleton_key == "local")
        .with_for_update()
    )
    profile = await session.scalar(select(UserProfile).where(UserProfile.singleton_key == "local"))
    if automation is None or profile is None:
        return InboundIntent(intent="unknown", confidence=Decimal("0")), None
    budget_usage = await daily_evaluation_budget_usage(session, automation)
    if daily_evaluation_budget_reason(budget_usage, automation) is not None:
        return InboundIntent(intent="unknown", confidence=Decimal("0")), None
    requests, input_tokens, output_tokens = evaluation_job_budgets(
        budget_usage, automation, settings
    )
    if requests <= 0 or input_tokens + output_tokens <= 0:
        return InboundIntent(intent="unknown", confidence=Decimal("0")), None
    # Reserve the entire upper bound durably before releasing the writer lock.
    # A crash retains this conservative debit; it never replays a model call.
    snapshot = profile_snapshot(profile)
    prior = await session.scalar(
        select(AutomationLLMUsage).where(AutomationLLMUsage.source_ref == source_ref[:128])
    )
    if prior is not None:
        return InboundIntent(intent="unknown", confidence=Decimal("0")), None
    await persist_automation_llm_usage(
        session,
        settings,
        purpose="inbound_intent",
        source_ref=source_ref,
        status="reserved",
        usage=Usage(input_tokens=input_tokens, output_tokens=output_tokens, requests=requests),
    )
    await session.commit()
    try:
        intent_result = await provider.generate(
            schema=InboundIntent,
            system_prompt=(
                "只根据当前岗位招聘沟通识别意图。混合内容必须列出全部敏感类别；"
                "薪资、面试、Offer、拒绝、入职、个人资料、附件、离职原因、竞业、诈骗"
                "或低置信度不得生成可自动执行结论。回复事实只能引用给定画像路径。"
            ),
            payload={
                "position_id": str(position_id),
                "body": body,
                "platform_time": platform_time.isoformat(),
                "profile": snapshot,
            },
            remaining_input_tokens=input_tokens,
            remaining_output_tokens=output_tokens,
            remaining_requests=requests,
        )
    except ProviderFailure as error:
        await persist_automation_llm_usage(
            session,
            settings,
            purpose="inbound_intent",
            source_ref=source_ref,
            status="failed",
            usage=error.usage,
        )
        return InboundIntent(intent="unknown", confidence=Decimal("0")), None
    await persist_automation_llm_usage(
        session,
        settings,
        purpose="inbound_intent",
        source_ref=source_ref,
        status="succeeded",
        usage=intent_result.usage,
    )
    intent = intent_result.value
    if intent.intent != "interview" and "interview" not in intent.sensitive_categories:
        return intent, None
    await session.refresh(automation)
    budget_usage = await daily_evaluation_budget_usage(session, automation)
    requests, input_tokens, output_tokens = evaluation_job_budgets(
        budget_usage, automation, settings
    )
    if requests <= 0 or input_tokens + output_tokens <= 0:
        return intent, None
    await persist_automation_llm_usage(
        session,
        settings,
        purpose="interview_candidate",
        source_ref=source_ref,
        status="reserved",
        usage=Usage(input_tokens=input_tokens, output_tokens=output_tokens, requests=requests),
    )
    await session.commit()
    try:
        candidate_result = await provider.generate(
            schema=InterviewCandidate,
            system_prompt=(
                "从招聘消息提取面试创建、改期或取消候选。时间不明确、缺年份、多个时区或"
                "多候选时必须保留歧义，不得猜测。所有候选时间输出 UTC。"
            ),
            payload={"body": body, "platform_time": platform_time.isoformat()},
            remaining_input_tokens=input_tokens,
            remaining_output_tokens=output_tokens,
            remaining_requests=requests,
        )
    except ProviderFailure as error:
        await persist_automation_llm_usage(
            session,
            settings,
            purpose="interview_candidate",
            source_ref=source_ref,
            status="failed",
            usage=error.usage,
        )
        return intent, None
    await persist_automation_llm_usage(
        session,
        settings,
        purpose="interview_candidate",
        source_ref=source_ref,
        status="succeeded",
        usage=candidate_result.usage,
    )
    return intent, candidate_result.value


async def ensure_due_scheduled_runs(
    session: AsyncSession, settings: Settings
) -> list[AutomationRunRead]:
    automation = await session.scalar(
        select(AutomationSettings)
        .where(AutomationSettings.singleton_key == "local")
        .with_for_update()
    )
    if (
        automation is None
        or not automation.enabled
        or automation.emergency_stopped
        or not within_window(automation)
    ):
        return []
    if await _has_pending_unknown_result(session):
        return []
    _, _, bucket = local_day_bounds(automation.timezone)
    tasks = (
        await session.scalars(
            select(SearchTask).where(
                SearchTask.enabled.is_(True), SearchTask.agent_goal_id.is_(None)
            )
        )
    ).all()
    created: list[AutomationRunRead] = []
    for task in tasks:
        existing = await session.scalar(
            select(AutomationRun).where(
                AutomationRun.search_task_id == task.id,
                AutomationRun.kind == "scheduled",
                AutomationRun.date_bucket == bucket,
            )
        )
        active = await session.scalar(
            select(AutomationRun).where(
                AutomationRun.search_task_id == task.id,
                AutomationRun.status.in_(("planned", "running")),
            )
        )
        if existing is not None or active is not None:
            continue
        run = AutomationRun(
            kind="scheduled",
            search_task_id=task.id,
            date_bucket=bucket,
            status="planned",
            budget_snapshot=budget_snapshot(automation),
            counts={"discovered": 0, "evaluated": 0, "contacted": 0},
        )
        session.add(run)
        await session.flush()
        await queue_search_action(session, settings, automation, task, run)
        created.append(AutomationRunRead.model_validate(run))
    await session.commit()
    return created


async def _run_ready_for_outreach(session: AsyncSession, run_id: UUID) -> bool:
    run = await session.get(AutomationRun, run_id)
    if run is None or run.status != "running":
        return False
    search_succeeded = await session.scalar(
        select(func.count(AutomationAction.id)).where(
            AutomationAction.run_id == run_id,
            AutomationAction.kind == "open_search",
            AutomationAction.status == "succeeded",
        )
    )
    if int(search_succeeded or 0) == 0:
        return False
    pending_evaluations = await session.scalar(
        select(func.count(EvaluationJob.id)).where(
            EvaluationJob.automation_run_id == run_id,
            EvaluationJob.status.in_(("queued", "running")),
        )
    )
    return int(pending_evaluations or 0) == 0


async def _finalize_ready_runs(session: AsyncSession, run_ids: set[UUID] | None = None) -> int:
    statement = select(AutomationRun).where(AutomationRun.status == "running")
    if run_ids is not None:
        if not run_ids:
            return 0
        statement = statement.where(AutomationRun.id.in_(run_ids))
    runs = (await session.scalars(statement.with_for_update())).all()
    finalized = 0
    for run in runs:
        if not await _run_ready_for_outreach(session, run.id):
            continue
        pending_contacts = await session.scalar(
            select(func.count(AutomationAction.id)).where(
                AutomationAction.run_id == run.id,
                AutomationAction.kind.in_(CONTACT_ACTIONS),
                AutomationAction.status.in_(("planned", "executing")),
            )
        )
        if int(pending_contacts or 0) > 0:
            continue
        evaluated = await session.scalar(
            select(func.count(EvaluationJob.id)).where(
                EvaluationJob.automation_run_id == run.id,
                ~EvaluationJob.status.in_(("queued", "running")),
            )
        )
        contacted = await session.scalar(
            select(func.count(AutomationAction.id)).where(
                AutomationAction.run_id == run.id,
                AutomationAction.kind.in_(CONTACT_ACTIONS),
                AutomationAction.status == "succeeded",
            )
        )
        terminal_problem = await session.execute(
            select(AutomationAction.status, AutomationAction.result_code)
            .where(
                AutomationAction.run_id == run.id,
                AutomationAction.kind.in_(CONTACT_ACTIONS),
                AutomationAction.status.in_(("unknown", "failed", "cancelled")),
            )
            .order_by(
                case(
                    (AutomationAction.status == "unknown", 0),
                    (AutomationAction.status == "failed", 1),
                    else_=2,
                ),
                AutomationAction.finished_at,
            )
            .limit(1)
        )
        problem = terminal_problem.first()
        counts = dict(run.counts or {})
        counts["evaluated"] = int(evaluated or 0)
        counts["contacted"] = int(contacted or 0)
        run.counts = counts
        run.status = problem.status if problem is not None else "completed"
        run.stop_reason = problem.result_code if problem is not None else None
        run.finished_at = now_utc()
        await safe_notification(
            session,
            type_="daily_summary",
            summary=(
                f"批次完成：发现 {int(counts.get('discovered', 0))} 个岗位，"
                f"评估 {counts['evaluated']} 个，联系 {counts['contacted']} 个。"
            ),
            dedupe_key=f"run-summary:{run.id}",
            target_url="/automation/stats",
        )
        finalized += 1
    return finalized


async def queue_eligible_outreach(session: AsyncSession, settings: Settings) -> dict[str, int]:
    automation = await session.scalar(
        select(AutomationSettings).where(AutomationSettings.singleton_key == "local")
    )
    if (
        automation is None
        or not automation.enabled
        or automation.emergency_stopped
        or not within_window(automation)
    ):
        return {"queued": 0, "skipped": 0}
    template = await session.scalar(
        select(MessageTemplate).where(
            MessageTemplate.kind == "outreach",
            MessageTemplate.enabled.is_(True),
            MessageTemplate.approved_at.is_not(None),
        )
    )
    if template is None:
        await _finalize_ready_runs(session)
        await session.commit()
        return {"queued": 0, "skipped": 0}
    remaining = max(
        0, automation.daily_contact_limit - await _today_contact_count(session, automation)
    )
    if remaining == 0:
        await _finalize_ready_runs(session)
        await session.commit()
        return {"queued": 0, "skipped": 0}
    rows = (
        await session.execute(
            select(Position, EvaluationJob, EvaluationResult, PlatformPosition)
            .join(EvaluationJob, EvaluationJob.id == Position.latest_succeeded_job_id)
            .join(EvaluationResult, EvaluationResult.job_id == EvaluationJob.id)
            .join(PlatformPosition, PlatformPosition.position_id == Position.id)
            .where(
                EvaluationJob.agent_goal_id.is_(None),
                EvaluationResult.recommendation == "recommend",
                EvaluationResult.total_score >= automation.minimum_score,
                EvaluationResult.evidence_coverage >= automation.minimum_coverage,
            )
            .order_by(
                EvaluationResult.total_score.desc(),
                EvaluationResult.evidence_coverage.desc(),
                Position.created_at.desc(),
            )
        )
    ).all()
    queued = 0
    skipped = 0
    run_readiness: dict[UUID, bool] = {}
    for position, job, result, platform in rows:
        if queued >= remaining:
            break
        if await session.scalar(
            select(SearchTask.id).where(
                SearchTask.id.in_([UUID(t) for t in platform.source_task_ids]),
                SearchTask.agent_goal_id.is_not(None),
            )
        ):
            skipped += 1
            continue
        if job.automation_run_id is not None:
            if job.automation_run_id not in run_readiness:
                run_readiness[job.automation_run_id] = await _run_ready_for_outreach(
                    session, job.automation_run_id
                )
            if not run_readiness[job.automation_run_id]:
                continue
        if result.hard_conflicts:
            skipped += 1
            continue
        existing = await session.scalar(
            select(func.count(AutomationAction.id)).where(
                AutomationAction.position_id == position.id,
                AutomationAction.kind == "send_outreach",
            )
        )
        if int(existing or 0) > 0:
            skipped += 1
            continue
        message = template.body
        claims: list[ClaimReference] = []
        skills = cast(list[dict[str, Any]], job.profile_snapshot.get("skills", []))
        roles = cast(list[dict[str, Any]], job.profile_snapshot.get("target_roles", []))
        if "{{skill}}" in message:
            skill_index = next(
                (
                    index
                    for index, skill in enumerate(skills)
                    if skill.get("status") == "possessed" and isinstance(skill.get("name"), str)
                ),
                None,
            )
            if skill_index is None:
                skipped += 1
                continue
            skill_name = str(skills[skill_index]["name"])
            message = message.replace("{{skill}}", skill_name)
            claims.append(ClaimReference(text=skill_name, source_path=f"skills.{skill_index}.name"))
        if "{{role}}" in message:
            if not roles or not isinstance(roles[0].get("name"), str):
                skipped += 1
                continue
            role_name = str(roles[0]["name"])
            message = message.replace("{{role}}", role_name)
            claims.append(ClaimReference(text=role_name, source_path="target_roles.0.name"))
        if "{{" in message or "}}" in message:
            skipped += 1
            continue
        try:
            queued_action = await queue_action(
                session,
                settings,
                ActionRequest(
                    run_id=job.automation_run_id,
                    position_id=position.id,
                    evaluation_job_id=job.id,
                    kind="send_outreach",
                    target_external_id=platform.source_url,
                    target_position_title=position.title,
                    target_company_name=position.company,
                    trigger_source="evaluation_eligible",
                    template_id=template.id,
                    outreach=PersonalizedOutreach(message=message, claims=claims),
                    logical_period=f"ev:{job.id.hex}",
                ),
            )
            if isinstance(queued_action, ActionRead) and (
                job.automation_run_id is None or queued_action.run_id == job.automation_run_id
            ):
                queued += 1
            else:
                skipped += 1
        except AppError:
            skipped += 1
    await _finalize_ready_runs(session)
    await session.commit()
    return {"queued": queued, "skipped": skipped}


def resolve_source(snapshot: dict[str, Any], path: str) -> Any:
    current: Any = snapshot
    for part in path.split("."):
        if isinstance(current, dict):
            mapping = cast(dict[str, Any], current)
            if part not in mapping:
                raise AppError(422, "claim_source_missing", "消息包含没有真实画像来源的陈述。")
            current = mapping[part]
        elif isinstance(current, list) and part.isdigit():
            sequence = cast(list[Any], current)
            index = int(part)
            if index >= len(sequence):
                raise AppError(422, "claim_source_missing", "消息包含没有真实画像来源的陈述。")
            current = sequence[index]
        else:
            raise AppError(422, "claim_source_missing", "消息包含没有真实画像来源的陈述。")
    return current


def validate_outreach(
    payload: ActionRequest,
    profile: dict[str, Any],
    template: MessageTemplate,
) -> None:
    outreach = payload.outreach
    if outreach is None:
        raise AppError(422, "outreach_required", "发送文字消息必须提供结构化消息结果。")
    if outreach.forbidden_flags:
        raise AppError(422, "message_forbidden", "消息生成结果包含禁用标记。")
    if any(term and term in outreach.message for term in template.forbidden_terms):
        raise AppError(422, "message_forbidden", "消息命中用户配置的禁用表达。")
    if any(pattern.search(outreach.message) for pattern in SENSITIVE_MESSAGE_PATTERNS):
        raise AppError(422, "message_sensitive", "消息包含个人资料或敏感信息。")
    placeholder_pattern = re.compile(r"{{\s*([A-Za-z0-9_.-]+)\s*}}")

    def static_pattern(value: str) -> str:
        return "".join(
            r"\s*" if character.isspace() else re.escape(character) for character in value
        )

    parts: list[str] = []
    cursor = 0
    for match in placeholder_pattern.finditer(template.body):
        parts.append(static_pattern(template.body[cursor : match.start()]))
        parts.append("(.+?)")
        cursor = match.end()
    parts.append(static_pattern(template.body[cursor:]))
    template_match = re.fullmatch("".join(parts), outreach.message, flags=re.DOTALL)
    if template_match is None:
        raise AppError(422, "message_template_mismatch", "消息偏离已批准模板结构。")
    personalized_values = list(template_match.groups())
    claim_values = [claim.text for claim in outreach.claims]
    if sorted(personalized_values) != sorted(claim_values):
        raise AppError(422, "claim_coverage_incomplete", "模板个性化事实必须逐项提供画像来源。")
    for claim in outreach.claims:
        source = resolve_source(profile, claim.source_path)
        normalized = (
            json.dumps(source, ensure_ascii=False) if not isinstance(source, str) else source
        )
        if claim.text not in normalized or claim.text not in outreach.message:
            raise AppError(422, "claim_not_supported", "消息事实与用户画像来源不一致。")


async def validate_real_send_smoke_target(
    session: AsyncSession,
    crypto: EncryptionService,
    payload: ActionRequest,
) -> None:
    if payload.kind != "send_outreach" or payload.position_id is None:
        raise AppError(422, "smoke_target_invalid", "真实发送验收只允许单岗位首条文字消息。")
    if not payload.target_position_title or not payload.target_company_name:
        raise AppError(422, "smoke_target_identity_required", "真实发送验收缺少已确认岗位或公司。")
    position = await session.get(Position, payload.position_id)
    if position is None:
        raise AppError(404, "position_not_found", "未找到真实发送验收岗位。")
    mappings = (
        await session.scalars(
            select(PlatformPosition).where(
                PlatformPosition.position_id == position.id,
                PlatformPosition.platform == "boss",
            )
        )
    ).all()
    if len(mappings) != 1:
        raise AppError(409, "smoke_position_mapping_invalid", "真实发送岗位映射不唯一。")
    mapping = mappings[0]
    external_id = crypto.decrypt(
        mapping.encrypted_external_id,
        mapping.external_id_nonce,
        record_id=mapping.id,
        field="external_id",
        key_version=mapping.key_version,
    )
    target = urlsplit(payload.target_external_id)
    path_match = re.fullmatch(r"/job_detail/([0-9A-Za-z_~-]{6,})\.html", target.path)
    if (
        target.scheme != "https"
        or target.netloc != "www.zhipin.com"
        or target.query
        or target.fragment
        or path_match is None
        or path_match.group(1) != external_id
        or mapping.source_url != payload.target_external_id
        or payload.target_position_title.strip() != (position.title or "").strip()
        or payload.target_company_name.strip() != (position.company or "").strip()
    ):
        raise AppError(409, "smoke_target_mismatch", "真实发送目标与已同步岗位不一致。")


async def validate_profile_bypass_smoke(
    session: AsyncSession,
    payload: ActionRequest,
) -> MessageTemplate:
    if not payload.user_confirmed_profile_bypass:
        raise AppError(
            409, "smoke_profile_bypass_not_authorized", "本次 Smoke 未记录跳过画像授权。"
        )
    if payload.evaluation_job_id is not None:
        raise AppError(
            422,
            "smoke_profile_bypass_evaluation_forbidden",
            "跳过画像的 Smoke 不得伪装成已评估动作。",
        )
    if payload.template_id is None:
        raise AppError(422, "template_required", "发送消息必须引用已批准模板。")
    template = await session.get(MessageTemplate, payload.template_id)
    if template is None or not template.enabled or template.approved_at is None:
        raise AppError(409, "template_not_approved", "消息模板尚未批准或启用。")
    if re.search(r"{{\s*[A-Za-z0-9_.-]+\s*}}", template.body):
        raise AppError(
            422, "smoke_template_must_be_static", "跳过画像的 Smoke 只允许无变量静态模板。"
        )
    if payload.outreach is None or payload.outreach.claims:
        raise AppError(422, "smoke_claims_forbidden", "跳过画像的 Smoke 不得包含画像事实声明。")
    validate_outreach(payload, {}, template)
    return template


async def create_approval(
    session: AsyncSession,
    crypto: EncryptionService,
    *,
    kind: str,
    source: str,
    summary: str,
    payload: dict[str, Any],
    position_id: UUID | None = None,
    related_action_id: UUID | None = None,
) -> ApprovalItem:
    item_id = uuid4()
    encrypted_summary = crypto.encrypt(summary, record_id=item_id, field="summary")
    encrypted_payload = crypto.encrypt_json(payload, record_id=item_id, field="payload")
    item = ApprovalItem(
        id=item_id,
        kind=kind,
        source=source,
        position_id=position_id,
        related_action_id=related_action_id,
        summary_ciphertext=encrypted_summary.ciphertext,
        summary_nonce=encrypted_summary.nonce,
        payload_ciphertext=encrypted_payload.ciphertext,
        payload_nonce=encrypted_payload.nonce,
        key_version=crypto.key_version,
    )
    session.add(item)
    await safe_notification(
        session,
        type_="approval_required",
        summary="有一项外部操作需要你的确认。",
        dedupe_key=f"approval:{item_id}",
        position_id=position_id,
        target_url="/automation/approvals",
    )
    return item


async def safe_notification(
    session: AsyncSession,
    *,
    type_: str,
    summary: str,
    dedupe_key: str,
    position_id: UUID | None = None,
    target_url: str | None = None,
) -> Notification:
    safe = re.sub(r"(?<!\d)1[3-9]\d{9}(?!\d)", "[已隐藏]", summary)[:240]
    existing = await session.scalar(
        select(Notification).where(Notification.dedupe_key == dedupe_key)
    )
    if existing is not None:
        return existing
    row = Notification(
        type=type_,
        safe_summary=safe,
        dedupe_key=dedupe_key,
        position_id=position_id,
        target_url=target_url,
    )
    session.add(row)
    return row


async def _today_contact_count(session: AsyncSession, row: AutomationSettings) -> int:
    start, end, _ = local_day_bounds(row.timezone)
    count = await session.scalar(
        select(func.count(AutomationAction.id)).where(
            AutomationAction.kind.in_(CONTACT_ACTIONS),
            AutomationAction.created_at >= start,
            AutomationAction.created_at < end,
            AutomationAction.status.in_(("planned", "executing", "succeeded", "unknown")),
        )
    )
    return int(count or 0)


async def validate_attachment_binding(
    session: AsyncSession, crypto: EncryptionService, request: ActionRequest
) -> None:
    if request.kind != "send_attachment":
        return
    attachment = request.attachment
    if (
        attachment is None
        or attachment.conversation_id is None
        or not re.fullmatch(r"sha256:[0-9a-f]{64}", attachment.file_version)
    ):
        raise AppError(409, "attachment_reselect_required", "请重新选择文件并确认本次发送。")
    conversation = await session.get(Conversation, attachment.conversation_id)
    position = await session.get(Position, request.position_id) if request.position_id else None
    if (
        conversation is None
        or position is None
        or conversation.position_id != position.id
        or conversation.status != "active"
    ):
        raise AppError(409, "attachment_target_changed", "会话已变化，请重新选择文件。")
    target = crypto.decrypt(
        conversation.encrypted_thread_id,
        conversation.thread_nonce,
        record_id=conversation.id,
        field="thread_id",
        key_version=conversation.key_version,
    )
    if (
        target != request.target_external_id
        or target != attachment.recipient_reference
        or attachment.recipient_identity != conversation.recruiter_hmac
    ):
        raise AppError(409, "attachment_target_changed", "接收对象已变化，请重新选择文件。")
    if not position.title or not position.company:
        raise AppError(409, "attachment_target_unknown", "岗位或公司身份不明，不能发送附件。")
    if request.target_position_title not in (
        None,
        position.title,
    ) or request.target_company_name not in (None, position.company):
        raise AppError(409, "attachment_target_changed", "岗位身份已变化，请重新确认。")
    request.target_position_title = position.title
    request.target_company_name = position.company


async def queue_action(
    session: AsyncSession,
    settings: Settings,
    payload: ActionRequest,
) -> ActionRead | ApprovalRead:
    crypto = EncryptionService.from_settings(settings)
    row = await session.scalar(
        select(AutomationSettings)
        .where(AutomationSettings.singleton_key == "local")
        .with_for_update()
    )
    profile_bypass_smoke = (
        payload.trigger_source == "real_send_smoke" and payload.user_confirmed_profile_bypass
    )
    if row is None or row.emergency_stopped or (not row.enabled and not profile_bypass_smoke):
        raise AppError(409, "automation_disabled", "未授权任何平台动作。")
    if payload.position_id:
        position = await session.get(Position, payload.position_id)
        if position is not None and position.application_status not in {
            "saved",
            "planned",
            "applied",
            "chatting",
            "interviewing",
            "offered",
            "offer",
            "onboarding",
            "hired",
        }:
            raise AppError(409, "position_inactive", "该岗位已归档或未通过，不能执行外部动作。")
    await validate_attachment_binding(session, crypto, payload)
    attachment_name = (
        payload.attachment.file_path.replace("\\", "/").rsplit("/", 1)[-1]
        if payload.attachment
        else ""
    )
    if payload.kind in HIGH_RISK_ACTIONS:
        approval = await create_approval(
            session,
            crypto,
            kind=payload.kind,
            source=payload.trigger_source,
            summary=(
                f"向 {payload.target_company_name} · {payload.target_position_title} "
                f"发送 {attachment_name}"
                if payload.attachment
                else "高风险外部操作需要逐次确认。"
            ),
            payload=payload.model_dump(mode="json"),
            position_id=payload.position_id,
        )
        await session.commit()
        return approval_read(approval, crypto)
    if not within_window(row) and not profile_bypass_smoke:
        raise AppError(409, "outside_allowed_window", "当前不在用户允许的自动化时段内。")
    if payload.run_id is not None:
        run = await session.scalar(
            select(AutomationRun).where(AutomationRun.id == payload.run_id).with_for_update()
        )
        if run is None:
            raise AppError(404, "run_not_found", "未找到关联批次。")
        if run.status not in {"planned", "running"}:
            raise AppError(409, "run_not_active", "关联批次已经停止。")
        if run_duration_exhausted(run):
            await stop_run_for_budget(session, run, "run_duration_seconds")
            await session.commit()
            raise AppError(409, "run_duration_exhausted", "批次运行时长预算已经用完。")
        action_count = await session.scalar(
            select(func.count(AutomationAction.id)).where(AutomationAction.run_id == run.id)
        )
        if int(action_count or 0) >= int(run.budget_snapshot.get("actions", 0)):
            await stop_run_for_budget(session, run, "run_action_limit")
            await session.commit()
            raise AppError(409, "run_action_budget_exhausted", "批次外部动作预算已经用完。")
    if payload.kind in {"send_reply", "send_follow_up"}:
        if payload.position_id is None:
            raise AppError(409, "conversation_target_mapping_missing", "回复动作缺少本地岗位绑定。")
        position = await session.get(Position, payload.position_id)
        if (
            position is None
            or not position.title
            or not position.title.strip()
            or not position.company
            or not position.company.strip()
        ):
            raise AppError(
                409,
                "conversation_target_mapping_missing",
                "回复动作缺少可验证的岗位或公司身份。",
            )
        title = position.title.strip()
        company = position.company.strip()
        if (
            payload.target_position_title is not None
            and payload.target_position_title.strip() != title
        ) or (
            payload.target_company_name is not None
            and payload.target_company_name.strip() != company
        ):
            raise AppError(
                409,
                "conversation_target_mapping_mismatch",
                "回复动作的岗位或公司身份与本地绑定不一致。",
            )
        payload = payload.model_copy(
            update={
                "target_position_title": title,
                "target_company_name": company,
            }
        )
    target_hmac = crypto.identifier_hmac(payload.target_external_id)
    if payload.trigger_source == "real_send_smoke":
        await validate_real_send_smoke_target(session, crypto, payload)
    template: MessageTemplate | None = None
    profile_data: dict[str, Any] = {}
    message_hash = "none"
    if payload.kind in CONTACT_ACTIONS:
        if await _today_contact_count(session, row) >= row.daily_contact_limit:
            raise AppError(409, "contact_budget_exhausted", "今日主动联系预算已经用完。")
        if payload.template_id is None:
            raise AppError(422, "template_required", "发送消息必须引用已批准模板。")
        template = await session.get(MessageTemplate, payload.template_id)
        if template is None or not template.enabled or template.approved_at is None:
            raise AppError(409, "template_not_approved", "消息模板尚未批准或启用。")
        if payload.kind == "send_outreach" and profile_bypass_smoke:
            template = await validate_profile_bypass_smoke(session, payload)
        elif payload.kind == "send_outreach":
            if payload.evaluation_job_id is None:
                raise AppError(422, "evaluation_required", "首次联系必须引用成功评估。")
            evaluation = await session.get(EvaluationJob, payload.evaluation_job_id)
            result = (
                await session.get(EvaluationResult, payload.evaluation_job_id)
                if evaluation is not None
                else None
            )
            if evaluation is None or result is None or evaluation.status != "succeeded":
                raise AppError(409, "evaluation_not_succeeded", "岗位评估未成功，不得联系。")
            if evaluation.position_id != payload.position_id:
                raise AppError(409, "evaluation_target_mismatch", "岗位评估与发送目标不一致。")
            if (
                result.recommendation != "recommend"
                or result.total_score < row.minimum_score
                or result.evidence_coverage < row.minimum_coverage
                or bool(result.hard_conflicts)
            ):
                raise AppError(409, "contact_threshold_not_met", "岗位不满足自动联系门槛。")
            profile_data = evaluation.profile_snapshot
        else:
            profile = await session.scalar(
                select(UserProfile).where(UserProfile.singleton_key == "local")
            )
            if profile is None:
                raise AppError(409, "profile_required", "缺少用户画像。")
            profile_data = profile_snapshot(profile)
        try:
            validate_outreach(payload, profile_data, template)
        except AppError as error:
            approval = await create_approval(
                session,
                crypto,
                kind="message_validation_failed",
                source=payload.trigger_source,
                summary="消息未通过事实、模板或敏感信息校验，需要人工处理。",
                payload={
                    "reason_code": error.code,
                    "request": payload.model_dump(mode="json"),
                },
                position_id=payload.position_id,
            )
            await session.commit()
            return approval_read(approval, crypto)
        assert payload.outreach is not None
        message_hash = hashlib.sha256(payload.outreach.message.encode()).hexdigest()
    raw_key = ":".join(
        (
            "boss",
            payload.kind,
            target_hmac,
            str(template.version if template else 0),
            message_hash,
            payload.logical_period,
        )
    )
    idempotency_key = hashlib.sha256(raw_key.encode()).hexdigest()
    existing = await session.scalar(
        select(AutomationAction).where(AutomationAction.idempotency_key == idempotency_key)
    )
    if existing is not None:
        return action_read(existing, crypto, include_payload=False)
    action_id = uuid4()
    encrypted = crypto.encrypt_json(
        payload.model_dump(mode="json"), record_id=action_id, field="payload"
    )
    snapshot = policy_snapshot(row)
    if template is not None:
        snapshot["template_version"] = template.version
    action = AutomationAction(
        id=action_id,
        run_id=payload.run_id,
        position_id=payload.position_id,
        template_id=payload.template_id,
        evaluation_job_id=payload.evaluation_job_id,
        kind=payload.kind,
        target_hmac=target_hmac,
        idempotency_key=idempotency_key,
        trigger_source=payload.trigger_source,
        policy_snapshot=snapshot,
        payload_ciphertext=encrypted.ciphertext,
        payload_nonce=encrypted.nonce,
        key_version=encrypted.key_version,
        status="planned",
    )
    session.add(action)
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        replay = await session.scalar(
            select(AutomationAction).where(AutomationAction.idempotency_key == idempotency_key)
        )
        if replay is None:
            raise
        return action_read(replay, crypto, include_payload=False)
    return action_read(action, crypto, include_payload=False)


def action_read(
    row: AutomationAction, crypto: EncryptionService, *, include_payload: bool
) -> ActionRead:
    payload: dict[str, Any] | None = None
    if include_payload:
        payload = crypto.decrypt_json(
            row.payload_ciphertext,
            row.payload_nonce,
            record_id=row.id,
            field="payload",
            key_version=row.key_version,
        )
    return ActionRead(
        id=row.id,
        run_id=row.run_id,
        position_id=row.position_id,
        evaluation_job_id=row.evaluation_job_id,
        template_id=row.template_id,
        kind=row.kind,
        idempotency_key=row.idempotency_key,
        trigger_source=row.trigger_source,
        policy_snapshot=row.policy_snapshot,
        status=row.status,
        result_code=row.result_code,
        safe_error=row.safe_error,
        created_at=row.created_at,
        started_at=row.started_at,
        finished_at=row.finished_at,
        payload=payload,
    )


async def claim_action(
    session: AsyncSession,
    settings: Settings,
    device_id: str,
    *,
    action_id: UUID | None = None,
    required_trigger_source: str | None = None,
    goal_search_only: bool = False,
) -> ActionRead | None:
    crypto = EncryptionService.from_settings(settings)
    row = await session.scalar(
        select(AutomationSettings)
        .where(AutomationSettings.singleton_key == "local")
        .with_for_update()
    )
    if row is None or row.emergency_stopped:
        return None
    from app.agent.service import goal_window_allowed

    allowed_window = goal_window_allowed(row) if goal_search_only else within_window(row)
    if action_id is None and ((not row.enabled and not goal_search_only) or not allowed_window):
        return None
    if action_id is None:
        connector = await session.scalar(
            select(ConnectorStatus).where(ConnectorStatus.connector == "boss")
        )
        if not goal_search_only and (connector is None or connector.state != "ready"):
            return None
        action_query = (
            select(AutomationAction)
            .where(
                AutomationAction.status == "planned",
                AutomationAction.trigger_source != "real_send_smoke",
            )
            .order_by(AutomationAction.created_at)
        )
    else:
        action_query = select(AutomationAction).where(
            AutomationAction.id == action_id,
            AutomationAction.status == "planned",
        )
    if goal_search_only:
        action_query = action_query.join(
            AutomationRun, AutomationAction.run_id == AutomationRun.id
        ).where(AutomationRun.agent_goal_id.is_not(None), AutomationAction.kind == "open_search")
    action = await session.scalar(action_query.with_for_update(skip_locked=True).limit(1))
    if action is None:
        return None
    if required_trigger_source is not None and (
        action.trigger_source != required_trigger_source or action.kind != "send_outreach"
    ):
        raise AppError(
            409,
            "smoke_action_not_authorized",
            "指定动作不是经过单次授权的首条文字消息。",
        )
    if required_trigger_source == "real_send_smoke":
        smoke_payload = ActionRequest.model_validate(
            crypto.decrypt_json(
                action.payload_ciphertext,
                action.payload_nonce,
                record_id=action.id,
                field="payload",
                key_version=action.key_version,
            )
        )
        await validate_real_send_smoke_target(session, crypto, smoke_payload)
        if smoke_payload.user_confirmed_profile_bypass:
            template = await validate_profile_bypass_smoke(session, smoke_payload)
            if (
                action.template_id != template.id
                or action.policy_snapshot.get("template_version") != template.version
            ):
                raise AppError(409, "smoke_template_changed", "已批准模板在授权后发生变化。")
        elif not row.enabled or not within_window(row):
            return None
    if action.run_id is not None:
        run = await session.scalar(
            select(AutomationRun).where(AutomationRun.id == action.run_id).with_for_update()
        )
        if run is None or run.status not in {"planned", "running"}:
            action.status = "cancelled"
            action.result_code = "run_not_active"
            action.safe_error = "关联批次已经停止。"
            action.finished_at = now_utc()
            await session.commit()
            return None
        if run.agent_goal_id is not None:
            from app.agent.service import goal_run_allowed

            if not await goal_run_allowed(session, run) or action.kind != "open_search":
                action.status = "cancelled"
                await session.commit()
                return None
        if run_duration_exhausted(run):
            await stop_run_for_budget(session, run, "run_duration_seconds")
            await session.commit()
            return None
    if action.policy_snapshot.get("version") != row.policy_version:
        action.status = "cancelled"
        action.result_code = "policy_changed"
        action.safe_error = "策略已变化，旧动作不会自动执行。"
        action.finished_at = now_utc()
        await session.commit()
        return None
    if action.position_id:
        position = await session.get(Position, action.position_id)
        if position is not None and position.application_status not in {
            "saved",
            "planned",
            "applied",
            "chatting",
            "interviewing",
            "offered",
            "offer",
            "onboarding",
            "hired",
        }:
            action.status = "cancelled"
            action.result_code = "position_inactive"
            action.finished_at = now_utc()
            await session.commit()
            return None
    if action.kind == "send_attachment":
        request = ActionRequest.model_validate(
            crypto.decrypt_json(
                action.payload_ciphertext,
                action.payload_nonce,
                record_id=action.id,
                field="payload",
                key_version=action.key_version,
            )
        )
        try:
            await validate_attachment_binding(session, crypto, request)
        except AppError:
            action.status = "cancelled"
            action.result_code = "attachment_target_changed"
            action.safe_error = "附件或会话已变化，请重新选择并确认。"
            action.finished_at = now_utc()
            await session.commit()
            return None
    action.status = "executing"
    action.started_at = now_utc()
    action.lease_owner = device_id
    action.lease_expires_at = now_utc() + timedelta(seconds=30)
    if action.run_id:
        run = await session.get(AutomationRun, action.run_id)
        if run is not None and run.status == "planned":
            run.status = "running"
            run.started_at = now_utc()
    await session.commit()
    return action_read(action, crypto, include_payload=True)


async def complete_action(
    session: AsyncSession,
    settings: Settings,
    action_id: UUID,
    *,
    device_id: str,
    status: str,
    result_code: str,
    safe_error: str | None,
) -> ActionRead:
    crypto = EncryptionService.from_settings(settings)
    # Match claim/stop ordering: settings -> action -> run.
    await lock_automation_settings(session)
    action = await session.scalar(
        select(AutomationAction).where(AutomationAction.id == action_id).with_for_update()
    )
    if action is None:
        raise AppError(404, "action_not_found", "未找到该动作。")
    if action.status in {"succeeded", "failed", "unknown", "cancelled"}:
        return action_read(action, crypto, include_payload=False)
    if action.status != "executing" or action.lease_owner != device_id:
        raise AppError(409, "action_lease_invalid", "动作租约无效，不得提交结果。")
    action.status = status
    action.result_code = result_code
    action.safe_error = safe_error
    action.finished_at = now_utc()
    action.lease_owner = None
    action.lease_expires_at = None
    if action.run_id and action.kind == "open_search":
        run = await session.get(AutomationRun, action.run_id)
        if run is not None and status != "succeeded":
            run.status = status
            run.finished_at = now_utc()
            run.stop_reason = result_code
    if status == "succeeded" and action.kind == "send_follow_up":
        payload = crypto.decrypt_json(
            action.payload_ciphertext,
            action.payload_nonce,
            record_id=action.id,
            field="payload",
            key_version=action.key_version,
        )
        target = str(payload.get("target_external_id", ""))
        conversation = await session.scalar(
            select(Conversation).where(
                Conversation.platform == "boss",
                Conversation.external_thread_hmac == crypto.identifier_hmac(target),
            )
        )
        if conversation is not None:
            conversation.follow_up_sent_at = now_utc()
    if status == "succeeded" and action.kind in CONTACT_ACTIONS and action.position_id:
        position = await session.get(Position, action.position_id)
        if position is not None:
            position.last_contact_at = now_utc()
            if position.application_status in {"saved", "planned"}:
                position.application_status = "chatting"
        if action.run_id:
            await increment_run_count(session, action.run_id, "contacted")
    if status == "unknown":
        await create_approval(
            session,
            crypto,
            kind="unknown_action_result",
            source="companion_result",
            summary="平台动作结果未知，禁止自动重试，请人工核对。",
            payload={"action_id": str(action.id), "result_code": result_code},
            position_id=action.position_id,
            related_action_id=action.id,
        )
    if action.run_id and action.kind in CONTACT_ACTIONS:
        await _finalize_ready_runs(session, {action.run_id})
    await session.commit()
    return action_read(action, crypto, include_payload=False)


async def recover_expired_actions(session: AsyncSession, settings: Settings) -> int:
    crypto = EncryptionService.from_settings(settings)
    automation = await lock_automation_settings(session)
    if automation is not None and automation.emergency_stopped:
        automation.enabled = False
        await _settle_emergency_stop(session, settings)
    actions = (
        await session.scalars(
            select(AutomationAction).where(
                AutomationAction.status == "executing",
                AutomationAction.lease_expires_at < now_utc(),
            )
        )
    ).all()
    for action in actions:
        action.status = "unknown"
        action.result_code = "lease_expired_after_start"
        action.safe_error = "动作执行中断，平台结果未知。"
        action.finished_at = now_utc()
        action.lease_owner = None
        action.lease_expires_at = None
        await create_approval(
            session,
            crypto,
            kind="unknown_action_result",
            source="lease_recovery",
            summary="中断动作的结果未知，禁止自动重试。",
            payload={"action_id": str(action.id)},
            position_id=action.position_id,
            related_action_id=action.id,
        )
    await session.commit()
    return len(actions)


def approval_read(row: ApprovalItem, crypto: EncryptionService) -> ApprovalRead:
    summary: str | None
    try:
        summary = crypto.decrypt(
            row.summary_ciphertext,
            row.summary_nonce,
            record_id=row.id,
            field="summary",
            key_version=row.key_version,
        )
    except AppError:
        summary = None
    return ApprovalRead(
        id=row.id,
        kind=row.kind,
        source=row.source,
        position_id=row.position_id,
        related_action_id=row.related_action_id,
        summary=summary,
        status=row.status,
        decision_at=row.decision_at,
        created_at=row.created_at,
    )


async def decide_approval(
    session: AsyncSession,
    settings: Settings,
    approval_id: UUID,
    decision: str,
) -> ApprovalRead:
    crypto = EncryptionService.from_settings(settings)
    item = await session.scalar(
        select(ApprovalItem).where(ApprovalItem.id == approval_id).with_for_update()
    )
    if item is None:
        raise AppError(404, "approval_not_found", "未找到该待确认事项。")
    if item.status != "pending":
        return approval_read(item, crypto)
    if decision == "approved" and item.kind in HIGH_RISK_ACTIONS:
        automation = await session.scalar(
            select(AutomationSettings)
            .where(AutomationSettings.singleton_key == "local")
            .with_for_update()
        )
        if automation is None or not automation.enabled or automation.emergency_stopped:
            raise AppError(409, "automation_disabled", "自动化已停止，确认不会创建外部动作。")
        if not within_window(automation):
            raise AppError(409, "outside_allowed_window", "当前不在用户允许的自动化时段内。")
        payload = crypto.decrypt_json(
            item.payload_ciphertext,
            item.payload_nonce,
            record_id=item.id,
            field="payload",
            key_version=item.key_version,
        )
        request = ActionRequest.model_validate(payload)
        await validate_attachment_binding(session, crypto, request)
        if request.run_id is not None:
            run = await session.scalar(
                select(AutomationRun).where(AutomationRun.id == request.run_id).with_for_update()
            )
            if run is None or run.status not in {"planned", "running"}:
                raise AppError(409, "run_not_active", "关联批次已经停止。")
            if run_duration_exhausted(run):
                await stop_run_for_budget(session, run, "run_duration_seconds")
                await session.commit()
                raise AppError(409, "run_duration_exhausted", "批次运行时长预算已经用完。")
            action_count = await session.scalar(
                select(func.count(AutomationAction.id)).where(AutomationAction.run_id == run.id)
            )
            if int(action_count or 0) >= int(run.budget_snapshot.get("actions", 0)):
                await stop_run_for_budget(session, run, "run_action_limit")
                await session.commit()
                raise AppError(409, "run_action_budget_exhausted", "批次外部动作预算已经用完。")
        action_id = uuid4()
        encrypted = crypto.encrypt_json(payload, record_id=action_id, field="payload")
        snapshot = policy_snapshot(automation)
        if request.template_id is not None:
            template = await session.get(MessageTemplate, request.template_id)
            if template is not None:
                snapshot["template_version"] = template.version
        action = AutomationAction(
            id=action_id,
            run_id=request.run_id,
            position_id=request.position_id,
            template_id=request.template_id,
            evaluation_job_id=request.evaluation_job_id,
            kind=request.kind,
            target_hmac=crypto.identifier_hmac(request.target_external_id),
            idempotency_key=hashlib.sha256(f"approval:{item.id}".encode()).hexdigest(),
            trigger_source="user_approval",
            policy_snapshot=snapshot,
            payload_ciphertext=encrypted.ciphertext,
            payload_nonce=encrypted.nonce,
            key_version=encrypted.key_version,
            status="planned",
        )
        session.add(action)
        await session.flush()
        item.related_action_id = action.id
    item.status = decision
    item.decision_at = now_utc()
    await session.commit()
    return approval_read(item, crypto)


async def notification_read_rows(session: AsyncSession) -> list[NotificationRead]:
    rows = (
        await session.scalars(select(Notification).order_by(Notification.created_at.desc()))
    ).all()
    return [NotificationRead.model_validate(row) for row in rows]


def conversation_read(
    row: Conversation, messages: list[ConversationMessage], crypto: EncryptionService
) -> ConversationRead:
    output: list[ConversationMessageRead] = []
    for message in messages:
        try:
            body = crypto.decrypt(
                message.ciphertext,
                message.nonce,
                record_id=message.id,
                field="body",
                key_version=message.key_version,
            )
            decryptable = True
        except AppError:
            body = None
            decryptable = False
        output.append(
            ConversationMessageRead(
                id=message.id,
                conversation_id=message.conversation_id,
                sender=message.sender,
                direction=message.direction,
                platform_time=message.platform_time,
                synced_at=message.synced_at,
                body=body,
                decryptable=decryptable,
                intent=message.intent,
                status=message.status,
            )
        )
    return ConversationRead(
        id=row.id,
        position_id=row.position_id,
        platform=row.platform,
        status=row.status,
        follow_up_sent_at=row.follow_up_sent_at,
        messages=output,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def calendar_read(
    row: CalendarEvent, crypto: EncryptionService, *, conflict: bool
) -> CalendarEventRead:
    try:
        details = crypto.decrypt_json(
            row.details_ciphertext,
            row.nonce,
            record_id=row.id,
            field="details",
            key_version=row.key_version,
        )
    except AppError:
        details = None
    return CalendarEventRead(
        id=row.id,
        position_id=row.position_id,
        kind=row.kind,
        status=row.status,
        start_at=row.start_at,
        end_at=row.end_at,
        timezone=row.timezone,
        details=details,
        supersedes_id=row.supersedes_id,
        conflict=conflict,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


async def create_calendar_candidate(
    session: AsyncSession,
    settings: Settings,
    *,
    position_id: UUID,
    candidate: InterviewCandidate,
    supersedes_id: UUID | None = None,
) -> CalendarEventRead | ApprovalRead:
    crypto = EncryptionService.from_settings(settings)
    position = await session.get(Position, position_id)
    if position is None:
        raise AppError(404, "position_not_found", "未找到关联岗位。")
    if (
        not candidate.timezone_certain
        or not candidate.timezone
        or (candidate.action != "cancel" and len(candidate.utc_candidates) != 1)
    ):
        approval = await create_approval(
            session,
            crypto,
            kind="ambiguous_interview_time",
            source="inbound_message",
            summary="面试时间存在歧义，需要人工确认。",
            payload=candidate.model_dump(mode="json"),
            position_id=position_id,
        )
        await session.commit()
        return approval_read(approval, crypto)
    if candidate.action in {"change", "cancel"} and supersedes_id is None:
        raise AppError(422, "calendar_source_required", "改期或取消必须引用原日程。")
    original = await session.get(CalendarEvent, supersedes_id) if supersedes_id else None
    if supersedes_id and original is None:
        raise AppError(404, "calendar_event_not_found", "未找到原日程。")
    start_at = candidate.utc_candidates[0] if candidate.utc_candidates else original.start_at  # type: ignore[union-attr]
    event_id = uuid4()
    details = crypto.encrypt_json(
        {
            "raw_time_expression": candidate.raw_time_expression,
            "location": candidate.location,
            "meeting_link": candidate.meeting_link,
            "contact": candidate.contact,
            "requested_action": candidate.action,
        },
        record_id=event_id,
        field="details",
    )
    event = CalendarEvent(
        id=event_id,
        position_id=position_id,
        kind={
            "create": "interview",
            "change": "interview_reschedule",
            "cancel": "interview_cancel",
        }[candidate.action],
        status="pending",
        start_at=start_at,
        end_at=start_at + timedelta(hours=1) if start_at else None,
        timezone=candidate.timezone,
        details_ciphertext=details.ciphertext,
        nonce=details.nonce,
        key_version=details.key_version,
        supersedes_id=supersedes_id,
    )
    conflict = False
    if event.start_at and event.end_at:
        conflict = bool(
            await session.scalar(
                select(func.count(CalendarEvent.id)).where(
                    CalendarEvent.status.in_(("pending", "confirmed")),
                    CalendarEvent.start_at < event.end_at,
                    CalendarEvent.end_at > event.start_at,
                )
            )
        )
    session.add(event)
    await safe_notification(
        session,
        type_="interview_invitation",
        summary="收到面试时间建议，确认前不会回复招聘者。",
        dedupe_key=f"calendar:{event.id}",
        position_id=position_id,
        target_url="/automation/calendar",
    )
    await session.commit()
    return calendar_read(event, crypto, conflict=conflict)


async def confirm_calendar_candidate(
    session: AsyncSession,
    settings: Settings,
    event_id: UUID,
) -> CalendarEventRead:
    crypto = EncryptionService.from_settings(settings)
    event = await session.scalar(
        select(CalendarEvent).where(CalendarEvent.id == event_id).with_for_update()
    )
    if event is None:
        raise AppError(404, "calendar_event_not_found", "未找到该日程。")
    if event.status != "pending":
        return calendar_read(event, crypto, conflict=False)
    automation = await session.scalar(
        select(AutomationSettings)
        .where(AutomationSettings.singleton_key == "local")
        .with_for_update()
    )
    if automation is None or not automation.enabled or automation.emergency_stopped:
        raise AppError(409, "automation_disabled", "自动化已停止，不能创建面试回复动作。")
    if not within_window(automation):
        raise AppError(409, "outside_allowed_window", "请在允许时段确认并回复面试安排。")
    details = crypto.decrypt_json(
        event.details_ciphertext,
        event.nonce,
        record_id=event.id,
        field="details",
        key_version=event.key_version,
    )
    requested_action = str(details.get("requested_action", "create"))
    if requested_action not in {"create", "change", "cancel"}:
        raise AppError(409, "calendar_action_invalid", "日程变更语义无效，已停止回复。")
    conversation = await session.scalar(
        select(Conversation)
        .where(
            Conversation.position_id == event.position_id,
            Conversation.status.in_(("active", "manual_required")),
        )
        .order_by(Conversation.updated_at.desc())
        .limit(1)
    )
    if conversation is None:
        raise AppError(409, "conversation_required", "缺少关联沟通，不能创建可追溯回复。")
    thread_id = crypto.decrypt(
        conversation.encrypted_thread_id,
        conversation.thread_nonce,
        record_id=conversation.id,
        field="thread_id",
        key_version=conversation.key_version,
    )
    action_kind = {
        "create": "confirm_interview",
        "change": "change_interview",
        "cancel": "cancel_interview",
    }[requested_action]
    reply_message = {
        "create": "我已确认该面试安排。",
        "change": "我已确认改期后的面试安排。",
        "cancel": "我已确认取消该面试安排。",
    }[requested_action]
    action_id = uuid4()
    action_payload: dict[str, Any] = {
        "position_id": str(event.position_id) if event.position_id else None,
        "kind": action_kind,
        "target_external_id": thread_id,
        "trigger_source": "calendar_user_confirmation",
        "outreach": {"message": reply_message, "claims": [], "forbidden_flags": []},
        "logical_period": f"calendar:{event.id}",
        "calendar_event_id": str(event.id),
    }
    encrypted = crypto.encrypt_json(action_payload, record_id=action_id, field="payload")
    action = AutomationAction(
        id=action_id,
        position_id=event.position_id,
        kind=action_kind,
        target_hmac=crypto.identifier_hmac(thread_id),
        idempotency_key=hashlib.sha256(
            f"calendar-confirm:{event.id}:{requested_action}".encode()
        ).hexdigest(),
        trigger_source="calendar_user_confirmation",
        policy_snapshot=policy_snapshot(automation),
        payload_ciphertext=encrypted.ciphertext,
        payload_nonce=encrypted.nonce,
        key_version=encrypted.key_version,
        status="planned",
    )
    session.add(action)
    if requested_action == "cancel":
        event.status = "applied"
    else:
        event.kind = "interview"
        event.status = "confirmed"
    if event.supersedes_id:
        original = await session.get(CalendarEvent, event.supersedes_id)
        if original is not None:
            original.status = "cancelled" if requested_action == "cancel" else "superseded"
    await session.commit()
    return calendar_read(event, crypto, conflict=False)


async def sync_readonly_job(
    session: AsyncSession,
    settings: Settings,
    *,
    external_id: str,
    source_url: str,
    jd_text: str,
    title: str | None,
    company: str | None,
    location: str | None,
    salary_min: int | None = None,
    salary_max: int | None = None,
    experience: str | None = None,
    education: str | None = None,
) -> dict[str, Any]:
    """Persist an explicitly requested BOSS read without starting automation."""
    del salary_min, salary_max, experience, education
    parsed = urlsplit(source_url)
    path_match = re.fullmatch(r"/job_detail/([-0-9A-Za-z_~]{6,})\.html", parsed.path)
    if (
        parsed.scheme != "https"
        or parsed.netloc != "www.zhipin.com"
        or parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
        or path_match is None
        or path_match.group(1) != external_id
    ):
        raise AppError(422, "origin_or_identity_not_allowed", "岗位来源或身份不符合只读同步规则。")
    if not jd_text:
        raise AppError(422, "jd_too_short", "只读岗位正文不能为空。")
    if len(jd_text) > settings.max_jd_characters:
        raise AppError(
            422,
            "jd_too_long",
            f"JD 最多允许 {settings.max_jd_characters} 个字符。",
        )
    crypto = EncryptionService.from_settings(settings)
    external_hmac = crypto.identifier_hmac(external_id)
    mapping = await session.scalar(
        select(PlatformPosition).where(
            PlatformPosition.platform == "boss",
            PlatformPosition.external_id_hmac == external_hmac,
        )
    )
    created = mapping is None
    if mapping is None:
        position = Position(
            jd_text=jd_text,
            title=title,
            company=company,
            location=location,
            application_status="saved",
        )
        session.add(position)
        await session.flush()
        mapping_id = uuid4()
        encrypted_id = crypto.encrypt(external_id, record_id=mapping_id, field="external_id")
        mapping = PlatformPosition(
            id=mapping_id,
            position_id=position.id,
            platform="boss",
            external_id_hmac=external_hmac,
            encrypted_external_id=encrypted_id.ciphertext,
            external_id_nonce=encrypted_id.nonce,
            key_version=encrypted_id.key_version,
            source_url=source_url,
            source_task_ids=[],
        )
        session.add(mapping)
        await session.flush()
    else:
        position = await session.get(Position, mapping.position_id)
        if position is None:
            raise AppError(409, "position_mapping_invalid", "岗位映射缺少关联岗位。")
        position.jd_text = jd_text
        position.title = title or position.title
        position.company = company or position.company
        position.location = location or position.location
        mapping.source_url = source_url
        mapping.last_seen_at = now_utc()

    content_hash = hashlib.sha256(jd_text.encode()).hexdigest()
    existing_version = await session.scalar(
        select(JobVersion).where(
            JobVersion.platform_position_id == mapping.id,
            JobVersion.content_hash == content_hash,
        )
    )
    if existing_version is not None:
        await session.commit()
        return {
            "status": "duplicate",
            "position_id": str(position.id),
            "version_id": str(existing_version.id),
        }

    version_id = uuid4()
    encrypted_jd = crypto.encrypt(jd_text, record_id=version_id, field="jd")
    version = JobVersion(
        id=version_id,
        platform_position_id=mapping.id,
        evaluation_job_id=None,
        content_hash=content_hash,
        ciphertext=encrypted_jd.ciphertext,
        nonce=encrypted_jd.nonce,
        key_version=encrypted_jd.key_version,
    )
    session.add(version)
    await session.commit()
    return {
        "status": "created" if created else "updated",
        "position_id": str(position.id),
        "version_id": str(version.id),
    }


async def discover_job(
    session: AsyncSession,
    settings: Settings,
    *,
    run_id: UUID | None = None,
    search_task_id: UUID,
    external_id: str,
    source_url: str,
    jd_text: str,
    title: str | None,
    company: str | None,
    location: str | None,
    salary_min: int | None = None,
    salary_max: int | None = None,
    experience: str | None = None,
    education: str | None = None,
) -> dict[str, Any]:
    crypto = EncryptionService.from_settings(settings)
    automation = await session.scalar(
        select(AutomationSettings)
        .where(AutomationSettings.singleton_key == "local")
        .with_for_update()
    )
    goal_run = await session.get(AutomationRun, run_id) if run_id else None
    from app.agent.service import goal_run_allowed, goal_window_allowed

    goal_allowed = bool(goal_run and await goal_run_allowed(session, goal_run))
    if (
        automation is None
        or (not automation.enabled and not goal_allowed)
        or automation.emergency_stopped
        or not (goal_window_allowed(automation) if goal_allowed else within_window(automation))
    ):
        raise AppError(409, "outside_allowed_window", "当前不允许发现并评估新岗位。")
    if goal_run and goal_run.agent_goal_id is not None and not goal_allowed:
        raise AppError(409, "goal_stopped", "目标已暂停或计划已变化。")
    if goal_run and goal_run.search_task_id != search_task_id:
        raise AppError(422, "task_mismatch", "搜索任务与批次不匹配。")
    run: AutomationRun | None = None
    if run_id is not None:
        run = await session.scalar(
            select(AutomationRun).where(AutomationRun.id == run_id).with_for_update()
        )
        if run is None:
            raise AppError(404, "run_not_found", "未找到关联批次。")
        if run.status not in {"planned", "running"}:
            return {"status": "budget_stopped", "reason": run.stop_reason or "run_not_active"}
        if run_duration_exhausted(run):
            await stop_run_for_budget(session, run, "run_duration_seconds")
            await session.commit()
            return {"status": "budget_stopped", "reason": "run_duration_seconds"}
        discovered_count = int((run.counts or {}).get("discovered", 0))
        if discovered_count >= int(run.budget_snapshot.get("jobs", 0)):
            await stop_run_for_budget(session, run, "run_job_limit")
            await session.commit()
            return {"status": "budget_stopped", "reason": "run_job_limit"}
    task = await session.get(SearchTask, search_task_id)
    if task is None or not task.enabled:
        raise AppError(409, "search_task_disabled", "搜索任务不存在或未启用。")
    if not source_url.startswith("https://www.zhipin.com/"):
        raise AppError(422, "origin_not_allowed", "来源 URL 不在允许的 BOSS HTTPS Origin。")
    validate_jd(jd_text, settings)
    if company and any(blocked.lower() in company.lower() for blocked in task.excluded_companies):
        await increment_run_count(session, run_id, "discovered")
        await session.commit()
        return {"status": "filtered", "reason": "excluded_company"}
    if task.keywords and not any(
        keyword.lower() in f"{title or ''}\n{jd_text}".lower() for keyword in task.keywords
    ):
        await increment_run_count(session, run_id, "discovered")
        await session.commit()
        return {"status": "filtered", "reason": "keyword_mismatch"}
    if task.city and location and task.city.lower() not in location.lower():
        await increment_run_count(session, run_id, "discovered")
        await session.commit()
        return {"status": "filtered", "reason": "city_mismatch"}
    if task.salary_min is not None or task.salary_max is not None:
        if salary_min is None or salary_max is None:
            await increment_run_count(session, run_id, "discovered")
            await session.commit()
            return {"status": "filtered", "reason": "salary_unknown"}
        if (task.salary_min is not None and salary_max < task.salary_min) or (
            task.salary_max is not None and salary_min > task.salary_max
        ):
            await increment_run_count(session, run_id, "discovered")
            await session.commit()
            return {"status": "filtered", "reason": "salary_mismatch"}
    if task.experience:
        if not experience:
            await increment_run_count(session, run_id, "discovered")
            await session.commit()
            return {"status": "filtered", "reason": "experience_unknown"}
        if task.experience.casefold() not in experience.casefold():
            await increment_run_count(session, run_id, "discovered")
            await session.commit()
            return {"status": "filtered", "reason": "experience_mismatch"}
    if task.education:
        if not education:
            await increment_run_count(session, run_id, "discovered")
            await session.commit()
            return {"status": "filtered", "reason": "education_unknown"}
        if task.education.casefold() not in education.casefold():
            await increment_run_count(session, run_id, "discovered")
            await session.commit()
            return {"status": "filtered", "reason": "education_mismatch"}
    external_hmac = crypto.identifier_hmac(external_id)
    mapping = await session.scalar(
        select(PlatformPosition).where(
            PlatformPosition.platform == "boss",
            PlatformPosition.external_id_hmac == external_hmac,
        )
    )
    content_hash = hashlib.sha256(jd_text.encode()).hexdigest()
    if mapping is not None:
        mapping.last_seen_at = now_utc()
        task_id = str(task.id)
        if task_id not in mapping.source_task_ids:
            mapping.source_task_ids = [*mapping.source_task_ids, task_id]
        existing_version = await session.scalar(
            select(JobVersion).where(
                JobVersion.platform_position_id == mapping.id,
                JobVersion.content_hash == content_hash,
            )
        )
        if existing_version is not None:
            await increment_run_count(session, run_id, "discovered")
            await session.commit()
            return {
                "status": "duplicate",
                "position_id": str(mapping.position_id),
                "version_id": str(existing_version.id),
            }
        position = await session.get(Position, mapping.position_id)
        assert position is not None
        position.jd_text = jd_text
        position.title = title or position.title
        position.company = company or position.company
        position.location = location or position.location
    else:
        position = Position(
            jd_text=jd_text,
            title=title,
            company=company,
            location=location,
            application_status="saved",
        )
        session.add(position)
        await session.flush()
        mapping_id = uuid4()
        encrypted_id = crypto.encrypt(external_id, record_id=mapping_id, field="external_id")
        mapping = PlatformPosition(
            id=mapping_id,
            position_id=position.id,
            platform="boss",
            external_id_hmac=external_hmac,
            encrypted_external_id=encrypted_id.ciphertext,
            external_id_nonce=encrypted_id.nonce,
            key_version=encrypted_id.key_version,
            source_url=source_url,
            source_task_ids=[str(task.id)],
        )
        session.add(mapping)
        await session.flush()
    if goal_allowed:
        await increment_run_count(session, run_id, "discovered")
        await session.commit()
        return {"status": "created", "position_id": str(position.id)}
    budget_usage = await daily_evaluation_budget_usage(session, automation)
    budget_reason = daily_evaluation_budget_reason(budget_usage, automation)
    if budget_reason is not None:
        if run is not None:
            await stop_run_for_budget(session, run, budget_reason)
        await session.commit()
        return {"status": "budget_stopped", "reason": budget_reason}
    profile = await session.scalar(select(UserProfile).where(UserProfile.singleton_key == "local"))
    if profile is None:
        raise AppError(409, "profile_required", "请先创建用户画像，再评估发现岗位。")
    provider_budget, input_budget, output_budget = evaluation_job_budgets(
        budget_usage, automation, settings
    )
    if provider_budget <= 0 or input_budget + output_budget <= 0:
        reason = "provider_requests" if provider_budget <= 0 else "cost_usd"
        if run is not None:
            await stop_run_for_budget(session, run, reason)
        await session.commit()
        return {"status": "budget_stopped", "reason": reason}
    job_id = uuid4()
    job = EvaluationJob(
        id=job_id,
        position_id=position.id,
        automation_run_id=run_id,
        idempotency_key=hashlib.sha256(f"boss:{external_hmac}:{content_hash}".encode()).hexdigest(),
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
    job.provider_request_budget = provider_budget
    job.input_token_budget = input_budget
    job.output_token_budget = output_budget
    session.add(job)
    version_id = uuid4()
    encrypted_jd = crypto.encrypt(jd_text, record_id=version_id, field="jd")
    version = JobVersion(
        id=version_id,
        platform_position_id=mapping.id,
        evaluation_job_id=job.id,
        content_hash=content_hash,
        ciphertext=encrypted_jd.ciphertext,
        nonce=encrypted_jd.nonce,
        key_version=encrypted_jd.key_version,
    )
    session.add(version)
    task.last_run_at = now_utc()
    await increment_run_count(session, run_id, "discovered")
    await session.commit()
    return {
        "status": "created",
        "position_id": str(position.id),
        "evaluation_job_id": str(job.id),
        "version_id": str(version.id),
    }


async def increment_run_count(session: AsyncSession, run_id: UUID | None, field: str) -> None:
    if run_id is None:
        return
    run = await session.get(AutomationRun, run_id)
    if run is None:
        return
    counts = dict(run.counts)
    counts[field] = int(counts.get(field, 0)) + 1
    run.counts = counts


async def sync_message(
    session: AsyncSession,
    settings: Settings,
    *,
    position_id: UUID,
    external_thread_id: str,
    external_message_id: str,
    recruiter_id: str,
    recruiter_metadata: dict[str, Any],
    sender: str,
    direction: str,
    platform_time: datetime,
    body: str,
    intent: InboundIntent | None,
    allow_automation: bool = True,
) -> ConversationMessageRead:
    crypto = EncryptionService.from_settings(settings)
    if await session.get(Position, position_id) is None:
        raise AppError(404, "position_not_found", "未找到关联岗位。")
    thread_hmac = crypto.identifier_hmac(external_thread_id)
    conversation = await session.scalar(
        select(Conversation).where(
            Conversation.platform == "boss",
            Conversation.external_thread_hmac == thread_hmac,
        )
    )
    if conversation is None:
        conversation_id = uuid4()
        thread = crypto.encrypt(external_thread_id, record_id=conversation_id, field="thread_id")
        recruiter = crypto.encrypt_json(
            recruiter_metadata, record_id=conversation_id, field="recruiter"
        )
        conversation = Conversation(
            id=conversation_id,
            position_id=position_id,
            platform="boss",
            external_thread_hmac=thread_hmac,
            encrypted_thread_id=thread.ciphertext,
            thread_nonce=thread.nonce,
            recruiter_hmac=crypto.identifier_hmac(recruiter_id),
            encrypted_recruiter_metadata=recruiter.ciphertext,
            recruiter_nonce=recruiter.nonce,
            key_version=crypto.key_version,
        )
        session.add(conversation)
        await session.flush()
    elif conversation.position_id != position_id:
        raise AppError(409, "conversation_position_mismatch", "会话与岗位映射不一致。")
    message_hmac = crypto.identifier_hmac(external_message_id)
    existing = await session.scalar(
        select(ConversationMessage).where(
            ConversationMessage.conversation_id == conversation.id,
            ConversationMessage.external_message_hmac == message_hmac,
        )
    )
    if existing is not None:
        return conversation_read(conversation, [existing], crypto).messages[0]
    message_id = uuid4()
    encrypted = crypto.encrypt(body, record_id=message_id, field="body")
    message = ConversationMessage(
        id=message_id,
        conversation_id=conversation.id,
        external_message_hmac=message_hmac,
        sender=sender,
        direction=direction,
        platform_time=platform_time.astimezone(UTC),
        ciphertext=encrypted.ciphertext,
        nonce=encrypted.nonce,
        key_version=encrypted.key_version,
        intent=intent.intent if intent else None,
    )
    session.add(message)
    if direction == "inbound" and allow_automation:

        async def escalate(
            kind: str,
            summary: str,
            *,
            count_failure: bool,
        ) -> None:
            await create_approval(
                session,
                crypto,
                kind=kind,
                source="conversation",
                summary=summary,
                payload={
                    "message_id": str(message.id),
                    "intent": intent.intent if intent else "unknown",
                    "confidence": str(intent.confidence) if intent else None,
                    "sensitive_categories": intent.sensitive_categories if intent else [],
                },
                position_id=position_id,
            )
            if count_failure:
                conversation.auto_reply_failures += 1
                if conversation.auto_reply_failures >= 3:
                    conversation.status = "manual_required"

        await session.execute(
            update(AutomationAction)
            .where(
                AutomationAction.position_id == position_id,
                AutomationAction.kind == "send_follow_up",
                AutomationAction.status == "planned",
            )
            .values(status="cancelled", result_code="reply_received", finished_at=now_utc())
        )
        await safe_notification(
            session,
            type_="hr_reply",
            summary="关联岗位收到一条招聘者回复。",
            dedupe_key=f"message:{message_hmac}",
            position_id=position_id,
            target_url="/automation/conversations",
        )
        if conversation.status == "manual_required":
            await escalate(
                "conversation_manual_required",
                "该会话已因连续失败停止自动回复，需要人工处理。",
                count_failure=False,
            )
        elif intent is None:
            await escalate(
                "inbound_unknown",
                "招聘者消息无法可靠分类，需要人工处理。",
                count_failure=True,
            )
        elif intent.sensitive_categories or intent.intent in HIGH_RISK_INTENTS:
            await escalate(
                f"inbound_{intent.intent}",
                "招聘者问题包含高风险或混合敏感内容，需要人工确认后回复。",
                count_failure=intent.intent == "unknown",
            )
        elif intent.confidence < Decimal("0.80"):
            await escalate(
                "inbound_low_confidence",
                "招聘者问题分类置信度不足，需要人工确认后回复。",
                count_failure=True,
            )
        elif intent.intent in LOW_RISK_INTENTS and intent.proposed_reply:
            template = await session.scalar(
                select(MessageTemplate).where(
                    MessageTemplate.kind == "low_risk_reply",
                    MessageTemplate.enabled.is_(True),
                    MessageTemplate.approved_at.is_not(None),
                )
            )
            if template is None:
                await escalate(
                    "low_risk_reply_blocked",
                    "缺少已批准的低风险回复模板，需要人工处理。",
                    count_failure=True,
                )
            else:
                try:
                    queued = await queue_action(
                        session,
                        settings,
                        ActionRequest(
                            position_id=position_id,
                            kind="send_reply",
                            target_external_id=external_thread_id,
                            trigger_source="low_risk_intent",
                            template_id=template.id,
                            outreach=PersonalizedOutreach(
                                message=intent.proposed_reply,
                                claims=intent.claims,
                                forbidden_flags=[],
                            ),
                            logical_period=f"reply:{external_message_id}",
                        ),
                    )
                    if isinstance(queued, ApprovalRead):
                        conversation.auto_reply_failures += 1
                        if conversation.auto_reply_failures >= 3:
                            conversation.status = "manual_required"
                    else:
                        conversation.auto_reply_failures = 0
                except AppError:
                    await escalate(
                        "low_risk_reply_blocked",
                        "自动回复未通过事实或策略门禁，需要人工处理。",
                        count_failure=True,
                    )
        else:
            await escalate(
                "low_risk_reply_blocked",
                "低风险意图缺少可验证回复，需要人工处理。",
                count_failure=True,
            )
    await session.commit()
    return conversation_read(conversation, [message], crypto).messages[0]


async def queue_due_followups(session: AsyncSession, settings: Settings) -> dict[str, int]:
    crypto = EncryptionService.from_settings(settings)
    automation = await session.scalar(
        select(AutomationSettings).where(AutomationSettings.singleton_key == "local")
    )
    if (
        automation is None
        or not automation.enabled
        or automation.emergency_stopped
        or not within_window(automation)
    ):
        return {"queued": 0, "skipped": 0}
    template = await session.scalar(
        select(MessageTemplate).where(
            MessageTemplate.kind == "follow_up",
            MessageTemplate.enabled.is_(True),
            MessageTemplate.approved_at.is_not(None),
        )
    )
    if template is None:
        return {"queued": 0, "skipped": 0}
    conversations = (await session.scalars(select(Conversation))).all()
    queued = 0
    skipped = 0
    for conversation in conversations:
        if conversation.status != "active" or conversation.follow_up_sent_at is not None:
            skipped += 1
            continue
        existing_follow_up = await session.scalar(
            select(func.count(AutomationAction.id)).where(
                AutomationAction.position_id == conversation.position_id,
                AutomationAction.kind == "send_follow_up",
            )
        )
        if int(existing_follow_up or 0) > 0:
            skipped += 1
            continue
        position = await session.get(Position, conversation.position_id)
        if position is None or position.application_status in {"rejected", "withdrawn", "closed"}:
            skipped += 1
            continue
        outbound = await session.scalar(
            select(ConversationMessage)
            .where(
                ConversationMessage.conversation_id == conversation.id,
                ConversationMessage.direction == "outbound",
            )
            .order_by(ConversationMessage.platform_time)
            .limit(1)
        )
        inbound_count = await session.scalar(
            select(func.count(ConversationMessage.id)).where(
                ConversationMessage.conversation_id == conversation.id,
                ConversationMessage.direction == "inbound",
            )
        )
        if (
            outbound is None
            or outbound.platform_time > now_utc() - timedelta(hours=48)
            or int(inbound_count or 0) > 0
        ):
            skipped += 1
            continue
        try:
            thread_id = crypto.decrypt(
                conversation.encrypted_thread_id,
                conversation.thread_nonce,
                record_id=conversation.id,
                field="thread_id",
                key_version=conversation.key_version,
            )
            await queue_action(
                session,
                settings,
                ActionRequest(
                    position_id=conversation.position_id,
                    kind="send_follow_up",
                    target_external_id=thread_id,
                    trigger_source="follow_up_scheduler",
                    template_id=template.id,
                    outreach=PersonalizedOutreach(message=template.body, claims=[]),
                    logical_period=f"fu:{conversation.id.hex}",
                ),
            )
            await safe_notification(
                session,
                type_="follow_up_due",
                summary="关联岗位已达到单次跟进时间，请在自动发送前查看。",
                dedupe_key=f"follow-up:{conversation.id}",
                position_id=conversation.position_id,
                target_url="/automation/conversations",
            )
            await session.commit()
            queued += 1
        except AppError:
            skipped += 1
    return {"queued": queued, "skipped": skipped}


async def delete_conversation_messages(
    session: AsyncSession,
    *,
    conversation_id: UUID | None = None,
    message_id: UUID | None = None,
    position_id: UUID | None = None,
) -> int:
    statement = delete(ConversationMessage)
    if message_id is not None:
        statement = statement.where(ConversationMessage.id == message_id)
    elif conversation_id is not None:
        statement = statement.where(ConversationMessage.conversation_id == conversation_id)
    elif position_id is not None:
        ids = select(Conversation.id).where(Conversation.position_id == position_id)
        statement = statement.where(ConversationMessage.conversation_id.in_(ids))
    result = await session.execute(statement)
    await session.commit()
    return int(cast(Any, result).rowcount or 0)
