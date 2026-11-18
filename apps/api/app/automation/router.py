from __future__ import annotations

import contextlib
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Annotated, Any, cast
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.automation.auth import (
    create_pairing_code,
    exchange_pairing_code,
    refresh_access_token,
    require_companion,
    require_companion_for_revoke,
    revoke_companion_credential,
)
from app.automation.crypto import EncryptionService
from app.automation.schemas import (
    ActionClaim,
    ActionRead,
    ActionRequest,
    ActionResult,
    ApprovalDecision,
    ApprovalRead,
    AttachmentApprovalRequest,
    AttachmentPayload,
    AutomationReadiness,
    AutomationRunCreate,
    AutomationRunRead,
    AutomationSettingsRead,
    AutomationSettingsWrite,
    CalendarAgendaItem,
    CalendarEventRead,
    CompanionEventWrite,
    CompanionTokenRead,
    ConnectorEnable,
    ConnectorPausedEvent,
    ConversationRead,
    EmergencyStop,
    Heartbeat,
    InterviewDetectedEvent,
    JobDiscoveredEvent,
    MessageSyncedEvent,
    MessageTemplateRead,
    MessageTemplateWrite,
    NotificationRead,
    PairingCodeRead,
    PairingRequest,
    PipelineItem,
    ReadonlyJobSyncedEvent,
    ReadonlyMessageSyncedEvent,
    SearchTaskRead,
    SearchTaskWrite,
    StatsRead,
    TimelineEvent,
    TokenRefresh,
)
from app.automation.service import (
    CONNECTOR_VERSION,
    action_read,
    analyze_inbound_content,
    approval_read,
    calendar_read,
    claim_action,
    complete_action,
    confirm_calendar_candidate,
    conversation_read,
    create_calendar_candidate,
    create_run,
    create_search_task,
    create_template,
    decide_approval,
    delete_conversation_messages,
    delete_search_task,
    discover_job,
    emergency_stop,
    ensure_due_scheduled_runs,
    get_or_create_settings,
    notification_read_rows,
    now_utc,
    queue_action,
    queue_due_followups,
    queue_eligible_outreach,
    readiness,
    safe_notification,
    search_task_read,
    set_connector_enabled,
    settings_read,
    sync_message,
    sync_readonly_job,
    template_read,
    update_search_task,
    update_settings,
    update_template,
)
from app.core.config import Settings, get_settings
from app.core.database import get_session
from app.core.errors import AppError
from app.models import (
    ApprovalItem,
    AutomationAction,
    AutomationRun,
    AutomationSettings,
    CalendarEvent,
    CompanionCredential,
    CompanionEvent,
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
)
from app.position.stages import APPLICATIONS, STAGES, Scope, Stage, filters, historical_status

router = APIRouter(prefix="/automation", tags=["automation"])
companion_router = APIRouter(prefix="/companion", tags=["companion"])


