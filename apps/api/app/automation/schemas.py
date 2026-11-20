from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class AutomationModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class AutomationSettingsWrite(AutomationModel):
    timezone: str = "Asia/Shanghai"
    window_start: str | None = None
    window_end: str | None = None
    minimum_score: Decimal = Field(default=Decimal("75"), ge=75, le=100)
    minimum_coverage: Decimal = Field(default=Decimal("0.60"), ge=Decimal("0.60"), le=1)
    daily_evaluation_limit: int = Field(default=50, ge=1, le=50)
    daily_contact_limit: int = Field(default=20, ge=1, le=20)
    daily_provider_request_limit: int = Field(default=200, ge=1, le=500)
    daily_token_limit: int = Field(default=1_000_000, ge=1_000, le=2_000_000)
    daily_cost_limit_usd: Decimal = Field(default=Decimal("10"), ge=0, le=100)
    run_page_limit: int = Field(default=5, ge=1, le=10)
    run_job_limit: int = Field(default=50, ge=1, le=50)
    run_action_limit: int = Field(default=20, ge=1, le=20)
    run_duration_seconds: int = Field(default=1800, ge=60, le=3600)

    @field_validator("timezone")
    @classmethod
    def valid_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError as error:
            raise ValueError("timezone 必须是有效的 IANA 时区") from error
        return value

    @field_validator("window_start", "window_end")
    @classmethod
    def valid_clock(cls, value: str | None) -> str | None:
        if value is None:
            return None
        try:
            hour, minute = (int(part) for part in value.split(":"))
        except (TypeError, ValueError) as error:
            raise ValueError("运行时间必须使用 HH:MM") from error
        if hour not in range(24) or minute not in range(60) or len(value) != 5:
            raise ValueError("运行时间必须使用 HH:MM")
        return value


class AutomationSettingsRead(AutomationSettingsWrite):
    id: UUID
    enabled: bool
    emergency_stopped: bool
    policy_version: int
    automation_available: bool
    configured: bool
    created_at: datetime
    updated_at: datetime


class ConnectorEnable(AutomationModel):
    enabled: bool


class EmergencyStop(AutomationModel):
    stopped: bool = True


class SearchTaskWrite(AutomationModel):
    name: str = Field(min_length=1, max_length=160)
    keywords: list[str] = Field(default_factory=list, max_length=20)
    city: str | None = Field(default=None, max_length=120)
    salary_min: int | None = Field(default=None, ge=0, le=1_000_000)
    salary_max: int | None = Field(default=None, ge=0, le=1_000_000)
    experience: str | None = Field(default=None, max_length=120)
    education: str | None = Field(default=None, max_length=120)
    excluded_companies: list[str] = Field(default_factory=list, max_length=100)
    enabled: bool = False

    @model_validator(mode="after")
    def salary_order(self) -> SearchTaskWrite:
        if (
            self.salary_min is not None
            and self.salary_max is not None
            and self.salary_min > self.salary_max
        ):
            raise ValueError("最低薪资不得高于最高薪资")
        return self


class SearchTaskRead(SearchTaskWrite):
    id: UUID
    version: int
    last_run_at: datetime | None
    created_at: datetime
    updated_at: datetime


class MessageTemplateWrite(AutomationModel):
    kind: Literal["outreach", "follow_up", "low_risk_reply"]
    name: str = Field(min_length=1, max_length=160)
    body: str = Field(min_length=1, max_length=2000)
    tone: str = Field(min_length=1, max_length=120)
    forbidden_terms: list[str] = Field(default_factory=list, max_length=100)
    approved: bool = False
    enabled: bool = False


class MessageTemplateRead(MessageTemplateWrite):
    id: UUID
    approved_at: datetime | None
    version: int
    created_at: datetime
    updated_at: datetime


class ClaimReference(AutomationModel):
    text: str = Field(min_length=1, max_length=500)
    source_path: str = Field(min_length=1, max_length=300)


