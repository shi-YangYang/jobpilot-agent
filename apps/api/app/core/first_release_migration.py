"""Shared Spec 010 Alembic operations for the two product databases."""

import base64
import json
from collections.abc import Mapping
from typing import Any, cast
from uuid import UUID

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

# All records in these tables contained at least one encrypted business field.
LEGACY_ENCRYPTED_TABLES = (
    "approval_items",
    "automation_actions",
    "calendar_events",
    "conversation_messages",
    "conversations",
    "job_versions",
    "platform_positions",
)


# GoalText used a prefix followed by JSON; GoalJSON stored the envelope directly.
# Plain data from earlier releases can contain the prefix or marker as user content.
GOAL_FIELDS = {
    "agent_goals": (
        ("text", "title", "summary", "waiting_reason"),
        ("plan", "feedback", "observations"),
    ),
    "agent_messages": (("body",), ()),
    "agent_operations": ((), ("request",)),
}


def _sealed_envelope(value: Any) -> bool:
    if not isinstance(value, dict):
        return False
    data = cast(dict[str, Any], value)
    if set(data) != {"encrypted_goal_v1", "record_id", "key_version", "nonce", "ciphertext"}:
        return False
    if (
        data["encrypted_goal_v1"] is not True
        or type(data["key_version"]) is not int
        or data["key_version"] != 1
    ):
        return False
    if not all(isinstance(data[key], str) for key in ("record_id", "nonce", "ciphertext")):
        return False
    try:
        record_id = UUID(data["record_id"])
        nonce = base64.b64decode(data["nonce"], validate=True)
        ciphertext = base64.b64decode(data["ciphertext"], validate=True)
    except ValueError:
        return False
    # The old writer used a canonical uuid4, a 96-bit nonce and an AES-GCM tag.
    return (
        record_id.version == 4
        and str(record_id) == data["record_id"]
        and len(nonce) == 12
        and len(ciphertext) > 16
        and base64.b64encode(nonce).decode("ascii") == data["nonce"]
        and base64.b64encode(ciphertext).decode("ascii") == data["ciphertext"]
    )


def contains_sealed_goal_field(table: str, row: Mapping[str, Any]) -> bool:
    text_fields, json_fields = GOAL_FIELDS[table]
    for name in text_fields:
        value = row.get(name)
        if isinstance(value, str) and value.startswith("encrypted-goal:"):
            try:
                envelope = json.loads(value.removeprefix("encrypted-goal:"))
            except (ValueError, RecursionError):
                continue
            if _sealed_envelope(envelope):
                return True
    return any(_sealed_envelope(row.get(name)) for name in json_fields)


def _delete_sealed_rows(name: str) -> None:
    connection = op.get_bind()
    text_fields, json_fields = GOAL_FIELDS[name]
    table = sa.table(
        name,
        sa.column("id", sa.Uuid()),
        *(sa.column(field, sa.Text()) for field in text_fields),
        *(sa.column(field, sa.JSON()) for field in json_fields),
    )
    query = sa.select(table).order_by(table.c.id).limit(256)
    last_id = None
    while True:
        page = query if last_id is None else query.where(table.c.id > last_id)
        rows = connection.execute(page).mappings().all()
        if not rows:
            break
        ids = [row["id"] for row in rows if contains_sealed_goal_field(name, dict(row))]
        if ids:
            connection.execute(table.delete().where(table.c.id.in_(ids)))
        last_id = rows[-1]["id"]


def upgrade_storage() -> None:
    postgres = op.get_bind().dialect.name == "postgresql"
    for table in LEGACY_ENCRYPTED_TABLES:
        op.execute(f"DELETE FROM {table}")
    for table in GOAL_FIELDS:
        _delete_sealed_rows(table)
    op.execute(
        "UPDATE agent_goals SET status='paused', active_slot=NULL, search_authorized=false, "
        "pending_ref=NULL WHERE active_slot IS NOT NULL OR pending_ref IS NOT NULL"
    )
    orphan = "agent_goal_id IS NOT NULL AND agent_goal_id NOT IN (SELECT id FROM agent_goals)"
    op.execute(f"UPDATE search_tasks SET enabled=false WHERE {orphan}")
    op.execute(
        f"UPDATE evaluation_jobs SET status='failed', error_code='storage_upgrade', "
        f"error_summary='原目标已清除' WHERE status IN ('queued','running') AND {orphan}"
    )
    for table in ("automation_runs", "search_tasks", "evaluation_jobs"):
        op.execute(f"UPDATE {table} SET agent_goal_id=NULL WHERE {orphan}")
    op.execute(
        "UPDATE automation_runs SET status='stopped', stop_reason='storage_upgrade' "
        "WHERE status IN ('planned','running')"
    )
    op.execute("UPDATE automation_settings SET enabled=false, emergency_stopped=true")
    for prefix in ("message:", "calendar:", "approval:", "action:", "follow-up:"):
        op.execute(f"DELETE FROM notifications WHERE dedupe_key LIKE '{prefix}%'")

    # Renames retain the existing unique indexes. Binary envelopes are removed
    # only after their records have been deleted within this same transaction.
    for table, old, new in (
        ("platform_positions", "external_id_hmac", "external_id_digest"),
        ("platform_positions", "encrypted_external_id", "external_id"),
        ("job_versions", "ciphertext", "jd_text"),
        ("conversations", "external_thread_hmac", "external_thread_digest"),
        ("conversations", "encrypted_thread_id", "thread_id"),
        ("conversations", "recruiter_hmac", "recruiter_digest"),
        ("conversation_messages", "external_message_hmac", "external_message_digest"),
        ("conversation_messages", "ciphertext", "body"),
        ("automation_actions", "target_hmac", "target_digest"),
        ("approval_items", "summary_ciphertext", "summary"),
    ):
        op.execute(f"ALTER TABLE {table} RENAME COLUMN {old} TO {new}")

    json_columns = (
        ("conversations", "encrypted_recruiter_metadata", "recruiter_metadata"),
        ("automation_actions", "payload_ciphertext", "payload"),
        ("approval_items", "payload_ciphertext", "payload"),
        ("calendar_events", "details_ciphertext", "details"),
    )
    for table, old, new in json_columns:
        op.drop_column(table, old)
        op.add_column(table, sa.Column(new, JSONB() if postgres else sa.JSON(), nullable=False))

    for table, names in (
        ("platform_positions", ("external_id_nonce", "key_version")),
        ("job_versions", ("nonce", "key_version")),
        ("conversations", ("thread_nonce", "recruiter_nonce", "key_version")),
        ("conversation_messages", ("nonce", "key_version")),
        ("automation_actions", ("payload_nonce", "key_version")),
        ("approval_items", ("summary_nonce", "payload_nonce", "key_version")),
        ("calendar_events", ("nonce", "key_version")),
        ("automation_settings", ("encryption_key_fingerprint",)),
    ):
        for name in names:
            op.drop_column(table, name)
    op.create_table(
        "companion_access_tokens",
        sa.Column("token_hash", sa.String(64), primary_key=True),
        sa.Column(
            "credential_id",
            sa.Uuid(),
            sa.ForeignKey("companion_credentials.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_companion_access_tokens_expires_at", "companion_access_tokens", ["expires_at"]
    )
