"""First release business storage and desktop access tokens."""

from app.core.first_release_migration import upgrade_storage

revision = "sqlite_0004"
down_revision = "sqlite_0003"
branch_labels = None
depends_on = None


def upgrade():
    upgrade_storage()


def downgrade():
    raise RuntimeError("first_release_storage_is_irreversible")
