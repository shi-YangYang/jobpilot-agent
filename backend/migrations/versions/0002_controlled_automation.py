"""Add controlled recruiting automation domain.

Revision ID: 0002_controlled_automation
Revises: 0001_initial
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0002_controlled_automation"
down_revision: str | None = "0001_initial"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)
JSONB = postgresql.JSONB(astext_type=sa.Text())
TZ = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "automation_settings",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("singleton_key", sa.String(32), nullable=False, unique=True),
        sa.Column("risk_ack_at", TZ),
        sa.Column("risk_ack_version", sa.String(40)),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("emergency_stopped", sa.Boolean(), nullable=False),
        sa.Column("timezone", sa.String(80), nullable=False),
        sa.Column("window_start", sa.String(5)),
        sa.Column("window_end", sa.String(5)),
        sa.Column("minimum_score", sa.Numeric(5, 1), nullable=False),
        sa.Column("minimum_coverage", sa.Numeric(5, 2), nullable=False),
        sa.Column("daily_evaluation_limit", sa.Integer(), nullable=False),
        sa.Column("daily_contact_limit", sa.Integer(), nullable=False),
        sa.Column("daily_provider_request_limit", sa.Integer(), nullable=False),
        sa.Column("daily_token_limit", sa.Integer(), nullable=False),
        sa.Column("daily_cost_limit_usd", sa.Numeric(12, 6), nullable=False),
        sa.Column("run_page_limit", sa.Integer(), nullable=False),
        sa.Column("run_job_limit", sa.Integer(), nullable=False),
        sa.Column("run_action_limit", sa.Integer(), nullable=False),
        sa.Column("run_duration_seconds", sa.Integer(), nullable=False),
        sa.Column("policy_version", sa.Integer(), nullable=False),
        sa.Column("created_at", TZ, nullable=False),
        sa.Column("updated_at", TZ, nullable=False),
    )
    op.create_table(
        "search_tasks",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("keywords", JSONB, nullable=False),
        sa.Column("city", sa.String(120)),
        sa.Column("salary_min", sa.Integer()),
        sa.Column("salary_max", sa.Integer()),
        sa.Column("experience", sa.String(120)),
        sa.Column("education", sa.String(120)),
        sa.Column("excluded_companies", JSONB, nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("last_run_at", TZ),
        sa.Column("created_at", TZ, nullable=False),
        sa.Column("updated_at", TZ, nullable=False),
    )
    op.create_table(
        "message_templates",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("kind", sa.String(40), nullable=False),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("tone", sa.String(120), nullable=False),
        sa.Column("forbidden_terms", JSONB, nullable=False),
        sa.Column("approved_at", TZ),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("created_at", TZ, nullable=False),
        sa.Column("updated_at", TZ, nullable=False),
    )
    op.create_table(
        "automation_runs",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("kind", sa.String(32), nullable=False),
        sa.Column("search_task_id", UUID, sa.ForeignKey("search_tasks.id", ondelete="SET NULL")),
        sa.Column("date_bucket", sa.String(16), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("budget_snapshot", JSONB, nullable=False),
        sa.Column("counts", JSONB, nullable=False),
        sa.Column("stop_reason", sa.String(120)),
        sa.Column("started_at", TZ),
        sa.Column("finished_at", TZ),
        sa.Column("created_at", TZ, nullable=False),
    )
    op.create_index("ix_automation_runs_search_task_id", "automation_runs", ["search_task_id"])
    op.create_index(
        "uq_automation_runs_scheduled_daily",
        "automation_runs",
        ["search_task_id", "date_bucket"],
        unique=True,
        postgresql_where=sa.text("kind = 'scheduled'"),
    )
    op.create_table(
        "platform_positions",
        sa.Column("id", UUID, primary_key=True),
        sa.Column(
            "position_id", UUID, sa.ForeignKey("positions.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("platform", sa.String(40), nullable=False),
        sa.Column("external_id_hmac", sa.String(64), nullable=False),
        sa.Column("encrypted_external_id", sa.Text(), nullable=False),
        sa.Column("external_id_nonce", sa.String(32), nullable=False),
        sa.Column("key_version", sa.Integer(), nullable=False),
        sa.Column("source_url", sa.Text(), nullable=False),
        sa.Column("source_task_ids", JSONB, nullable=False),
        sa.Column("first_discovered_at", TZ, nullable=False),
        sa.Column("last_seen_at", TZ, nullable=False),
        sa.UniqueConstraint("platform", "external_id_hmac"),
    )
    op.create_index("ix_platform_positions_position_id", "platform_positions", ["position_id"])
    op.create_table(
        "job_versions",
        sa.Column("id", UUID, primary_key=True),
        sa.Column(
            "platform_position_id",
            UUID,
            sa.ForeignKey("platform_positions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "evaluation_job_id", UUID, sa.ForeignKey("evaluation_jobs.id", ondelete="SET NULL")
        ),
        sa.Column("content_hash", sa.String(64), nullable=False),
        sa.Column("ciphertext", sa.Text(), nullable=False),
        sa.Column("nonce", sa.String(32), nullable=False),
        sa.Column("key_version", sa.Integer(), nullable=False),
        sa.Column("captured_at", TZ, nullable=False),
        sa.UniqueConstraint("platform_position_id", "content_hash"),
    )
    op.create_index(
        "ix_job_versions_platform_position_id", "job_versions", ["platform_position_id"]
    )
    op.create_table(
        "conversations",
        sa.Column("id", UUID, primary_key=True),
        sa.Column(
            "position_id", UUID, sa.ForeignKey("positions.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("platform", sa.String(40), nullable=False),
        sa.Column("external_thread_hmac", sa.String(64), nullable=False),
        sa.Column("encrypted_thread_id", sa.Text(), nullable=False),
        sa.Column("thread_nonce", sa.String(32), nullable=False),
        sa.Column("recruiter_hmac", sa.String(64), nullable=False),
        sa.Column("encrypted_recruiter_metadata", sa.Text(), nullable=False),
        sa.Column("recruiter_nonce", sa.String(32), nullable=False),
        sa.Column("key_version", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("auto_reply_failures", sa.Integer(), nullable=False),
        sa.Column("follow_up_sent_at", TZ),
        sa.Column("created_at", TZ, nullable=False),
        sa.Column("updated_at", TZ, nullable=False),
        sa.UniqueConstraint("platform", "external_thread_hmac"),
    )
    op.create_index("ix_conversations_position_id", "conversations", ["position_id"])
    op.create_table(
        "conversation_messages",
        sa.Column("id", UUID, primary_key=True),
        sa.Column(
            "conversation_id",
            UUID,
            sa.ForeignKey("conversations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("external_message_hmac", sa.String(64), nullable=False),
        sa.Column("sender", sa.String(32), nullable=False),
        sa.Column("direction", sa.String(16), nullable=False),
        sa.Column("platform_time", TZ, nullable=False),
        sa.Column("synced_at", TZ, nullable=False),
        sa.Column("ciphertext", sa.Text(), nullable=False),
        sa.Column("nonce", sa.String(32), nullable=False),
        sa.Column("key_version", sa.Integer(), nullable=False),
        sa.Column("intent", sa.String(80)),
        sa.Column("status", sa.String(32), nullable=False),
        sa.UniqueConstraint("conversation_id", "external_message_hmac"),
    )
    op.create_index(
        "ix_conversation_messages_conversation_id", "conversation_messages", ["conversation_id"]
    )
    op.create_table(
        "automation_actions",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("run_id", UUID, sa.ForeignKey("automation_runs.id", ondelete="SET NULL")),
        sa.Column("position_id", UUID, sa.ForeignKey("positions.id", ondelete="CASCADE")),
        sa.Column("kind", sa.String(40), nullable=False),
        sa.Column("target_hmac", sa.String(64), nullable=False),
        sa.Column("idempotency_key", sa.String(128), nullable=False, unique=True),
        sa.Column("trigger_source", sa.String(80), nullable=False),
        sa.Column("policy_snapshot", JSONB, nullable=False),
        sa.Column("payload_ciphertext", sa.Text(), nullable=False),
        sa.Column("payload_nonce", sa.String(32), nullable=False),
        sa.Column("key_version", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("lease_owner", sa.String(120)),
        sa.Column("lease_expires_at", TZ),
        sa.Column("result_code", sa.String(80)),
        sa.Column("safe_error", sa.String(300)),
        sa.Column("created_at", TZ, nullable=False),
        sa.Column("started_at", TZ),
        sa.Column("finished_at", TZ),
    )
    op.create_index("ix_automation_actions_run_id", "automation_actions", ["run_id"])
    op.create_index("ix_automation_actions_position_id", "automation_actions", ["position_id"])
    op.create_index("ix_automation_actions_status", "automation_actions", ["status"])
    op.create_table(
        "approval_items",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("kind", sa.String(60), nullable=False),
        sa.Column("source", sa.String(80), nullable=False),
        sa.Column("position_id", UUID, sa.ForeignKey("positions.id", ondelete="CASCADE")),
        sa.Column(
            "related_action_id", UUID, sa.ForeignKey("automation_actions.id", ondelete="SET NULL")
        ),
        sa.Column("summary_ciphertext", sa.Text(), nullable=False),
        sa.Column("payload_ciphertext", sa.Text(), nullable=False),
        sa.Column("summary_nonce", sa.String(32), nullable=False),
        sa.Column("payload_nonce", sa.String(32), nullable=False),
        sa.Column("key_version", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("decision_at", TZ),
        sa.Column("created_at", TZ, nullable=False),
    )
    op.create_index("ix_approval_items_position_id", "approval_items", ["position_id"])
    op.create_index("ix_approval_items_status", "approval_items", ["status"])
    op.create_table(
        "calendar_events",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("position_id", UUID, sa.ForeignKey("positions.id", ondelete="CASCADE")),
        sa.Column("kind", sa.String(40), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("start_at", TZ),
        sa.Column("end_at", TZ),
        sa.Column("timezone", sa.String(80), nullable=False),
        sa.Column("details_ciphertext", sa.Text(), nullable=False),
        sa.Column("nonce", sa.String(32), nullable=False),
        sa.Column("key_version", sa.Integer(), nullable=False),
        sa.Column("supersedes_id", UUID, sa.ForeignKey("calendar_events.id", ondelete="SET NULL")),
        sa.Column("created_at", TZ, nullable=False),
        sa.Column("updated_at", TZ, nullable=False),
    )
    op.create_index("ix_calendar_events_position_id", "calendar_events", ["position_id"])
    op.create_table(
        "notifications",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("position_id", UUID, sa.ForeignKey("positions.id", ondelete="CASCADE")),
        sa.Column("type", sa.String(60), nullable=False),
        sa.Column("safe_summary", sa.String(240), nullable=False),
        sa.Column("dedupe_key", sa.String(128), nullable=False, unique=True),
        sa.Column("target_url", sa.String(300)),
        sa.Column("read_at", TZ),
        sa.Column("processed_at", TZ),
        sa.Column("displayed_at", TZ),
        sa.Column("created_at", TZ, nullable=False),
    )
    op.create_index("ix_notifications_position_id", "notifications", ["position_id"])
    op.create_table(
        "pairing_codes",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("code_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("expires_at", TZ, nullable=False),
        sa.Column("used_at", TZ),
        sa.Column("created_at", TZ, nullable=False),
    )
    op.create_table(
        "companion_credentials",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("credential_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("device_id", sa.String(120), nullable=False, unique=True),
        sa.Column("device_label", sa.String(160), nullable=False),
        sa.Column("created_at", TZ, nullable=False),
        sa.Column("expires_at", TZ, nullable=False),
        sa.Column("revoked_at", TZ),
        sa.Column("last_seen_at", TZ),
    )
    op.create_table(
        "connector_status",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("connector", sa.String(40), nullable=False, unique=True),
        sa.Column("version", sa.String(40), nullable=False),
        sa.Column("state", sa.String(40), nullable=False),
        sa.Column("last_success_at", TZ),
        sa.Column("risk_ack_version", sa.String(40)),
        sa.Column("compatibility_reason", sa.String(240)),
        sa.Column("updated_at", TZ, nullable=False),
    )
    op.create_table(
        "companion_events",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("event_id", sa.String(128), nullable=False, unique=True),
        sa.Column("event_type", sa.String(60), nullable=False),
        sa.Column("safe_payload", JSONB, nullable=False),
        sa.Column("created_at", TZ, nullable=False),
    )


def downgrade() -> None:
    for table in (
        "companion_events",
        "connector_status",
        "companion_credentials",
        "pairing_codes",
        "notifications",
        "calendar_events",
        "approval_items",
        "automation_actions",
        "conversation_messages",
        "conversations",
        "job_versions",
        "platform_positions",
        "automation_runs",
        "message_templates",
        "search_tasks",
        "automation_settings",
    ):
        op.drop_table(table)
