from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.core.sqltypes import UTCDateTime

JSON_VALUE = JSON().with_variant(JSONB(), "postgresql")


def utc_now() -> datetime:
    return datetime.now(UTC)


class UserProfile(Base):
    __tablename__ = "user_profiles"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    singleton_key: Mapped[str] = mapped_column(String(32), unique=True, default="local")
    target_roles: Mapped[list[dict[str, Any]]] = mapped_column(JSON_VALUE, default=list)
    skills: Mapped[list[dict[str, Any]]] = mapped_column(JSON_VALUE, default=list)
    total_years: Mapped[Decimal | None] = mapped_column(Numeric(5, 1), nullable=True)
    projects: Mapped[list[dict[str, Any]]] = mapped_column(JSON_VALUE, default=list)
    education: Mapped[list[dict[str, Any]]] = mapped_column(JSON_VALUE, default=list)
    preferences: Mapped[dict[str, Any]] = mapped_column(JSON_VALUE, default=dict)
    field_sources: Mapped[dict[str, str]] = mapped_column(JSON_VALUE, default=dict)
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now, onupdate=utc_now)


class Position(Base):
    __tablename__ = "positions"
    __table_args__ = (
        CheckConstraint(
            "length(trim(application_status)) BETWEEN 1 AND 32",
            name="ck_position_application_status",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    jd_text: Mapped[str] = mapped_column(Text)
    title: Mapped[str | None] = mapped_column(String(300), nullable=True)
    company: Mapped[str | None] = mapped_column(String(300), nullable=True)
    location: Mapped[str | None] = mapped_column(String(300), nullable=True)
    application_status: Mapped[str] = mapped_column(String(32), default="saved")
    archived_from_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    interview_stage: Mapped[str | None] = mapped_column(String(200), nullable=True)
    last_contact_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    follow_up_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    next_action: Mapped[str | None] = mapped_column(Text, nullable=True)
    latest_succeeded_job_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("evaluation_jobs.id", ondelete="SET NULL", use_alter=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now, onupdate=utc_now)
    jobs: Mapped[list[EvaluationJob]] = relationship(
        back_populates="position",
        cascade="all, delete-orphan",
        foreign_keys="EvaluationJob.position_id",
    )
    corrections: Mapped[list[PositionCorrection]] = relationship(
        back_populates="position", cascade="all, delete-orphan"
    )


class EvaluationJob(Base):
    __tablename__ = "evaluation_jobs"
    __table_args__ = (
        CheckConstraint(
            "status IN ('queued','running','succeeded','failed','cancelled')",
            name="ck_evaluation_job_status",
        ),
        Index("ix_evaluation_jobs_claim", "status", "queued_at"),
    )

    agent_goal_id: Mapped[UUID | None] = mapped_column(nullable=True, index=True)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    position_id: Mapped[UUID] = mapped_column(
        ForeignKey("positions.id", ondelete="CASCADE"), index=True
    )
    previous_job_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("evaluation_jobs.id", ondelete="SET NULL"), nullable=True
    )
    automation_run_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("automation_runs.id", ondelete="SET NULL"), nullable=True, index=True
    )
    idempotency_key: Mapped[str] = mapped_column(String(100), unique=True)
    status: Mapped[str] = mapped_column(String(24), default="queued", index=True)
    profile_snapshot: Mapped[dict[str, Any]] = mapped_column(JSON_VALUE)
    input_corrections: Mapped[list[dict[str, Any]]] = mapped_column(JSON_VALUE, default=list)
    workflow_thread_id: Mapped[str] = mapped_column(String(100), unique=True)
    progress_stage: Mapped[str] = mapped_column(String(80), default="queued")
    queued_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    queue_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    execution_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    retry_ms: Mapped[int] = mapped_column(Integer, default=0)
    error_code: Mapped[str | None] = mapped_column(String(80), nullable=True)
    error_summary: Mapped[str | None] = mapped_column(String(500), nullable=True)
    prompt_version: Mapped[str] = mapped_column(String(40))
    scoring_version: Mapped[str] = mapped_column(String(40))
    provider: Mapped[str] = mapped_column(String(80))
    model: Mapped[str] = mapped_column(String(160))
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    provider_requests: Mapped[int] = mapped_column(Integer, default=0)
    estimated_cost_usd: Mapped[Decimal | None] = mapped_column(Numeric(12, 6), nullable=True)
    provider_request_budget: Mapped[int | None] = mapped_column(Integer, nullable=True)
    input_token_budget: Mapped[int | None] = mapped_column(Integer, nullable=True)
    output_token_budget: Mapped[int | None] = mapped_column(Integer, nullable=True)
    position: Mapped[Position] = relationship(back_populates="jobs", foreign_keys=[position_id])
    result: Mapped[EvaluationResult | None] = relationship(
        back_populates="job", cascade="all, delete-orphan", uselist=False
    )


