"""Goal agent durable state and ownership."""

from alembic import op
import sqlalchemy as sa

revision = "0008_goal_agent"
down_revision = "0007_archived_source"
branch_labels = None
depends_on = None


def upgrade():
    for table in ("search_tasks", "automation_runs", "evaluation_jobs"):
        op.add_column(table, sa.Column("agent_goal_id", sa.Uuid(), nullable=True))
        op.create_index(f"ix_{table}_agent_goal_id", table, ["agent_goal_id"])
    op.create_table(
        "agent_goals",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("active_slot", sa.String(20), nullable=True),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("rounds", sa.Integer(), nullable=False),
        *[
            sa.Column(name, sa.JSON(), nullable=False)
            for name in ("plan", "feedback", "observations", "position_ids")
        ],
        sa.Column("search_authorized", sa.Boolean(), nullable=False),
        sa.Column("summary", sa.String(500), nullable=False),
        sa.Column("waiting_reason", sa.String(500), nullable=True),
        sa.Column("pending_ref", sa.String(100), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("uq_agent_goal_active", "agent_goals", ["active_slot"], unique=True)
    op.create_index("ix_agent_goals_status", "agent_goals", ["status"])
    op.create_table(
        "agent_operations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "goal_id",
            sa.Uuid(),
            sa.ForeignKey("agent_goals.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("action", sa.String(40), nullable=True),
        sa.Column("signature", sa.String(64), nullable=True),
        sa.Column("request", sa.JSON(), nullable=False),
        sa.Column("reference", sa.String(100), nullable=True),
        sa.UniqueConstraint("goal_id", "version", "sequence"),
    )
    op.create_index("ix_agent_operations_goal_id", "agent_operations", ["goal_id"])


def downgrade():
    raise RuntimeError("restore_verified_backup_required")
