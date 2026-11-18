"""Durable encrypted agent conversations."""

from alembic import op
import sqlalchemy as sa

revision = "0009_agent_chat"
down_revision = "0008_goal_agent"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("agent_goals", sa.Column("title", sa.Text(), nullable=False, server_default=""))
    op.add_column(
        "agent_goals",
        sa.Column("message_sequence", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "agent_goals",
        sa.Column("chat_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.alter_column("agent_goals", "summary", type_=sa.Text())
    op.alter_column("agent_goals", "waiting_reason", type_=sa.Text())
    op.create_table(
        "agent_messages",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "goal_id",
            sa.Uuid(),
            sa.ForeignKey("agent_goals.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("request_id", sa.String(100), nullable=False),
        sa.Column("role", sa.String(20), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("intent", sa.String(30)),
        sa.Column("position_id", sa.Uuid()),
        sa.Column("context_valid", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("goal_id", "sequence"),
        sa.UniqueConstraint("goal_id", "request_id"),
    )
    op.create_index("ix_agent_messages_goal_id", "agent_messages", ["goal_id"])


def downgrade():
    raise RuntimeError("chat_data_preserving_rollback_required")