class EvaluationResult(Base):
    __tablename__ = "evaluation_results"

    job_id: Mapped[UUID] = mapped_column(
        ForeignKey("evaluation_jobs.id", ondelete="CASCADE"), primary_key=True
    )
    parsed_job: Mapped[dict[str, Any]] = mapped_column(JSON_VALUE)
    evidence_items: Mapped[list[dict[str, Any]]] = mapped_column(JSON_VALUE)
    dimension_scores: Mapped[list[dict[str, Any]]] = mapped_column(JSON_VALUE)
    total_score: Mapped[Decimal] = mapped_column(Numeric(5, 1))
    evidence_coverage: Mapped[Decimal] = mapped_column(Numeric(5, 2))
    confidence: Mapped[Decimal] = mapped_column(Numeric(5, 2))
    recommendation: Mapped[str] = mapped_column(String(20))
    reasons: Mapped[list[str]] = mapped_column(JSON_VALUE)
    hard_conflicts: Mapped[list[str]] = mapped_column(JSON_VALUE)
    gaps: Mapped[list[str]] = mapped_column(JSON_VALUE)
    requested_information: Mapped[list[str]] = mapped_column(JSON_VALUE)
    interview_prep: Mapped[list[dict[str, Any]]] = mapped_column(JSON_VALUE)
    generated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    job: Mapped[EvaluationJob] = relationship(back_populates="result")


class PositionCorrection(Base):
    __tablename__ = "position_corrections"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    position_id: Mapped[UUID] = mapped_column(
        ForeignKey("positions.id", ondelete="CASCADE"), index=True
    )
    source_job_id: Mapped[UUID] = mapped_column(
        ForeignKey("evaluation_jobs.id", ondelete="CASCADE")
    )
    target_path: Mapped[str] = mapped_column(String(300))
    original_value: Mapped[Any | None] = mapped_column(JSON_VALUE, nullable=True)
    corrected_value: Mapped[Any | None] = mapped_column(JSON_VALUE, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    position: Mapped[Position] = relationship(back_populates="corrections")


class AutomationSettings(Base):
    __tablename__ = "automation_settings"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    singleton_key: Mapped[str] = mapped_column(String(32), unique=True, default="local")
    risk_ack_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    risk_ack_version: Mapped[str | None] = mapped_column(String(40), nullable=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    emergency_stopped: Mapped[bool] = mapped_column(Boolean, default=False)
    timezone: Mapped[str] = mapped_column(String(80), default="Asia/Shanghai")
    window_start: Mapped[str | None] = mapped_column(String(5), nullable=True)
    window_end: Mapped[str | None] = mapped_column(String(5), nullable=True)
    minimum_score: Mapped[Decimal] = mapped_column(Numeric(5, 1), default=Decimal("75"))
    minimum_coverage: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("0.60"))
    daily_evaluation_limit: Mapped[int] = mapped_column(Integer, default=50)
    daily_contact_limit: Mapped[int] = mapped_column(Integer, default=20)
    daily_provider_request_limit: Mapped[int] = mapped_column(Integer, default=200)
    daily_token_limit: Mapped[int] = mapped_column(Integer, default=1_000_000)
    daily_cost_limit_usd: Mapped[Decimal] = mapped_column(Numeric(12, 6), default=Decimal("10"))
    run_page_limit: Mapped[int] = mapped_column(Integer, default=5)
    run_job_limit: Mapped[int] = mapped_column(Integer, default=50)
    run_action_limit: Mapped[int] = mapped_column(Integer, default=20)
    run_duration_seconds: Mapped[int] = mapped_column(Integer, default=1800)
    policy_version: Mapped[int] = mapped_column(Integer, default=1)
    encryption_key_fingerprint: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now, onupdate=utc_now)


