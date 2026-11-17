"""Preserve the stage of archived positions without rewriting historical rows."""

from alembic import op
import sqlalchemy as sa

revision = "0007_archived_source"
down_revision = "0006_desktop_key_fp"
branch_labels = None
depends_on = None


def upgrade():
    op.drop_constraint("ck_position_application_status", "positions", type_="check")
    op.create_check_constraint(
        "ck_position_application_status",
        "positions",
        "length(btrim(application_status)) BETWEEN 1 AND 32",
    )
    op.add_column("positions", sa.Column("archived_from_status", sa.String(32), nullable=True))


def downgrade():
    op.drop_constraint("ck_position_application_status", "positions", type_="check")
    op.execute(
        "ALTER TABLE positions ADD CONSTRAINT ck_position_application_status CHECK (application_status IN ('saved', 'planned', 'applied', 'chatting', 'interviewing', 'offered', 'rejected', 'withdrawn', 'closed')) NOT VALID"
    )
    op.drop_column("positions", "archived_from_status")
