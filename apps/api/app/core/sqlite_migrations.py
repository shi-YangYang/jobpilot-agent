import sqlite3
from pathlib import Path

from alembic import command
from alembic.config import Config

SCHEMA_VERSION = "sqlite_0004"


def upgrade_database(database: Path) -> None:
    database.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    if database.is_symlink():
        raise RuntimeError("database_symlink_forbidden")
    if database.exists():
        with sqlite3.connect(database) as connection:
            tables = {
                row[0]
                for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")
            }
            if tables:
                if "alembic_version" not in tables:
                    raise RuntimeError("database_schema_unknown")
                versions = connection.execute("SELECT version_num FROM alembic_version").fetchall()
                if versions not in (
                    [(SCHEMA_VERSION,)],
                    [("sqlite_0001",)],
                    [("sqlite_0002",)],
                    [("sqlite_0003",)],
                ):
                    raise RuntimeError("database_schema_unsupported")
                if connection.execute("PRAGMA quick_check").fetchone() != ("ok",):
                    raise RuntimeError("database_corrupt")
    config = Config()
    config.set_main_option(
        "script_location", str(Path(__file__).resolve().parents[2] / "migrations_sqlite")
    )
    config.set_main_option("sqlalchemy.url", "sqlite:///" + str(database))
    command.upgrade(config, "head")
    database.chmod(0o600)
