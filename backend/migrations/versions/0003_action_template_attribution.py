"""Attribute automation actions to approved templates.

Revision ID: 0003_action_template_attribution
Revises: 0002_controlled_automation
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0003_action_template_attribution"
down_revision: str | None = "0002_controlled_automation"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.add_column("automation_actions", sa.Column("template_id", UUID, nullable=True))
    op.create_foreign_key(
        "fk_automation_actions_template_id",
        "automation_actions",
        "message_templates",
        ["template_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_automation_actions_template_id", "automation_actions", ["template_id"])


def downgrade() -> None:
    op.drop_index("ix_automation_actions_template_id", table_name="automation_actions")
    op.drop_constraint(
        "fk_automation_actions_template_id", "automation_actions", type_="foreignkey"
    )
    op.drop_column("automation_actions", "template_id")