class PersonalizedOutreach(AutomationModel):
    message: str = Field(min_length=1, max_length=2000)
    claims: list[ClaimReference] = Field(default_factory=list[ClaimReference], max_length=30)
    forbidden_flags: list[str] = Field(default_factory=list, max_length=30)


class InboundIntent(AutomationModel):
    intent: Literal[
        "greeting",
        "received",
        "request_jd",
        "location",
        "tech_stack",
        "recruiting_process",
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
    ]
    confidence: Decimal = Field(ge=0, le=1)
    sensitive_categories: list[str] = Field(default_factory=list, max_length=20)
    proposed_reply: str | None = Field(default=None, max_length=2000)
    claims: list[ClaimReference] = Field(default_factory=list[ClaimReference], max_length=30)


class InterviewCandidate(AutomationModel):
    raw_time_expression: str = Field(max_length=500)
    utc_candidates: list[datetime] = Field(default_factory=list[datetime], max_length=10)
    timezone: str | None = Field(default=None, max_length=80)
    timezone_certain: bool = False
    location: str | None = Field(default=None, max_length=500)
    meeting_link: str | None = Field(default=None, max_length=1000)
    contact: str | None = Field(default=None, max_length=300)
    action: Literal["create", "change", "cancel"]


class AutomationRunCreate(AutomationModel):
    search_task_id: UUID
    kind: Literal["immediate", "scheduled"] = "immediate"


class AutomationRunRead(AutomationModel):
    id: UUID
    kind: str
    search_task_id: UUID | None
    date_bucket: str
    status: str
    budget_snapshot: dict[str, Any]
    counts: dict[str, Any]
    stop_reason: str | None
    started_at: datetime | None
    finished_at: datetime | None
    created_at: datetime


class AttachmentPayload(AutomationModel):
    file_path: str = Field(min_length=1, max_length=1000)
    file_version: str = Field(min_length=1, max_length=120)
    recipient_reference: str = Field(min_length=1, max_length=300)
    conversation_id: UUID | None = None
    recipient_identity: str | None = None


class ActionRequest(AutomationModel):
    run_id: UUID | None = None
    position_id: UUID | None = None
    evaluation_job_id: UUID | None = None
    kind: Literal[
        "open_search",
        "scan_results",
        "send_outreach",
        "send_reply",
        "send_follow_up",
        "send_attachment",
        "confirm_interview",
        "change_interview",
        "cancel_interview",
        "reject",
        "offer",
        "onboarding",
    ]
    target_external_id: str = Field(min_length=1, max_length=500)
    target_position_title: str | None = Field(default=None, min_length=1, max_length=300)
    target_company_name: str | None = Field(default=None, min_length=1, max_length=300)
    trigger_source: str = Field(min_length=1, max_length=80)
    user_confirmed_profile_bypass: bool = False
    template_id: UUID | None = None
    outreach: PersonalizedOutreach | None = None
    attachment: AttachmentPayload | None = None
    logical_period: str = Field(min_length=1, max_length=40)

    @model_validator(mode="after")
    def required_action_payload(self) -> ActionRequest:
        if self.kind == "send_attachment" and self.attachment is None:
            raise ValueError("发送文件必须记录文件版本和接收对象")
        if self.user_confirmed_profile_bypass and (
            self.kind != "send_outreach" or self.trigger_source != "real_send_smoke"
        ):
            raise ValueError("跳过画像只允许用户当场授权的真实首联 Smoke")
        return self


class ActionRead(AutomationModel):
    id: UUID
    run_id: UUID | None
    position_id: UUID | None
    evaluation_job_id: UUID | None
    template_id: UUID | None
    kind: str
    idempotency_key: str
    trigger_source: str
    policy_snapshot: dict[str, Any]
    status: str
    result_code: str | None
    safe_error: str | None
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    payload: dict[str, Any] | None = None


class ActionClaim(AutomationModel):
    device_id: str = Field(min_length=1, max_length=120)


