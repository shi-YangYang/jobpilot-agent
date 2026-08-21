from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import DateTime, ForeignKey, Integer, Numeric, String, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


def utc_now() -> datetime:
    return datetime.now(UTC)


class UserProfile(Base):
    __tablename__ = "user_profiles"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    singleton_key: Mapped[str] = mapped_column(String(32), unique=True, default="local")
    target_roles: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    skills: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    total_years: Mapped[Decimal | None] = mapped_column(Numeric(5, 1), nullable=True)
    projects: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    education: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    preferences: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    field_sources: Mapped[dict[str, str]] = mapped_column(JSONB, default=dict)
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class Position(Base):
    __tablename__ = "positions"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    jd_text: Mapped[str] = mapped_column(Text)
    title: Mapped[str | None] = mapped_column(String(300), nullable=True)
    company: Mapped[str | None] = mapped_column(String(300), nullable=True)
    location: Mapped[str | None] = mapped_column(String(300), nullable=True)
    application_status: Mapped[str] = mapped_column(String(32), default="saved")
    interview_stage: Mapped[str | None] = mapped_column(String(200), nullable=True)
    last_contact_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    follow_up_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    next_action: Mapped[str | None] = mapped_column(Text, nullable=True)
    latest_succeeded_job_id: Mapped[UUID | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )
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

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    position_id: Mapped[UUID] = mapped_column(
        ForeignKey("positions.id", ondelete="CASCADE"), index=True
    )
    previous_job_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("evaluation_jobs.id", ondelete="SET NULL"), nullable=True
    )
    idempotency_key: Mapped[str] = mapped_column(String(100), unique=True)
    status: Mapped[str] = mapped_column(String(24), default="queued", index=True)
    profile_snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB)
    input_corrections: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    workflow_thread_id: Mapped[str] = mapped_column(String(100), unique=True)
    progress_stage: Mapped[str] = mapped_column(String(80), default="queued")
    queued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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
    position: Mapped[Position] = relationship(back_populates="jobs", foreign_keys=[position_id])
    result: Mapped[EvaluationResult | None] = relationship(
        back_populates="job", cascade="all, delete-orphan", uselist=False
    )


class EvaluationResult(Base):
    __tablename__ = "evaluation_results"

    job_id: Mapped[UUID] = mapped_column(
        ForeignKey("evaluation_jobs.id", ondelete="CASCADE"), primary_key=True
    )
    parsed_job: Mapped[dict[str, Any]] = mapped_column(JSONB)
    evidence_items: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    dimension_scores: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    total_score: Mapped[Decimal] = mapped_column(Numeric(5, 1))
    evidence_coverage: Mapped[Decimal] = mapped_column(Numeric(5, 2))
    confidence: Mapped[Decimal] = mapped_column(Numeric(5, 2))
    recommendation: Mapped[str] = mapped_column(String(20))
    reasons: Mapped[list[str]] = mapped_column(JSONB)
    hard_conflicts: Mapped[list[str]] = mapped_column(JSONB)
    gaps: Mapped[list[str]] = mapped_column(JSONB)
    requested_information: Mapped[list[str]] = mapped_column(JSONB)
    interview_prep: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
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
    original_value: Mapped[Any | None] = mapped_column(JSONB, nullable=True)
    corrected_value: Mapped[Any | None] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    position: Mapped[Position] = relationship(back_populates="corrections")