class SearchTask(Base):
    __tablename__ = "search_tasks"

    agent_goal_id: Mapped[UUID | None] = mapped_column(nullable=True, index=True)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(160))
    keywords: Mapped[list[str]] = mapped_column(JSON_VALUE, default=list)
    city: Mapped[str | None] = mapped_column(String(120), nullable=True)
    salary_min: Mapped[int | None] = mapped_column(Integer, nullable=True)
    salary_max: Mapped[int | None] = mapped_column(Integer, nullable=True)
    experience: Mapped[str | None] = mapped_column(String(120), nullable=True)
    education: Mapped[str | None] = mapped_column(String(120), nullable=True)
    excluded_companies: Mapped[list[str]] = mapped_column(JSON_VALUE, default=list)
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    version: Mapped[int] = mapped_column(Integer, default=1)
    last_run_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now, onupdate=utc_now)


class PlatformPosition(Base):
    __tablename__ = "platform_positions"
    __table_args__ = (UniqueConstraint("platform", "external_id_hmac"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    position_id: Mapped[UUID] = mapped_column(
        ForeignKey("positions.id", ondelete="CASCADE"), index=True
    )
    platform: Mapped[str] = mapped_column(String(40))
    external_id_hmac: Mapped[str] = mapped_column(String(64))
    encrypted_external_id: Mapped[str] = mapped_column(Text)
    external_id_nonce: Mapped[str] = mapped_column(String(32))
    key_version: Mapped[int] = mapped_column(Integer, default=1)
    source_url: Mapped[str] = mapped_column(Text)
    source_task_ids: Mapped[list[str]] = mapped_column(JSON_VALUE, default=list)
    first_discovered_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    last_seen_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)


class JobVersion(Base):
    __tablename__ = "job_versions"
    __table_args__ = (UniqueConstraint("platform_position_id", "content_hash"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    platform_position_id: Mapped[UUID] = mapped_column(
        ForeignKey("platform_positions.id", ondelete="CASCADE"), index=True
    )
    evaluation_job_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("evaluation_jobs.id", ondelete="SET NULL"), nullable=True
    )
    content_hash: Mapped[str] = mapped_column(String(64))
    ciphertext: Mapped[str] = mapped_column(Text)
    nonce: Mapped[str] = mapped_column(String(32))
    key_version: Mapped[int] = mapped_column(Integer, default=1)
    captured_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)


class MessageTemplate(Base):
    __tablename__ = "message_templates"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    kind: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(160))
    body: Mapped[str] = mapped_column(Text)
    tone: Mapped[str] = mapped_column(String(120))
    forbidden_terms: Mapped[list[str]] = mapped_column(JSON_VALUE, default=list)
    approved_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now, onupdate=utc_now)


class Conversation(Base):
    __tablename__ = "conversations"
    __table_args__ = (UniqueConstraint("platform", "external_thread_hmac"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    position_id: Mapped[UUID] = mapped_column(
        ForeignKey("positions.id", ondelete="CASCADE"), index=True
    )
    platform: Mapped[str] = mapped_column(String(40))
    external_thread_hmac: Mapped[str] = mapped_column(String(64))
    encrypted_thread_id: Mapped[str] = mapped_column(Text)
    thread_nonce: Mapped[str] = mapped_column(String(32))
    recruiter_hmac: Mapped[str] = mapped_column(String(64))
    encrypted_recruiter_metadata: Mapped[str] = mapped_column(Text)
    recruiter_nonce: Mapped[str] = mapped_column(String(32))
    key_version: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(32), default="active")
    auto_reply_failures: Mapped[int] = mapped_column(Integer, default=0)
    follow_up_sent_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now, onupdate=utc_now)