class SearchReadCounts(AutomationModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    visible_job_count: int = Field(ge=0, le=10000)
    protocol_job_count: int | None = Field(ge=0, le=100)
    indexed_job_count: int | None = Field(ge=0, le=50)
    anonymous_skipped_count: int = Field(default=0, ge=0, le=50)

    @model_validator(mode="after")
    def consistent(self) -> SearchReadCounts:
        if self.anonymous_skipped_count + (self.indexed_job_count or 0) > self.visible_job_count:
            raise ValueError("匿名跳过数与已核对数不能超过页面岗位数。")
        if (self.protocol_job_count is None) != (self.indexed_job_count is None):
            raise ValueError("协议计数和身份匹配计数必须来自同一次已读取列表。")
        if self.indexed_job_count is not None and (
            self.indexed_job_count > min(self.visible_job_count, self.protocol_job_count or 0)
        ):
            raise ValueError("身份匹配数超过可核对的岗位数量。")
        return self


class ActionResult(AutomationModel):
    status: Literal["succeeded", "failed", "unknown"]
    result_code: str = Field(min_length=1, max_length=80)
    safe_error: str | None = Field(default=None, max_length=300)
    search_read: SearchReadCounts | None = None


class ConversationMessageRead(AutomationModel):
    id: UUID
    conversation_id: UUID
    sender: str
    direction: str
    platform_time: datetime
    synced_at: datetime
    body: str | None
    decryptable: bool
    intent: str | None
    status: str


class ConversationRead(AutomationModel):
    id: UUID
    position_id: UUID
    platform: str
    status: str
    follow_up_sent_at: datetime | None
    messages: list[ConversationMessageRead] = Field(default_factory=list[ConversationMessageRead])
    created_at: datetime
    updated_at: datetime


class ApprovalRead(AutomationModel):
    id: UUID
    kind: str
    source: str
    position_id: UUID | None
    related_action_id: UUID | None
    summary: str | None
    status: str
    decision_at: datetime | None
    created_at: datetime


class ApprovalDecision(AutomationModel):
    decision: Literal["approved", "rejected"]


class AttachmentApprovalRequest(AutomationModel):
    file_path: str = Field(min_length=1, max_length=1000)
    file_version: str = Field(pattern=r"^sha256:[0-9a-f]{64}$")


class CalendarEventRead(AutomationModel):
    id: UUID
    position_id: UUID | None
    kind: str
    status: str
    start_at: datetime | None
    end_at: datetime | None
    timezone: str
    details: dict[str, Any] | None
    supersedes_id: UUID | None
    conflict: bool = False
    created_at: datetime
    updated_at: datetime


class CalendarAgendaItem(AutomationModel):
    id: str
    position_id: UUID | None
    kind: str
    status: str
    start_at: datetime | None
    end_at: datetime | None
    timezone: str
    details: dict[str, Any] | None
    source: Literal["calendar", "follow_up", "user_task"]
    conflict: bool = False


class NotificationRead(AutomationModel):
    id: UUID
    position_id: UUID | None
    type: str
    safe_summary: str
    target_url: str | None
    read_at: datetime | None
    processed_at: datetime | None
    displayed_at: datetime | None
    created_at: datetime


class PairingCodeRead(AutomationModel):
    code: str
    expires_at: datetime


class PairingRequest(AutomationModel):
    code: str = Field(pattern=r"^\d{6}$")
    device_id: str = Field(min_length=8, max_length=120)
    device_label: str = Field(min_length=1, max_length=160)
    device_nonce: str = Field(min_length=8, max_length=300)


class TokenRefresh(AutomationModel):
    refresh_token: str = Field(min_length=32, max_length=300)
    device_id: str = Field(min_length=8, max_length=120)


class CompanionTokenRead(AutomationModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int
    refresh_token: str | None = None


class Heartbeat(AutomationModel):
    device_id: str = Field(min_length=8, max_length=120)
    connector_version: str = Field(min_length=1, max_length=40)
    connector_state: Literal[
        "disabled", "ready", "paused", "login_required", "challenge", "incompatible", "stopped"
    ]
    compatibility_reason: str | None = Field(default=None, max_length=240)


class CompanionEventWrite(AutomationModel):
    event_id: str = Field(min_length=8, max_length=128)
    event_type: Literal[
        "readonly_job_synced",
        "readonly_message_synced",
        "job_discovered",
        "message_synced",
        "intent_classified",
        "interview_detected",
        "connector_paused",
        "session_cleared",
    ]
    payload: dict[str, Any] = Field(default_factory=dict)


class JobDiscoveredEvent(AutomationModel):
    run_id: UUID | None = None
    search_task_id: UUID
    external_id: str = Field(min_length=1, max_length=500)
    source_url: str = Field(min_length=1, max_length=2000)
    jd_text: str = Field(min_length=1, max_length=100_000)
    title: str | None = Field(default=None, max_length=300)
    company: str | None = Field(default=None, max_length=300)
    location: str | None = Field(default=None, max_length=300)
    salary_min: int | None = Field(default=None, ge=0, le=1_000_000)
    salary_max: int | None = Field(default=None, ge=0, le=1_000_000)
    experience: str | None = Field(default=None, max_length=300)
    education: str | None = Field(default=None, max_length=300)


class ReadonlyJobSyncedEvent(AutomationModel):
    external_id: str = Field(min_length=1, max_length=500)
    source_url: str = Field(min_length=1, max_length=2000)
    jd_text: str = Field(min_length=1, max_length=100_000)
    title: str | None = Field(default=None, max_length=300)
    company: str | None = Field(default=None, max_length=300)
    location: str | None = Field(default=None, max_length=300)
    salary_min: int | None = Field(default=None, ge=0, le=1_000_000)
    salary_max: int | None = Field(default=None, ge=0, le=1_000_000)
    experience: str | None = Field(default=None, max_length=300)
    education: str | None = Field(default=None, max_length=300)


class MessageSyncedEvent(AutomationModel):
    position_id: UUID
    external_thread_id: str = Field(min_length=1, max_length=500)
    external_message_id: str = Field(min_length=1, max_length=500)
    recruiter_id: str = Field(min_length=1, max_length=500)
    recruiter_metadata: dict[str, Any] = Field(default_factory=dict)
    sender: str = Field(min_length=1, max_length=32)
    direction: Literal["inbound", "outbound"]
    platform_time: datetime
    body: str = Field(min_length=1, max_length=10_000)
    intent: InboundIntent | None = None


class ReadonlyMessageSyncedEvent(AutomationModel):
    position_id: UUID
    external_thread_id: str = Field(min_length=1, max_length=500)
    external_message_id: str = Field(min_length=1, max_length=500)
    recruiter_id: str = Field(min_length=1, max_length=500)
    recruiter_metadata: dict[str, Any] = Field(default_factory=dict)
    sender: str = Field(min_length=1, max_length=32)
    direction: Literal["inbound", "outbound"]
    platform_time: datetime
    body: str = Field(min_length=1, max_length=10_000)


class InterviewDetectedEvent(AutomationModel):
    position_id: UUID
    candidate: InterviewCandidate
    supersedes_id: UUID | None = None


class ConnectorPausedEvent(AutomationModel):
    state: Literal["login_required", "challenge", "incompatible", "paused", "stopped"]
    reason_code: str = Field(min_length=1, max_length=80)


class PipelineItem(AutomationModel):
    id: UUID
    title: str | None
    company: str | None
    application_status: str
    latest_score: Decimal | None
    recommendation: str | None
    updated_at: datetime


class TimelineEvent(AutomationModel):
    id: str
    type: str
    status: str
    occurred_at: datetime
    safe_summary: str
    evaluation_job_id: UUID | None = None
    template_id: UUID | None = None
    template_version: int | None = None
    actual_content: str | None = None
    fact_sources: list[str] = Field(default_factory=list[str])
    policy_snapshot: dict[str, Any] | None = None
    result_code: str | None = None


class StatsRead(AutomationModel):
    period_start: datetime
    period_end: datetime
    metrics: dict[str, int | Decimal]
    definitions: dict[str, str]
    suggestions: list[str]


class AutomationReadiness(AutomationModel):
    configured: bool
    missing: list[str]
