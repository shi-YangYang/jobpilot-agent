"""Offline portable migration. Source writes must be stopped before export.

Backups contain private business data and model configuration.
Import builds and validates a whole directory, then renames it atomically.
Reverse restore only accepts an empty, migrated PostgreSQL database.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import json
import os
import shutil
from collections import defaultdict
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

from dotenv import dotenv_values
from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer
from sqlalchemy import select, text, update
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import models  # noqa: F401
from app.core.checkpoints import checkpoint_context
from app.core.database import Base
from app.core.first_release_migration import (
    GOAL_FIELDS,
    LEGACY_ENCRYPTED_TABLES,
    contains_sealed_goal_field,
)
from app.core.sqlite_migrations import SCHEMA_VERSION, upgrade_database

_MODELS = models

PG_VERSION = "0010_first_release"
ENCRYPTED_CHAT_VERSIONS = {"0009_agent_chat", "sqlite_0003"}
PRE_CHAT_VERSIONS = {"0008_goal_agent", "sqlite_0002"}
LEGACY_VERSIONS = {"0007_archived_source", "sqlite_0001"}
AGENT_TABLES = set(GOAL_FIELDS)
LOCAL_AUTH_TABLES = {"companion_credentials", "companion_access_tokens", "pairing_codes"}


def pack(value: Any) -> Any:
    # Every node is enveloped, including business dictionaries and lists.
    # User JSON keys can never be mistaken for a transport type marker.
    if isinstance(value, (UUID, Decimal, datetime, bytes)):
        return [
            type(value).__name__,
            base64.b64encode(value).decode() if isinstance(value, bytes) else str(value),
        ]
    if isinstance(value, dict):
        return ["dict", {key: pack(item) for key, item in cast(dict[str, Any], value).items()}]
    if isinstance(value, (tuple, list)):
        return ["list", [pack(item) for item in cast(list[Any], value)]]
    return ["scalar", value]


def unpack(value: Any) -> Any:
    kind, data = value
    if kind == "dict":
        return {key: unpack(item) for key, item in cast(dict[str, Any], data).items()}
    if kind == "list":
        return [unpack(item) for item in cast(list[Any], data)]
    if kind == "scalar":
        return data
    constructors = {
        "UUID": UUID,
        "Decimal": Decimal,
        "datetime": datetime.fromisoformat,
        "bytes": base64.b64decode,
    }
    return constructors[kind](data)


def config_from(path: Path) -> dict[str, Any]:
    config: dict[str, Any] = (
        json.loads(path.read_text()) if path.suffix == ".json" else dict(dotenv_values(path))
    )
    return config


def addresses(config: dict[str, Any], directory: Path) -> tuple[str, str]:
    if config.get("schema") == 1:
        return "sqlite+aiosqlite:///" + str(directory / "jobpilot.sqlite"), "sqlite:///" + str(
            directory / "checkpoints.sqlite"
        )
    return config["DATABASE_URL"], config["CHECKPOINT_DATABASE_URL"]


async def export_bundle(config_path: Path, destination: Path) -> None:
    if await asyncio.to_thread(destination.exists):
        raise ValueError("backup_already_exists")
    config = config_from(config_path)
    url, checkpoint_url = addresses(config, config_path.parent)
    from app.standalone.entry import lock_directory

    source_lock = lock_directory(config_path.parent) if config.get("schema") == 1 else None
    engine = create_async_engine(url)
    payload: dict[str, Any] = {
        "format": 1,
        "tables": {name: [] for name in LOCAL_AUTH_TABLES},
        "checkpoints": [],
        "config": {key: value for key, value in config.items() if key.startswith("LLM_")},
    }
    serde = JsonPlusSerializer()
    try:
        async with engine.begin() as connection:
            version = await connection.scalar(text("SELECT version_num FROM alembic_version"))
            if version not in {
                PG_VERSION,
                SCHEMA_VERSION,
                *LEGACY_VERSIONS,
                *PRE_CHAT_VERSIONS,
                *ENCRYPTED_CHAT_VERSIONS,
            }:
                raise ValueError("source_version_unsupported")
            payload["source_version"] = version
            legacy = version not in (PG_VERSION, SCHEMA_VERSION)
            tables = [
                table
                for table in Base.metadata.sorted_tables
                if (version not in LEGACY_VERSIONS or table.name not in AGENT_TABLES)
                and (version not in PRE_CHAT_VERSIONS or table.name != "agent_messages")
                and table.name not in LOCAL_AUTH_TABLES
            ]
            if engine.dialect.name == "postgresql":
                names = [table.name for table in tables]
                names += ["checkpoints", "checkpoint_writes", "checkpoint_blobs"]
                await connection.execute(text("LOCK TABLE " + ", ".join(names) + " IN SHARE MODE"))
            for table in tables:
                if legacy and table.name in LEGACY_ENCRYPTED_TABLES:
                    payload["tables"][table.name] = []
                    continue
                columns = [
                    c
                    for c in table.columns
                    if (version not in LEGACY_VERSIONS or c.name != "agent_goal_id")
                    and not (
                        version in PRE_CHAT_VERSIONS
                        and table.name == "agent_goals"
                        and c.name in {"title", "message_sequence", "chat_enabled"}
                    )
                ]
                rows = (await connection.execute(select(*columns))).mappings().all()
                payload["tables"][table.name] = [pack(dict(row)) for row in rows]
            async with checkpoint_context(checkpoint_url) as saver:
                async for checkpoint in saver.alist(None):
                    data = {
                        "config": checkpoint.config,
                        "checkpoint": checkpoint.checkpoint,
                        "metadata": checkpoint.metadata,
                        "parent_config": checkpoint.parent_config,
                        "pending_writes": checkpoint.pending_writes,
                    }
                    kind, blob = serde.dumps_typed(data)
                    payload["checkpoints"].append([kind, base64.b64encode(blob).decode()])
        normalize_bundle(payload)
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
        envelope = {
            "sha256": hashlib.sha256(body).hexdigest(),
            "payload": base64.b64encode(body).decode(),
        }
        with destination.open("x", encoding="utf8") as stream:
            json.dump(envelope, stream)
        await asyncio.to_thread(destination.chmod, 0o600)
    finally:
        await engine.dispose()
        if source_lock is not None:
            source_lock.close()


def read_bundle(source: Path) -> dict[str, Any]:
    envelope = json.loads(source.read_bytes())
    body = base64.b64decode(envelope["payload"], validate=True)
    if hashlib.sha256(body).hexdigest() != envelope["sha256"]:
        raise ValueError("backup_checksum_invalid")
    payload = json.loads(body)
    normalize_bundle(payload)
    return payload


def normalize_bundle(payload: dict[str, Any]) -> None:
    version = payload.get("source_version")
    legacy = version in {None, *PRE_CHAT_VERSIONS, *LEGACY_VERSIONS, *ENCRYPTED_CHAT_VERSIONS}
    if not legacy and version not in {PG_VERSION, SCHEMA_VERSION}:
        raise ValueError("source_version_unsupported")
    for name in LOCAL_AUTH_TABLES:
        payload["tables"][name] = []
    if legacy:
        payload["config"].pop("AUTOMATION_MASTER_KEY", None)
    expected = set(Base.metadata.tables)
    if set(payload["tables"]) == expected - AGENT_TABLES and payload.get("source_version") in {
        None,
        *LEGACY_VERSIONS,
    }:
        payload["tables"].update({name: [] for name in AGENT_TABLES})
    if payload.get("source_version") in PRE_CHAT_VERSIONS:
        payload["tables"].setdefault("agent_messages", [])
    if payload["format"] != 1 or set(payload["tables"]) != expected:
        raise ValueError("backup_schema_invalid")
    if legacy:
        discard_legacy_records(payload["tables"])


def discard_legacy_records(tables: dict[str, Any]) -> None:
    """Apply the first-release reset to an old portable backup, without a key."""
    for name in LEGACY_ENCRYPTED_TABLES:
        tables[name] = []

    for name in GOAL_FIELDS:
        tables[name] = [
            item for item in tables[name] if not contains_sealed_goal_field(name, unpack(item))
        ]
    goals = {unpack(item)["id"] for item in tables["agent_goals"]}
    for name in ("agent_messages", "agent_operations"):
        tables[name] = [item for item in tables[name] if unpack(item)["goal_id"] in goals]
    for name in ("evaluation_jobs", "search_tasks"):
        kept: list[Any] = []
        for item in tables[name]:
            row = unpack(item)
            if row.get("agent_goal_id") is not None and row["agent_goal_id"] not in goals:
                row["agent_goal_id"] = None
                if name == "search_tasks":
                    row["enabled"] = False
                elif row.get("status") in ("queued", "running"):
                    row.update(
                        status="failed", error_code="storage_upgrade", error_summary="原目标已清除"
                    )
            kept.append(pack(row))
        tables[name] = kept
    runs: list[Any] = []
    for item in tables["automation_runs"]:
        row = unpack(item)
        if row.get("agent_goal_id") not in goals:
            row["agent_goal_id"] = None
        if row["status"] in ("planned", "running"):
            row.update(status="stopped", stop_reason="storage_upgrade")
        runs.append(pack(row))
    tables["automation_runs"] = runs
    tables["notifications"] = [
        item
        for item in tables["notifications"]
        if not unpack(item)["dedupe_key"].startswith(
            ("message:", "calendar:", "approval:", "action:", "follow-up:")
        )
    ]


async def load_payload(payload: dict[str, Any], url: str, checkpoint_url: str) -> None:
    from app.core.config import Settings

    engine = create_async_engine(url)
    try:
        async with engine.begin() as connection:
            if engine.dialect.name == "sqlite":
                await connection.execute(text("PRAGMA foreign_keys=ON"))
                await connection.execute(text("PRAGMA defer_foreign_keys=ON"))
            for table in Base.metadata.sorted_tables:
                if await connection.scalar(select(table).limit(1)) is not None:
                    raise ValueError("target_not_empty")
            latest_jobs: list[tuple[UUID, UUID]] = []
            deferred_links: list[tuple[Any, str, UUID, UUID]] = []
            for table in Base.metadata.sorted_tables:
                rows = [unpack(row) for row in payload["tables"][table.name]]
                if table.name == "evaluation_jobs":
                    rows.sort(key=lambda row: row["queued_at"])
                for row in rows:
                    for foreign_key in table.foreign_keys:
                        field = foreign_key.parent.name
                        if foreign_key.column.table is table and row.get(field) is not None:
                            deferred_links.append((table, field, row["id"], row[field]))
                            row[field] = None
                    if table.name == "positions" and row["latest_succeeded_job_id"]:
                        latest_jobs.append((row["id"], row["latest_succeeded_job_id"]))
                        row["latest_succeeded_job_id"] = None
                    if table.name == "agent_goals":
                        row.update(status="paused", active_slot=None, search_authorized=False)
                        row.setdefault("title", "")
                        row.setdefault("message_sequence", 0)
                        row.setdefault("chat_enabled", False)
                    if table.name in {"automation_settings", "connector_status"}:
                        row.pop("risk_ack_version", None)
                    if table.name == "automation_settings":
                        row.pop("risk_ack_at", None)
                        row.pop("encryption_key_fingerprint", None)
                        row["enabled"] = False
                        row["emergency_stopped"] = True
                    if table.name == "automation_actions" and row["status"] in (
                        "running",
                        "leased",
                        "claimed",
                        "executing",
                    ):
                        row["status"] = "unknown"
                        row["result_code"] = "stopped_after_start"
                    if table.name == "evaluation_jobs" and row["status"] in ("queued", "running"):
                        row.update(
                            status="failed",
                            error_code="migration_interrupted",
                            error_summary="迁移前的评估已停止，请手动重试。",
                        )
                    await connection.execute(table.insert().values(**row))
            for position_id, job_id in latest_jobs:
                await connection.execute(
                    update(models.Position)
                    .where(models.Position.id == position_id)
                    .values(latest_succeeded_job_id=job_id)
                )
            for table, field, identifier, target in deferred_links:
                await connection.execute(
                    table.update().where(table.c.id == identifier).values(**{field: target})
                )
            if (
                engine.dialect.name == "sqlite"
                and (await connection.execute(text("PRAGMA foreign_key_check"))).first()
            ):
                raise ValueError("migration_foreign_key_invalid")
        from app.automation.service import emergency_stop

        async with async_sessionmaker(engine, expire_on_commit=False)() as session:
            await emergency_stop(session, Settings(), True)
        # These files live in an unpublished staging directory until both succeed.
        serde = JsonPlusSerializer()
        async with checkpoint_context(checkpoint_url) as saver:
            await saver.setup()
            for kind, blob in reversed(payload["checkpoints"]):
                item = cast(dict[str, Any], serde.loads_typed((kind, base64.b64decode(blob))))
                config = item["parent_config"] or {
                    "configurable": {
                        key: value
                        for key, value in item["config"]["configurable"].items()
                        if key != "checkpoint_id"
                    }
                }
                saved = await saver.aput(
                    config,
                    item["checkpoint"],
                    item["metadata"],
                    item["checkpoint"].get("channel_versions", {}),
                )
                tasks: dict[str, list[Any]] = defaultdict(list)
                for task, channel, value in cast(
                    list[tuple[str, str, Any]], item["pending_writes"] or []
                ):
                    tasks[task].append((channel, value))
                for task, writes in tasks.items():
                    await saver.aput_writes(saved, writes, task)
                check = await saver.aget_tuple(saved)
                if check is None or check.checkpoint != item["checkpoint"]:
                    raise ValueError("checkpoint_validation_failed")
    finally:
        await engine.dispose()


async def import_bundle(source: Path, destination: Path) -> None:
    if await asyncio.to_thread(destination.exists):
        raise ValueError("target_already_exists")
    payload = read_bundle(source)
    destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    stage = destination.with_name(destination.name + ".importing-" + uuid4().hex)
    stage.mkdir(mode=0o700)
    try:
        upgrade_database(stage / "jobpilot.sqlite")
        await load_payload(
            payload,
            "sqlite+aiosqlite:///" + str(stage / "jobpilot.sqlite"),
            "sqlite:///" + str(stage / "checkpoints.sqlite"),
        )
        (stage / "standalone.json").write_text(json.dumps({"schema": 1, **payload["config"]}))
        for file in stage.iterdir():
            file.chmod(0o600)
        # Atomic publication of config + business + workflow database together.
        stage.rename(destination)
    except BaseException:
        shutil.rmtree(stage)
        raise


async def restore_pg(source: Path, config_path: Path) -> None:
    config = config_from(config_path)
    if config.get("schema") == 1:
        raise ValueError("postgres_target_required")
    payload = read_bundle(source)
    engine = create_async_engine(config["DATABASE_URL"])
    try:
        async with engine.connect() as connection:
            if (
                await connection.scalar(text("SELECT version_num FROM alembic_version"))
                != PG_VERSION
            ):
                raise ValueError("target_version_unsupported")
    finally:
        await engine.dispose()
    await load_payload(payload, config["DATABASE_URL"], config["CHECKPOINT_DATABASE_URL"])


def main() -> None:
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["export", "import", "restore-pg"])
    parser.add_argument("--config", type=Path)
    parser.add_argument("--bundle", required=True, type=Path)
    parser.add_argument("--destination", type=Path)
    parser.add_argument("--source-stopped", action="store_true")
    args = parser.parse_args()
    if args.command == "export":
        if not args.source_stopped or not args.config:
            parser.error("stop source writes and supply --source-stopped --config")
        asyncio.run(export_bundle(args.config.resolve(), args.bundle.resolve()))
    elif args.command == "import":
        if not args.destination:
            parser.error("--destination required (must not exist)")
        asyncio.run(import_bundle(args.bundle.resolve(), args.destination.resolve()))
    else:
        if not args.config or not args.source_stopped:
            parser.error("empty stopped target --config required")
        asyncio.run(restore_pg(args.bundle.resolve(), args.config.resolve()))
    print("migration_operation_completed")


if __name__ == "__main__":
    main()
