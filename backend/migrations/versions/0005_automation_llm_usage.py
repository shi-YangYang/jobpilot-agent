"""Persist automation LLM budget usage.

Revision ID: 0005_automation_llm_usage
Revises: 0004_automation_safety_closure
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0005_automation_llm_usage"
down_revision: str | None = "0004_automation_safety_closure"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)
TZ = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "automation_llm_usages",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("run_id", UUID, sa.ForeignKey("automation_runs.id", ondelete="SET NULL")),
        sa.Column("purpose", sa.String(60), nullable=False),
        sa.Column("source_ref", sa.String(128), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("input_tokens", sa.Integer(), nullable=False),
        sa.Column("output_tokens", sa.Integer(), nullable=False),
        sa.Column("provider_requests", sa.Integer(), nullable=False),
        sa.Column("estimated_cost_usd", sa.Numeric(12, 6), nullable=False),
        sa.Column("created_at", TZ, nullable=False),
    )
    op.create_index("ix_automation_llm_usages_run_id", "automation_llm_usages", ["run_id"])
    op.create_index("ix_automation_llm_usages_source_ref", "automation_llm_usages", ["source_ref"])


def downgrade() -> None:
    op.drop_table("automation_llm_usages")
