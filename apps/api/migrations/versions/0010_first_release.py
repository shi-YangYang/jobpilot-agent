"""First release business storage and desktop access tokens."""

from app.core.first_release_migration import upgrade_storage

revision = "0010_first_release"
down_revision = "0009_agent_chat"
branch_labels = None
depends_on = None


def upgrade():
    upgrade_storage()


def downgrade():
    raise RuntimeError("first_release_storage_is_irreversible")