class ConversationMessage(Base):
    __tablename__ = "conversation_messages"
    __table_args__ = (UniqueConstraint("conversation_id", "external_message_hmac"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    conversation_id: Mapped[UUID] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE"), index=True
    )
    external_message_hmac: Mapped[str] = mapped_column(String(64))
    sender: Mapped[str] = mapped_column(String(32))
    direction: Mapped[str] = mapped_column(String(16))
    platform_time: Mapped[datetime] = mapped_column(UTCDateTime())
    synced_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    ciphertext: Mapped[str] = mapped_column(Text)
    nonce: Mapped[str] = mapped_column(String(32))
    key_version: Mapped[int] = mapped_column(Integer, default=1)
    intent: Mapped[str | None] = mapped_column(String(80), nullable=True)
    status: Mapped[str] = mapped_column(String(32), default="synced")


class AutomationRun(Base):
    __tablename__ = "automation_runs"
    __table_args__ = (
        Index(
            "uq_automation_runs_scheduled_daily",
            "search_task_id",
            "date_bucket",
            unique=True,
            postgresql_where=text("kind = 'scheduled'"),
            sqlite_where=text("kind = 'scheduled'"),
        ),
    )

    agent_goal_id: Mapped[UUID | None] = mapped_column(nullable=True, index=True)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    kind: Mapped[str] = mapped_column(String(32))
    search_task_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("search_tasks.id", ondelete="SET NULL"), nullable=True, index=True
    )
    date_bucket: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(32), default="planned")
    budget_snapshot: Mapped[dict[str, Any]] = mapped_column(JSON_VALUE, default=dict)
    counts: Mapped[dict[str, Any]] = mapped_column(JSON_VALUE, default=dict)
    stop_reason: Mapped[str | None] = mapped_column(String(120), nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)


class AutomationLLMUsage(Base):
    __tablename__ = "automation_llm_usages"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    run_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("automation_runs.id", ondelete="SET NULL"), nullable=True, index=True
    )
    purpose: Mapped[str] = mapped_column(String(60))
    source_ref: Mapped[str] = mapped_column(String(128), index=True)
    status: Mapped[str] = mapped_column(String(24))
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    provider_requests: Mapped[int] = mapped_column(Integer, default=0)
    estimated_cost_usd: Mapped[Decimal] = mapped_column(Numeric(12, 6), default=Decimal("0"))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)


class AutomationAction(Base):
    __tablename__ = "automation_actions"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    run_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("automation_runs.id", ondelete="SET NULL"), nullable=True, index=True
    )
    position_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("positions.id", ondelete="CASCADE"), nullable=True, index=True
    )
    template_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("message_templates.id", ondelete="SET NULL"), nullable=True, index=True
    )
    evaluation_job_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("evaluation_jobs.id", ondelete="SET NULL"), nullable=True, index=True
    )
    kind: Mapped[str] = mapped_column(String(40))
    target_hmac: Mapped[str] = mapped_column(String(64))
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True)
    trigger_source: Mapped[str] = mapped_column(String(80))
    policy_snapshot: Mapped[dict[str, Any]] = mapped_column(JSON_VALUE, default=dict)
    payload_ciphertext: Mapped[str] = mapped_column(Text)
    payload_nonce: Mapped[str] = mapped_column(String(32))
    key_version: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(32), default="planned", index=True)
    lease_owner: Mapped[str | None] = mapped_column(String(120), nullable=True)
    lease_expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    result_code: Mapped[str | None] = mapped_column(String(80), nullable=True)
    safe_error: Mapped[str | None] = mapped_column(String(300), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class ApprovalItem(Base):
    __tablename__ = "approval_items"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    kind: Mapped[str] = mapped_column(String(60))
    source: Mapped[str] = mapped_column(String(80))
    position_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("positions.id", ondelete="CASCADE"), nullable=True, index=True
    )
    related_action_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("automation_actions.id", ondelete="SET NULL"), nullable=True
    )
    summary_ciphertext: Mapped[str] = mapped_column(Text)
    payload_ciphertext: Mapped[str] = mapped_column(Text)
    summary_nonce: Mapped[str] = mapped_column(String(32))
    payload_nonce: Mapped[str] = mapped_column(String(32))
    key_version: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(24), default="pending", index=True)
    decision_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)


class CalendarEvent(Base):
    __tablename__ = "calendar_events"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    position_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("positions.id", ondelete="CASCADE"), nullable=True, index=True
    )
    kind: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(32), default="pending")
    start_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    end_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    timezone: Mapped[str] = mapped_column(String(80))
    details_ciphertext: Mapped[str] = mapped_column(Text)
    nonce: Mapped[str] = mapped_column(String(32))
    key_version: Mapped[int] = mapped_column(Integer, default=1)
    supersedes_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("calendar_events.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now, onupdate=utc_now)


class Notification(Base):
    __tablename__ = "notifications"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    position_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("positions.id", ondelete="CASCADE"), nullable=True, index=True
    )
    type: Mapped[str] = mapped_column(String(60))
    safe_summary: Mapped[str] = mapped_column(String(240))
    dedupe_key: Mapped[str] = mapped_column(String(128), unique=True)
    target_url: Mapped[str | None] = mapped_column(String(300), nullable=True)
    read_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    processed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    displayed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)


