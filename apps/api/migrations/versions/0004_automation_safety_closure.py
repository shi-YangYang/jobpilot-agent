"""Close automation budget and action attribution gaps.

Revision ID: 0004_automation_safety_closure
Revises: 0003_action_template_attribution
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0004_automation_safety_closure"
down_revision: str | None = "0003_action_template_attribution"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.add_column("evaluation_jobs", sa.Column("automation_run_id", UUID, nullable=True))
    op.add_column(
        "evaluation_jobs", sa.Column("provider_request_budget", sa.Integer(), nullable=True)
    )
    op.add_column("evaluation_jobs", sa.Column("input_token_budget", sa.Integer(), nullable=True))
    op.add_column("evaluation_jobs", sa.Column("output_token_budget", sa.Integer(), nullable=True))
    op.create_foreign_key(
        "fk_evaluation_jobs_automation_run_id",
        "evaluation_jobs",
        "automation_runs",
        ["automation_run_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_evaluation_jobs_automation_run_id", "evaluation_jobs", ["automation_run_id"]
    )
    op.add_column("automation_actions", sa.Column("evaluation_job_id", UUID, nullable=True))
    op.create_foreign_key(
        "fk_automation_actions_evaluation_job_id",
        "automation_actions",
        "evaluation_jobs",
        ["evaluation_job_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_automation_actions_evaluation_job_id", "automation_actions", ["evaluation_job_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_automation_actions_evaluation_job_id", table_name="automation_actions")
    op.drop_constraint(
        "fk_automation_actions_evaluation_job_id", "automation_actions", type_="foreignkey"
    )
    op.drop_column("automation_actions", "evaluation_job_id")
    op.drop_index("ix_evaluation_jobs_automation_run_id", table_name="evaluation_jobs")
    op.drop_constraint(
        "fk_evaluation_jobs_automation_run_id", "evaluation_jobs", type_="foreignkey"
    )
    op.drop_column("evaluation_jobs", "output_token_budget")
    op.drop_column("evaluation_jobs", "input_token_budget")
    op.drop_column("evaluation_jobs", "provider_request_budget")
    op.drop_column("evaluation_jobs", "automation_run_id")
