"""Add desktop runtime encryption-key fingerprint.

Revision ID: 0006_desktop_key_fp
Revises: 0005_automation_llm_usage
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006_desktop_key_fp"
down_revision: str | None = "0005_automation_llm_usage"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "automation_settings",
        sa.Column("encryption_key_fingerprint", sa.String(64), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("automation_settings", "encryption_key_fingerprint")