class PairingCode(Base):
    __tablename__ = "pairing_codes"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    code_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    used_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)


class CompanionCredential(Base):
    __tablename__ = "companion_credentials"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    credential_hash: Mapped[str] = mapped_column(String(64), unique=True)
    device_id: Mapped[str] = mapped_column(String(120), unique=True)
    device_label: Mapped[str] = mapped_column(String(160))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    last_seen_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class ConnectorStatus(Base):
    __tablename__ = "connector_status"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    connector: Mapped[str] = mapped_column(String(40), unique=True)
    version: Mapped[str] = mapped_column(String(40))
    state: Mapped[str] = mapped_column(String(40), default="disabled")
    last_success_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    risk_ack_version: Mapped[str | None] = mapped_column(String(40), nullable=True)
    compatibility_reason: Mapped[str | None] = mapped_column(String(240), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now, onupdate=utc_now)


class CompanionEvent(Base):
    __tablename__ = "companion_events"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    event_id: Mapped[str] = mapped_column(String(128), unique=True)
    event_type: Mapped[str] = mapped_column(String(60))
    safe_payload: Mapped[dict[str, Any]] = mapped_column(JSON_VALUE, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)


from app.agent.storage import GoalJSON, GoalText  # noqa: E402


class AgentGoal(Base):
    __tablename__ = "agent_goals"
    __table_args__ = (
        Index(
            "uq_agent_goal_active",
            "active_slot",
            unique=True,
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    active_slot: Mapped[str | None] = mapped_column(String(20), nullable=True)
    title: Mapped[str] = mapped_column(GoalText("title"), default="")
    message_sequence: Mapped[int] = mapped_column(Integer, default=0)
    chat_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    text: Mapped[str] = mapped_column(GoalText("goal_text"))
    status: Mapped[str] = mapped_column(String(32), default="ready", index=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    sequence: Mapped[int] = mapped_column(Integer, default=0)
    rounds: Mapped[int] = mapped_column(Integer, default=0)
    plan: Mapped[dict[str, Any]] = mapped_column(GoalJSON("plan"), default=dict)
    feedback: Mapped[list[dict[str, Any]]] = mapped_column(GoalJSON("feedback"), default=list)
    observations: Mapped[list[dict[str, Any]]] = mapped_column(
        GoalJSON("observations"), default=list
    )
    position_ids: Mapped[list[str]] = mapped_column(JSON_VALUE, default=list)
    search_authorized: Mapped[bool] = mapped_column(Boolean, default=False)
    summary: Mapped[str] = mapped_column(GoalText("summary"), default="正在整理目标")
    waiting_reason: Mapped[str | None] = mapped_column(GoalText("waiting_reason"), nullable=True)
    pending_ref: Mapped[str | None] = mapped_column(String(100), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)


class AgentOperation(Base):
    __tablename__ = "agent_operations"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    goal_id: Mapped[UUID] = mapped_column(
        ForeignKey("agent_goals.id", ondelete="CASCADE"), index=True
    )
    version: Mapped[int] = mapped_column(Integer)
    sequence: Mapped[int] = mapped_column(Integer)
    __table_args__ = (UniqueConstraint("goal_id", "version", "sequence"),)
    status: Mapped[str] = mapped_column(String(32), default="reserved")
    action: Mapped[str | None] = mapped_column(String(40), nullable=True)
    signature: Mapped[str | None] = mapped_column(String(64), nullable=True)
    request: Mapped[dict[str, Any]] = mapped_column(GoalJSON("request"), default=dict)
    reference: Mapped[str | None] = mapped_column(String(100), nullable=True)


class AgentMessage(Base):
    __tablename__ = "agent_messages"
    __table_args__ = (
        UniqueConstraint("goal_id", "sequence"),
        UniqueConstraint("goal_id", "request_id"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    goal_id: Mapped[UUID] = mapped_column(
        ForeignKey("agent_goals.id", ondelete="CASCADE"), index=True
    )
    sequence: Mapped[int] = mapped_column(Integer)
    request_id: Mapped[str] = mapped_column(String(100))
    role: Mapped[str] = mapped_column(String(20))
    body: Mapped[str] = mapped_column(GoalText("message"))
    intent: Mapped[str | None] = mapped_column(String(30), nullable=True)
    position_id: Mapped[UUID | None] = mapped_column(nullable=True)
    context_valid: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