@router.get("/settings", response_model=AutomationSettingsRead)
async def get_automation_settings(
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> AutomationSettingsRead:
    result = await settings_read(session, settings)
    await session.commit()
    return result


@router.put("/settings", response_model=AutomationSettingsRead)
async def put_automation_settings(
    payload: AutomationSettingsWrite,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> AutomationSettingsRead:
    return await update_settings(session, settings, payload)


@router.get("/settings/readiness", response_model=AutomationReadiness)
async def get_automation_readiness(
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> AutomationReadiness:
    configured, missing = await readiness(session, settings)
    return AutomationReadiness(configured=configured, missing=missing)


@router.post("/settings/connector", response_model=AutomationSettingsRead)
async def post_connector_enabled(
    payload: ConnectorEnable,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> AutomationSettingsRead:
    return await set_connector_enabled(session, settings, payload.enabled)


@router.post("/emergency-stop", response_model=AutomationSettingsRead)
async def post_emergency_stop(
    payload: EmergencyStop,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> AutomationSettingsRead:
    return await emergency_stop(session, settings, payload.stopped)


@router.get("/search-tasks", response_model=list[SearchTaskRead])
async def list_search_tasks(session: AsyncSession = Depends(get_session)) -> list[SearchTaskRead]:
    rows = (await session.scalars(select(SearchTask).order_by(SearchTask.created_at))).all()
    return [search_task_read(row) for row in rows]


@router.post("/search-tasks", response_model=SearchTaskRead, status_code=201)
async def post_search_task(
    payload: SearchTaskWrite, session: AsyncSession = Depends(get_session)
) -> SearchTaskRead:
    return await create_search_task(session, payload)


@router.put("/search-tasks/{task_id}", response_model=SearchTaskRead)
async def put_search_task(
    task_id: UUID,
    payload: SearchTaskWrite,
    session: AsyncSession = Depends(get_session),
) -> SearchTaskRead:
    return await update_search_task(session, task_id, payload)


@router.delete("/search-tasks/{task_id}", status_code=204)
async def remove_search_task(
    task_id: UUID, session: AsyncSession = Depends(get_session)
) -> Response:
    await delete_search_task(session, task_id)
    return Response(status_code=204)


@router.get("/templates", response_model=list[MessageTemplateRead])
async def list_templates(session: AsyncSession = Depends(get_session)) -> list[MessageTemplateRead]:
    rows = (
        await session.scalars(select(MessageTemplate).order_by(MessageTemplate.created_at))
    ).all()
    return [template_read(row) for row in rows]


@router.post("/templates", response_model=MessageTemplateRead, status_code=201)
async def post_template(
    payload: MessageTemplateWrite, session: AsyncSession = Depends(get_session)
) -> MessageTemplateRead:
    return await create_template(session, payload)


@router.put("/templates/{template_id}", response_model=MessageTemplateRead)
async def put_template(
    template_id: UUID,
    payload: MessageTemplateWrite,
    session: AsyncSession = Depends(get_session),
) -> MessageTemplateRead:
    return await update_template(session, template_id, payload)


@router.get("/runs", response_model=list[AutomationRunRead])
async def list_runs(session: AsyncSession = Depends(get_session)) -> list[AutomationRunRead]:
    rows = (
        await session.scalars(select(AutomationRun).order_by(AutomationRun.created_at.desc()))
    ).all()
    return [AutomationRunRead.model_validate(row) for row in rows]


@router.post("/runs", response_model=AutomationRunRead, status_code=201)
async def post_run(
    payload: AutomationRunCreate,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> AutomationRunRead:
    return await create_run(session, settings, payload)


@router.post("/runs/followups", response_model=dict[str, int])
async def post_due_followups(
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, int]:
    return await queue_due_followups(session, settings)


@router.post("/runs/{run_id}/pause", response_model=AutomationRunRead)
async def pause_run(
    run_id: UUID, session: AsyncSession = Depends(get_session)
) -> AutomationRunRead:
    run = await session.get(AutomationRun, run_id)
    if run is None:
        raise AppError(404, "run_not_found", "未找到该批次。")
    if run.status in {"planned", "running"}:
        run.status = "paused"
        run.stop_reason = "user_paused"
        run.finished_at = now_utc()
        await session.execute(
            update(AutomationAction)
            .where(AutomationAction.run_id == run.id, AutomationAction.status == "planned")
            .values(status="cancelled", result_code="batch_paused", finished_at=now_utc())
        )
        await session.commit()
    return AutomationRunRead.model_validate(run)


@router.get("/actions", response_model=list[ActionRead])
async def list_actions(
    status_filter: Annotated[str | None, Query(alias="status")] = None,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> list[ActionRead]:
    crypto = EncryptionService.from_settings(settings)
    statement = select(AutomationAction).order_by(AutomationAction.created_at.desc())
    if status_filter:
        statement = statement.where(AutomationAction.status == status_filter)
    rows = (await session.scalars(statement)).all()
    return [action_read(row, crypto, include_payload=True) for row in rows]


@router.post("/actions", response_model=ActionRead | ApprovalRead, status_code=201)
async def post_action(
    payload: ActionRequest,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> ActionRead | ApprovalRead:
    return await queue_action(session, settings, payload)


@router.get("/pipeline", response_model=list[PipelineItem])
async def get_pipeline(
    scope: Scope | None = None,
    stage: Stage | None = None,
    application_status: str | None = None,
    query: str | None = None,
    session: AsyncSession = Depends(get_session),
) -> list[PipelineItem]:
    statement = (
        select(Position, EvaluationResult)
        .outerjoin(EvaluationResult, EvaluationResult.job_id == Position.latest_succeeded_job_id)
        .order_by(Position.updated_at.desc())
    )
    statement = statement.where(*filters(scope, stage, query))
    if application_status:
        statement = statement.where(Position.application_status == application_status)
    if query:
        pattern = f"%{query}%"
        statement = statement.where(Position.title.ilike(pattern) | Position.company.ilike(pattern))
    rows = (await session.execute(statement)).all()
    return [
        PipelineItem(
            id=position.id,
            title=position.title,
            company=position.company,
            application_status=position.application_status,
            latest_score=result.total_score if result else None,
            recommendation=result.recommendation if result else None,
            updated_at=position.updated_at,
        )
        for position, result in rows
    ]


@router.get("/pipeline/{position_id}/timeline", response_model=list[TimelineEvent])
async def get_timeline(
    position_id: UUID,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> list[TimelineEvent]:
    if await session.get(Position, position_id) is None:
        raise AppError(404, "position_not_found", "未找到该岗位。")
    crypto = EncryptionService.from_settings(settings)
    events: list[TimelineEvent] = []

    platform_positions = (
        await session.scalars(
            select(PlatformPosition).where(PlatformPosition.position_id == position_id)
        )
    ).all()
    for mapping in platform_positions:
        events.append(
            TimelineEvent(
                id=f"discovery:{mapping.id}",
                type="discovery",
                status="discovered",
                occurred_at=mapping.first_discovered_at,
                safe_summary=f"由 {mapping.platform} Connector 发现岗位",
            )
        )
        versions = (
            await session.scalars(
                select(JobVersion).where(JobVersion.platform_position_id == mapping.id)
            )
        ).all()
        for version in versions:
            events.append(
                TimelineEvent(
                    id=f"job-version:{version.id}",
                    type="job_version",
                    status="captured",
                    occurred_at=version.captured_at,
                    safe_summary="已保存岗位描述版本并关联评估",
                    evaluation_job_id=version.evaluation_job_id,
                )
            )

    evaluations = (
        await session.scalars(select(EvaluationJob).where(EvaluationJob.position_id == position_id))
    ).all()
    for evaluation in evaluations:
        result = await session.get(EvaluationResult, evaluation.id)
        if result is not None:
            summary = (
                f"评估完成：{result.total_score} 分，证据覆盖率 "
                f"{result.evidence_coverage}，建议 {result.recommendation}"
            )
        elif evaluation.error_code:
            summary = f"评估失败：{evaluation.error_code}"
        else:
            summary = f"评估进度：{evaluation.progress_stage}"
        events.append(
            TimelineEvent(
                id=f"evaluation:{evaluation.id}",
                type="evaluation",
                status=evaluation.status,
                occurred_at=evaluation.finished_at or evaluation.queued_at,
                safe_summary=summary,
                evaluation_job_id=evaluation.id,
                result_code=evaluation.error_code,
            )
        )

    actions = (
        await session.scalars(
            select(AutomationAction).where(AutomationAction.position_id == position_id)
        )
    ).all()
    for action in actions:
        payload: dict[str, Any] | None = None
        with contextlib.suppress(AppError):
            payload = crypto.decrypt_json(
                action.payload_ciphertext,
                action.payload_nonce,
                record_id=action.id,
                field="payload",
                key_version=action.key_version,
            )
        raw_outreach = payload.get("outreach") if payload else None
        outreach = cast(dict[str, Any], raw_outreach) if isinstance(raw_outreach, dict) else None
        raw_message = outreach.get("message") if outreach else None
        actual_content = raw_message if isinstance(raw_message, str) else None
        raw_claims: object = outreach.get("claims", []) if outreach else []
        fact_sources: list[str] = []
        if isinstance(raw_claims, list):
            for raw_claim in cast(list[object], raw_claims):
                if not isinstance(raw_claim, dict):
                    continue
                claim = cast(dict[str, Any], raw_claim)
                source_path = claim.get("source_path")
                if isinstance(source_path, str) and source_path:
                    fact_sources.append(source_path)
        if actual_content is None and payload is not None:
            raw_attachment = payload.get("attachment")
            if isinstance(raw_attachment, dict):
                attachment = cast(dict[str, Any], raw_attachment)
                filename = (
                    str(attachment.get("file_path", "")).replace("\\", "/").rsplit("/", 1)[-1]
                )
                actual_content = f"附件 {filename}，本次发送需确认"
        events.append(
            TimelineEvent(
                id=str(action.id),
                type=action.kind,
                status=action.status,
                occurred_at=action.finished_at or action.created_at,
                safe_summary=(
                    f"外部动作：{action.kind}；结果：{action.result_code or action.status}"
                ),
                evaluation_job_id=action.evaluation_job_id,
                template_id=action.template_id,
                template_version=action.policy_snapshot.get("template_version"),
                actual_content=actual_content,
                fact_sources=sorted(set(fact_sources)),
                policy_snapshot=action.policy_snapshot,
                result_code=action.result_code,
            )
        )

    approvals = (
        await session.scalars(select(ApprovalItem).where(ApprovalItem.position_id == position_id))
    ).all()
    for approval in approvals:
        readable = approval_read(approval, crypto)
        events.append(
            TimelineEvent(
                id=f"approval:{approval.id}",
                type="approval",
                status=approval.status,
                occurred_at=approval.decision_at or approval.created_at,
                safe_summary=readable.summary or "待确认事项无法使用当前本地密钥解密",
                result_code=approval.kind,
            )
        )

    messages = (
        await session.scalars(
            select(ConversationMessage)
            .join(Conversation, Conversation.id == ConversationMessage.conversation_id)
            .where(Conversation.position_id == position_id)
        )
    ).all()
    for message in messages:
        try:
            body = crypto.decrypt(
                message.ciphertext,
                message.nonce,
                record_id=message.id,
                field="body",
                key_version=message.key_version,
            )
        except AppError:
            body = None
        events.append(
            TimelineEvent(
                id=str(message.id),
                type="message",
                status=message.status,
                occurred_at=message.platform_time,
                safe_summary="收到招聘者消息"
                if message.direction == "inbound"
                else "已发送文字消息",
                actual_content=body,
            )
        )
    calendar = (
        await session.scalars(select(CalendarEvent).where(CalendarEvent.position_id == position_id))
    ).all()
    for item in calendar:
        events.append(
            TimelineEvent(
                id=str(item.id),
                type=item.kind,
                status=item.status,
                occurred_at=item.created_at,
                safe_summary="面试日程发生变化",
            )
        )

    task_ids: set[UUID] = set()
    for mapping in platform_positions:
        for raw_task_id in mapping.source_task_ids:
            try:
                task_ids.add(UUID(str(raw_task_id)))
            except (TypeError, ValueError):
                continue
    if task_ids:
        runs = (
            await session.scalars(
                select(AutomationRun).where(AutomationRun.search_task_id.in_(task_ids))
            )
        ).all()
        for run in runs:
            events.append(
                TimelineEvent(
                    id=f"run:{run.id}",
                    type="automation_run",
                    status=run.status,
                    occurred_at=run.finished_at or run.started_at or run.created_at,
                    safe_summary=f"自动化批次 {run.status}：{run.stop_reason or '无停止原因'}",
                    policy_snapshot=run.budget_snapshot,
                    result_code=run.stop_reason,
                )
            )

    notifications = (
        await session.scalars(select(Notification).where(Notification.position_id == position_id))
    ).all()
    for notification in notifications:
        events.append(
            TimelineEvent(
                id=f"notification:{notification.id}",
                type="notification",
                status="processed" if notification.processed_at else "pending",
                occurred_at=notification.created_at,
                safe_summary=notification.safe_summary,
                result_code=notification.type,
            )
        )

    connector_status = await session.scalar(
        select(ConnectorStatus).where(ConnectorStatus.connector == "boss")
    )
    if connector_status is not None and connector_status.state in {
        "challenge",
        "incompatible",
        "paused",
        "stopped",
    }:
        events.append(
            TimelineEvent(
                id=f"connector:{connector_status.id}:{connector_status.updated_at.isoformat()}",
                type="connector_pause",
                status=connector_status.state,
                occurred_at=connector_status.updated_at,
                safe_summary=(
                    "Connector 已失败关闭："
                    f"{connector_status.compatibility_reason or connector_status.state}"
                ),
                result_code=connector_status.compatibility_reason,
            )
        )
    return sorted(events, key=lambda item: item.occurred_at, reverse=True)


@router.get("/conversations", response_model=list[ConversationRead])
async def list_conversations(
    query: str | None = None,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> list[ConversationRead]:
    crypto = EncryptionService.from_settings(settings)
    conversations = (
        await session.scalars(select(Conversation).order_by(Conversation.updated_at.desc()))
    ).all()
    output: list[ConversationRead] = []
    for conversation in conversations:
        messages = (
            await session.scalars(
                select(ConversationMessage)
                .where(ConversationMessage.conversation_id == conversation.id)
                .order_by(ConversationMessage.platform_time)
            )
        ).all()
        item = conversation_read(conversation, list(messages), crypto)
        if query and not any(message.body and query in message.body for message in item.messages):
            continue
        output.append(item)
    return output


@router.get("/conversations/{conversation_id}", response_model=ConversationRead)
async def get_conversation(
    conversation_id: UUID,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> ConversationRead:
    crypto = EncryptionService.from_settings(settings)
    conversation = await session.get(Conversation, conversation_id)
    if conversation is None:
        raise AppError(404, "conversation_not_found", "未找到该沟通记录。")
    messages = (
        await session.scalars(
            select(ConversationMessage)
            .where(ConversationMessage.conversation_id == conversation.id)
            .order_by(ConversationMessage.platform_time)
        )
    ).all()
    return conversation_read(conversation, list(messages), crypto)


@router.post(
    "/conversations/{conversation_id}/attachment-approval",
    response_model=ApprovalRead,
    status_code=201,
)
async def request_attachment_approval(
    conversation_id: UUID,
    payload: AttachmentApprovalRequest,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> ApprovalRead:
    conversation = await session.get(Conversation, conversation_id)
    if conversation is None:
        raise AppError(404, "conversation_not_found", "未找到该沟通记录。")
    crypto = EncryptionService.from_settings(settings)
    target = crypto.decrypt(
        conversation.encrypted_thread_id,
        conversation.thread_nonce,
        record_id=conversation.id,
        field="thread_id",
        key_version=conversation.key_version,
    )
    # A new selection replaces prior approvals for this conversation, never sends.
    pending = (
        await session.scalars(
            select(ApprovalItem)
            .where(
                ApprovalItem.kind == "send_attachment",
                ApprovalItem.position_id == conversation.position_id,
                ApprovalItem.status == "pending",
            )
            .with_for_update()
        )
    ).all()
    for item in pending:
        data = crypto.decrypt_json(
            item.payload_ciphertext,
            item.payload_nonce,
            record_id=item.id,
            field="payload",
            key_version=item.key_version,
        )
        if data.get("attachment", {}).get("conversation_id") == str(conversation.id):
            item.status = "rejected"
            item.decision_at = now_utc()
    planned = (
        await session.scalars(
            select(AutomationAction)
            .where(
                AutomationAction.kind == "send_attachment",
                AutomationAction.position_id == conversation.position_id,
                AutomationAction.status == "planned",
            )
            .with_for_update()
        )
    ).all()
    for action in planned:
        data = crypto.decrypt_json(
            action.payload_ciphertext,
            action.payload_nonce,
            record_id=action.id,
            field="payload",
            key_version=action.key_version,
        )
        if data.get("attachment", {}).get("conversation_id") == str(conversation.id):
            action.status = "cancelled"
            action.result_code = "attachment_selection_changed"
            action.finished_at = now_utc()
    result = await queue_action(
        session,
        settings,
        ActionRequest(
            position_id=conversation.position_id,
            kind="send_attachment",
            target_external_id=target,
            trigger_source="user_attachment_selection",
            attachment=AttachmentPayload(
                **payload.model_dump(),
                recipient_reference=target,
                conversation_id=conversation.id,
                recipient_identity=conversation.recruiter_hmac,
            ),
            logical_period=f"att:{conversation.id.hex}",
        ),
    )
    if not isinstance(result, ApprovalRead):
        raise AppError(500, "attachment_approval_required", "附件必须先经过逐次批准。")
    return result


@router.delete("/conversations/{conversation_id}/messages/{message_id}", status_code=204)
async def remove_message(
    conversation_id: UUID,
    message_id: UUID,
    session: AsyncSession = Depends(get_session),
) -> Response:
    message = await session.get(ConversationMessage, message_id)
    if message is None or message.conversation_id != conversation_id:
        raise AppError(404, "message_not_found", "未找到该消息。")
    await delete_conversation_messages(session, message_id=message_id)
    return Response(status_code=204)


@router.delete("/conversations/position/{position_id}", status_code=204)
async def remove_position_messages(
    position_id: UUID, session: AsyncSession = Depends(get_session)
) -> Response:
    await delete_conversation_messages(session, position_id=position_id)
    return Response(status_code=204)


@router.delete("/conversations", status_code=204)
async def remove_all_messages(session: AsyncSession = Depends(get_session)) -> Response:
    await delete_conversation_messages(session)
    return Response(status_code=204)


@router.get("/approvals", response_model=list[ApprovalRead])
async def list_approvals(
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> list[ApprovalRead]:
    crypto = EncryptionService.from_settings(settings)
    rows = (
        await session.scalars(select(ApprovalItem).order_by(ApprovalItem.created_at.desc()))
    ).all()
    return [approval_read(row, crypto) for row in rows]


@router.post("/approvals/{approval_id}/decision", response_model=ApprovalRead)
async def post_approval_decision(
    approval_id: UUID,
    payload: ApprovalDecision,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> ApprovalRead:
    return await decide_approval(session, settings, approval_id, payload.decision)


@router.get("/calendar", response_model=list[CalendarEventRead])
async def list_calendar(
    start: datetime | None = None,
    end: datetime | None = None,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> list[CalendarEventRead]:
    crypto = EncryptionService.from_settings(settings)
    statement = select(CalendarEvent).order_by(CalendarEvent.start_at)
    if start:
        statement = statement.where(CalendarEvent.end_at >= start.astimezone(UTC))
    if end:
        statement = statement.where(CalendarEvent.start_at <= end.astimezone(UTC))
    rows = (await session.scalars(statement)).all()
    output: list[CalendarEventRead] = []
    for row in rows:
        conflict = False
        if row.start_at and row.end_at:
            conflict = bool(
                await session.scalar(
                    select(func.count(CalendarEvent.id)).where(
                        CalendarEvent.id != row.id,
                        CalendarEvent.status.in_(("pending", "confirmed")),
                        CalendarEvent.start_at < row.end_at,
                        CalendarEvent.end_at > row.start_at,
                    )
                )
            )
        output.append(calendar_read(row, crypto, conflict=conflict))
    return output


@router.get("/calendar/agenda", response_model=list[CalendarAgendaItem])
async def list_calendar_agenda(
    start: datetime | None = None,
    end: datetime | None = None,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> list[CalendarAgendaItem]:
    automation = await session.scalar(
        select(AutomationSettings).where(AutomationSettings.singleton_key == "local")
    )
    timezone = automation.timezone if automation is not None else "UTC"
    calendar = await list_calendar(start=start, end=end, session=session, settings=settings)
    output = [
        CalendarAgendaItem(
            id=f"calendar:{item.id}",
            position_id=item.position_id,
            kind=item.kind,
            status=item.status,
            start_at=item.start_at,
            end_at=item.end_at,
            timezone=item.timezone,
            details=item.details,
            source="calendar",
            conflict=item.conflict,
        )
        for item in calendar
    ]

    conversations = (
        await session.scalars(
            select(Conversation).where(
                Conversation.status == "active",
                Conversation.follow_up_sent_at.is_(None),
            )
        )
    ).all()
    for conversation in conversations:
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
        follow_up_count = await session.scalar(
            select(func.count(AutomationAction.id)).where(
                AutomationAction.position_id == conversation.position_id,
                AutomationAction.kind == "send_follow_up",
            )
        )
        if outbound is None or int(inbound_count or 0) or int(follow_up_count or 0):
            continue
        due_at = outbound.platform_time + timedelta(hours=48)
        if start and due_at < start.astimezone(UTC):
            continue
        if end and due_at > end.astimezone(UTC):
            continue
        output.append(
            CalendarAgendaItem(
                id=f"follow-up:{conversation.id}",
                position_id=conversation.position_id,
                kind="follow_up",
                status="due" if due_at <= now_utc() else "scheduled",
                start_at=due_at,
                end_at=None,
                timezone=timezone,
                details={"conversation_id": str(conversation.id), "once_only": True},
                source="follow_up",
            )
        )

    crypto = EncryptionService.from_settings(settings)
    approvals = (
        await session.scalars(
            select(ApprovalItem)
            .where(ApprovalItem.status == "pending")
            .order_by(ApprovalItem.created_at)
        )
    ).all()
    for approval in approvals:
        if start and approval.created_at < start.astimezone(UTC):
            continue
        if end and approval.created_at > end.astimezone(UTC):
            continue
        readable = approval_read(approval, crypto)
        output.append(
            CalendarAgendaItem(
                id=f"user-task:{approval.id}",
                position_id=approval.position_id,
                kind=approval.kind,
                status="pending",
                start_at=approval.created_at,
                end_at=None,
                timezone=timezone,
                details={"approval_id": str(approval.id), "summary": readable.summary},
                source="user_task",
            )
        )
    return sorted(output, key=lambda item: item.start_at or now_utc())


@router.post("/calendar/{event_id}/confirm", response_model=CalendarEventRead)
async def confirm_calendar_event(
    event_id: UUID,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> CalendarEventRead:
    return await confirm_calendar_candidate(session, settings, event_id)


@router.post("/calendar/{event_id}/cancel", response_model=CalendarEventRead)
async def cancel_calendar_event(
    event_id: UUID,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> CalendarEventRead:
    crypto = EncryptionService.from_settings(settings)
    event = await session.get(CalendarEvent, event_id)
    if event is None:
        raise AppError(404, "calendar_event_not_found", "未找到该日程。")
    event.status = "cancelled"
    await session.commit()
    return calendar_read(event, crypto, conflict=False)


@router.get("/notifications", response_model=list[NotificationRead])
async def list_notifications(
    session: AsyncSession = Depends(get_session),
) -> list[NotificationRead]:
    return await notification_read_rows(session)


@router.post("/notifications/{notification_id}/read", response_model=NotificationRead)
async def read_notification(
    notification_id: UUID, session: AsyncSession = Depends(get_session)
) -> NotificationRead:
    row = await session.get(Notification, notification_id)
    if row is None:
        raise AppError(404, "notification_not_found", "未找到该通知。")
    row.read_at = row.read_at or now_utc()
    await session.commit()
    return NotificationRead.model_validate(row)


@router.post("/notifications/{notification_id}/processed", response_model=NotificationRead)
async def process_notification(
    notification_id: UUID, session: AsyncSession = Depends(get_session)
) -> NotificationRead:
    row = await session.get(Notification, notification_id)
    if row is None:
        raise AppError(404, "notification_not_found", "未找到该通知。")
    row.read_at = row.read_at or now_utc()
    row.processed_at = row.processed_at or now_utc()
    await session.commit()
    return NotificationRead.model_validate(row)


@router.get("/stats", response_model=StatsRead)
async def get_stats(
    days: Annotated[int, Query(ge=1, le=365)] = 30,
    search_task_id: UUID | None = None,
    template_id: UUID | None = None,
    session: AsyncSession = Depends(get_session),
) -> StatsRead:
    end = now_utc()
    start = end - timedelta(days=days)
    population = select(Position.id)
    if search_task_id is not None:
        population = population.join(
            PlatformPosition, PlatformPosition.position_id == Position.id
        ).where(PlatformPosition.source_task_ids.contains([str(search_task_id)]))
    if template_id is not None:
        population = population.join(
            AutomationAction, AutomationAction.position_id == Position.id
        ).where(
            AutomationAction.kind == "send_outreach",
            AutomationAction.template_id == template_id,
        )
    population_ids = population.distinct().subquery()
    discovered = await session.scalar(
        select(func.count(func.distinct(PlatformPosition.position_id))).where(
            PlatformPosition.position_id.in_(select(population_ids.c.id)),
            PlatformPosition.first_discovered_at >= start,
            PlatformPosition.first_discovered_at < end,
        )
    )
    evaluated = await session.scalar(
        select(func.count(func.distinct(EvaluationJob.position_id))).where(
            EvaluationJob.position_id.in_(select(population_ids.c.id)),
            EvaluationJob.status == "succeeded",
            EvaluationJob.finished_at >= start,
            EvaluationJob.finished_at < end,
        )
    )
    recommended = await session.scalar(
        select(func.count(func.distinct(EvaluationJob.position_id)))
        .select_from(EvaluationResult)
        .join(EvaluationJob, EvaluationJob.id == EvaluationResult.job_id)
        .where(
            EvaluationJob.position_id.in_(select(population_ids.c.id)),
            EvaluationJob.finished_at >= start,
            EvaluationJob.finished_at < end,
            EvaluationResult.recommendation == "recommend",
        )
    )
    contact_conditions = [
        AutomationAction.kind == "send_outreach",
        AutomationAction.status == "succeeded",
        AutomationAction.position_id.in_(select(population_ids.c.id)),
        AutomationAction.created_at >= start,
        AutomationAction.created_at < end,
    ]
    if template_id is not None:
        contact_conditions.append(AutomationAction.template_id == template_id)
    contacts = await session.scalar(
        select(func.count(func.distinct(AutomationAction.position_id))).where(*contact_conditions)
    )
    replies = await session.scalar(
        select(func.count(func.distinct(Conversation.position_id)))
        .select_from(ConversationMessage)
        .join(Conversation, Conversation.id == ConversationMessage.conversation_id)
        .where(
            Conversation.position_id.in_(select(population_ids.c.id)),
            ConversationMessage.direction == "inbound",
            ConversationMessage.synced_at >= start,
            ConversationMessage.synced_at < end,
        )
    )

    async def stage_count(values: tuple[str, ...]) -> int:
        return int(
            (
                await session.scalar(
                    select(func.count(Position.id)).where(
                        Position.id.in_(select(population_ids.c.id)),
                        Position.updated_at >= start,
                        Position.updated_at < end,
                        historical_status().in_(values),
                    )
                )
            )
            or 0
        )

    applications = await stage_count(APPLICATIONS)
    interviews = await stage_count(STAGES["interviewing"] + STAGES["offered"])
    outcomes = await stage_count(STAGES["offered"])
    metrics: dict[str, int | Decimal] = {
        "applications": applications,
        "discovered": int(discovered or 0),
        "evaluated": int(evaluated or 0),
        "recommended": int(recommended or 0),
        "contacted": int(contacts or 0),
        "replies": int(replies or 0),
        "effective_replies": int(replies or 0),
        "interviews": int(interviews or 0),
        "outcomes": int(outcomes or 0),
    }
    suggestions: list[str] = []
    if int(contacts or 0) >= 5 and int(replies or 0) == 0:
        suggestions.append("当前模板回复率较低，可以考虑调整模板；系统不会自动修改。")
    return StatsRead(
        period_start=start,
        period_end=end,
        metrics=metrics,
        definitions={
            "discovered": "期间内首次发现的去重岗位数",
            "evaluated": "期间内完成且成功的评估次数",
            "recommended": "期间内成功评估中建议联系的次数",
            "contacted": "平台明确成功的首次联系动作数",
            "replies": "同步到的招聘者入站消息数",
            "effective_replies": "首版等同于已同步招聘者回复，后续可细分有效意图",
            "applications": "期间内更新的已投递岗位数，含后续阶段及有来源的归档",
            "interviews": "期间内更新的已约面或已获 Offer 岗位数（岗位去重）",
            "outcomes": "期间内更新的已获 Offer 岗位数，含有来源的归档",
        },
        suggestions=suggestions,
    )


@router.get("/connector-status", response_model=dict[str, Any])
async def get_connector_status(
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    row = await session.scalar(select(ConnectorStatus).where(ConnectorStatus.connector == "boss"))
    if row is None:
        return {
            "connector": "boss",
            "official": False,
            "version": CONNECTOR_VERSION,
            "state": "disabled",
            "last_success_at": None,
            "risk_ack_version": None,
            "compatibility_reason": None,
            "local_compatibility_override": settings.boss_connector_compatible,
        }
    return {
        "connector": row.connector,
        "official": False,
        "version": row.version,
        "state": row.state,
        "last_success_at": row.last_success_at,
        "risk_ack_version": row.risk_ack_version,
        "compatibility_reason": row.compatibility_reason,
        "local_compatibility_override": settings.boss_connector_compatible,
    }


@companion_router.post("/pairing/code", response_model=PairingCodeRead, status_code=201)
async def post_pairing_code(
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> PairingCodeRead:
    if not settings.manual_pairing_enabled:
        raise AppError(404, "manual_pairing_disabled", "桌面服务已使用自动连接。")
    return await create_pairing_code(session)


@companion_router.post("/pairing", response_model=CompanionTokenRead)
async def post_pairing(
    payload: PairingRequest,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> CompanionTokenRead:
    if not settings.manual_pairing_enabled:
        raise AppError(404, "manual_pairing_disabled", "桌面服务已使用自动连接。")
    return await exchange_pairing_code(session, settings, payload)


@companion_router.post("/pairing/refresh", response_model=CompanionTokenRead)
async def post_refresh(
    payload: TokenRefresh,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> CompanionTokenRead:
    return await refresh_access_token(session, settings, payload)


@companion_router.post("/session/revoke", status_code=204)
async def post_revoke_session(
    credential: CompanionCredential = Depends(require_companion_for_revoke),
    session: AsyncSession = Depends(get_session),
) -> Response:
    await revoke_companion_credential(session, credential)
    return Response(status_code=204)


@companion_router.get("/readiness", response_model=dict[str, Any])
async def get_companion_readiness(
    credential: CompanionCredential = Depends(require_companion),
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    del credential
    automation = await get_or_create_settings(session)
    configured, missing = await readiness(session, settings, automation)
    connector = await session.scalar(
        select(ConnectorStatus).where(ConnectorStatus.connector == "boss")
    )
    return {
        "enabled": automation.enabled,
        "emergency_stopped": automation.emergency_stopped,
        "risk_acknowledged": automation.risk_ack_at is not None,
        "configured": configured,
        "missing": missing,
        "connector_state": connector.state if connector else "disabled",
        "local_compatibility_override": settings.boss_connector_compatible,
    }


@companion_router.post("/heartbeat", response_model=dict[str, str])
async def post_heartbeat(
    payload: Heartbeat,
    credential: CompanionCredential = Depends(require_companion),
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    if credential.device_id != payload.device_id:
        raise AppError(403, "device_mismatch", "Token 与设备标识不匹配。")
    credential.last_seen_at = now_utc()
    automation = await session.scalar(
        select(AutomationSettings)
        .where(AutomationSettings.singleton_key == "local")
        .with_for_update()
    )
    reported_state = payload.connector_state
    compatibility_reason = payload.compatibility_reason
    if not settings.boss_connector_compatible:
        reported_state = "incompatible"
        compatibility_reason = "local_compatibility_override"
    elif reported_state == "ready" and (automation is None or not automation.enabled):
        reported_state = "disabled"
        compatibility_reason = "automation_disabled"
    connector = await session.scalar(
        select(ConnectorStatus).where(ConnectorStatus.connector == "boss")
    )
    if connector is None:
        connector = ConnectorStatus(
            connector="boss", version=payload.connector_version, state=reported_state
        )
        session.add(connector)
    else:
        connector.version = payload.connector_version
        connector.state = reported_state
        if reported_state == "ready":
            connector.last_success_at = now_utc()
    connector.compatibility_reason = compatibility_reason
    if reported_state == "incompatible" and automation is not None:
        automation.enabled = False
        await session.execute(
            update(AutomationAction)
            .where(AutomationAction.status == "planned")
            .values(
                status="cancelled",
                result_code="connector_incompatible",
                safe_error="Connector 已标记为不兼容，未开始动作已取消。",
                finished_at=now_utc(),
            )
        )
    if reported_state in {"login_required", "challenge", "incompatible"}:
        await safe_notification(
            session,
            type_=reported_state,
            summary="BOSS Connector 已暂停，需要用户在可见窗口处理。",
            dedupe_key=f"connector:{reported_state}:{now_utc().strftime('%Y%m%d')}",
            target_url="/automation/settings",
        )
    elif reported_state == "ready":
        await ensure_due_scheduled_runs(session, settings)
        await queue_eligible_outreach(session, settings)
    await session.commit()
    return {"status": "ok", "connector_state": reported_state}


@companion_router.post("/commands/claim", response_model=ActionRead | None)
async def claim_command(
    payload: ActionClaim,
    goal_search_only: bool = False,
    credential: CompanionCredential = Depends(require_companion),
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> ActionRead | None:
    if credential.device_id != payload.device_id:
        raise AppError(403, "device_mismatch", "Token 与设备标识不匹配。")
    return await claim_action(
        session, settings, payload.device_id, goal_search_only=goal_search_only
    )


@companion_router.post("/commands/{action_id}/claim", response_model=ActionRead | None)
async def claim_exact_smoke_command(
    action_id: UUID,
    payload: ActionClaim,
    credential: CompanionCredential = Depends(require_companion),
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> ActionRead | None:
    if credential.device_id != payload.device_id:
        raise AppError(403, "device_mismatch", "Token 与设备标识不匹配。")
    return await claim_action(
        session,
        settings,
        payload.device_id,
        action_id=action_id,
        required_trigger_source="real_send_smoke",
    )


@companion_router.post("/commands/{action_id}/result", response_model=ActionRead)
async def post_command_result(
    action_id: UUID,
    payload: ActionResult,
    credential: CompanionCredential = Depends(require_companion),
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> ActionRead:
    return await complete_action(
        session,
        settings,
        action_id,
        device_id=credential.device_id,
        status=payload.status,
        result_code=payload.result_code,
        safe_error=payload.safe_error,
    )


@companion_router.get("/notifications", response_model=list[NotificationRead])
async def poll_notifications(
    credential: CompanionCredential = Depends(require_companion),
    session: AsyncSession = Depends(get_session),
) -> list[NotificationRead]:
    del credential
    rows = (
        await session.scalars(
            select(Notification)
            .where(Notification.displayed_at.is_(None))
            .order_by(Notification.created_at)
            .limit(50)
        )
    ).all()
    return [NotificationRead.model_validate(row) for row in rows]


@companion_router.post(
    "/notifications/{notification_id}/displayed", response_model=NotificationRead
)
async def mark_notification_displayed(
    notification_id: UUID,
    credential: CompanionCredential = Depends(require_companion),
    session: AsyncSession = Depends(get_session),
) -> NotificationRead:
    del credential
    row = await session.get(Notification, notification_id)
    if row is None:
        raise AppError(404, "notification_not_found", "未找到该通知。")
    row.displayed_at = row.displayed_at or now_utc()
    await session.commit()
    return NotificationRead.model_validate(row)


@companion_router.post("/events", response_model=dict[str, Any])
async def post_companion_event(
    payload: CompanionEventWrite,
    request: Request,
    credential: CompanionCredential = Depends(require_companion),
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    existing = await session.scalar(
        select(CompanionEvent).where(CompanionEvent.event_id == payload.event_id)
    )
    if existing is not None:
        return {"deduplicated": True, **existing.safe_payload}
    result: dict[str, Any]
    if payload.event_type == "readonly_job_synced":
        event = ReadonlyJobSyncedEvent.model_validate(payload.payload)
        result = await sync_readonly_job(session, settings, **event.model_dump())
    elif payload.event_type == "readonly_message_synced":
        event = ReadonlyMessageSyncedEvent.model_validate(payload.payload)
        message = await sync_message(
            session,
            settings,
            **event.model_dump(),
            intent=None,
            allow_automation=False,
        )
        result = {"status": "synced", "message_id": str(message.id)}
    elif payload.event_type == "job_discovered":
        event = JobDiscoveredEvent.model_validate(payload.payload)
        result = await discover_job(session, settings, **event.model_dump())
    elif payload.event_type == "message_synced":
        event = MessageSyncedEvent.model_validate(payload.payload)
        classified_intent = None
        interview_candidate = None
        if event.direction == "inbound":
            worker = getattr(request.app.state, "worker", None)
            provider = getattr(worker, "provider", None)
            if provider is None:
                raise AppError(503, "provider_unavailable", "消息分类 Provider 尚未就绪。")
            classified_intent, interview_candidate = await analyze_inbound_content(
                session,
                settings,
                provider,
                position_id=event.position_id,
                body=event.body,
                platform_time=event.platform_time,
                source_ref=payload.event_id,
            )
        message = await sync_message(
            session,
            settings,
            position_id=event.position_id,
            external_thread_id=event.external_thread_id,
            external_message_id=event.external_message_id,
            recruiter_id=event.recruiter_id,
            recruiter_metadata=event.recruiter_metadata,
            sender=event.sender,
            direction=event.direction,
            platform_time=event.platform_time,
            body=event.body,
            intent=classified_intent,
        )
        result = {"status": "synced", "message_id": str(message.id)}
        if interview_candidate is not None:
            supersedes_id = None
            if interview_candidate.action in {"change", "cancel"}:
                original = await session.scalar(
                    select(CalendarEvent)
                    .where(
                        CalendarEvent.position_id == event.position_id,
                        CalendarEvent.kind == "interview",
                        CalendarEvent.status == "confirmed",
                    )
                    .order_by(CalendarEvent.updated_at.desc())
                    .limit(1)
                )
                supersedes_id = original.id if original else None
            calendar_item = await create_calendar_candidate(
                session,
                settings,
                position_id=event.position_id,
                candidate=interview_candidate,
                supersedes_id=supersedes_id,
            )
            result["item_id"] = str(calendar_item.id)
    elif payload.event_type == "interview_detected":
        event = InterviewDetectedEvent.model_validate(payload.payload)
        item = await create_calendar_candidate(
            session,
            settings,
            position_id=event.position_id,
            candidate=event.candidate,
            supersedes_id=event.supersedes_id,
        )
        result = {"status": "pending", "item_id": str(item.id)}
    elif payload.event_type == "connector_paused":
        event = ConnectorPausedEvent.model_validate(payload.payload)
        connector = await session.scalar(
            select(ConnectorStatus).where(ConnectorStatus.connector == "boss")
        )
        if connector is None:
            connector = ConnectorStatus(
                connector="boss", version=CONNECTOR_VERSION, state=event.state
            )
            session.add(connector)
        connector.state = event.state
        connector.compatibility_reason = event.reason_code
        if event.state == "incompatible":
            automation = await get_or_create_settings(session)
            automation.enabled = False
            await session.execute(
                update(AutomationAction)
                .where(AutomationAction.status == "planned")
                .values(
                    status="cancelled",
                    result_code="connector_incompatible",
                    safe_error="Connector 已标记为不兼容，未开始动作已取消。",
                    finished_at=now_utc(),
                )
            )
        await safe_notification(
            session,
            type_=event.state,
            summary="Connector 已安全暂停；没有继续执行页面动作。",
            dedupe_key=f"connector-event:{payload.event_id}",
        )
        result = {"status": "paused"}
    elif payload.event_type == "session_cleared":
        automation = await get_or_create_settings(session)
        automation.enabled = False
        await session.execute(
            update(AutomationAction)
            .where(AutomationAction.status == "planned")
            .values(status="cancelled", result_code="session_cleared", finished_at=now_utc())
        )
        result = {"status": "session_cleared"}
    else:
        result = {"status": "recorded"}
    safe_result = {
        key: value
        for key, value in result.items()
        if key
        in {
            "status",
            "reason",
            "position_id",
            "evaluation_job_id",
            "version_id",
            "message_id",
            "item_id",
        }
    }
    session.add(
        CompanionEvent(
            event_id=payload.event_id,
            event_type=payload.event_type,
            safe_payload=safe_result,
        )
    )
    await session.commit()
    return {"deduplicated": False, **result}
