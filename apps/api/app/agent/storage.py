"""Encrypted goal fields, with read compatibility for pre-chat goal records."""

from __future__ import annotations

import json
from dataclasses import asdict
from typing import Any, cast
from uuid import uuid4

from sqlalchemy import JSON, Text
from sqlalchemy.types import TypeDecorator

from app.automation.crypto import EncryptionService
from app.core.config import get_settings


def seal(value: Any, field: str) -> dict[str, Any]:
    record = str(uuid4())
    encrypted = EncryptionService.from_settings(get_settings()).encrypt(
        json.dumps(value, ensure_ascii=False), record_id=record, field=field
    )
    return {"encrypted_goal_v1": True, "record_id": record, **asdict(encrypted)}


def unseal(value: Any, field: str) -> Any:
    if not isinstance(value, dict):
        return value
    data = cast(dict[str, Any], value).copy()
    if not data.get("encrypted_goal_v1"):
        return cast(Any, value)
    data.pop("encrypted_goal_v1")
    return json.loads(EncryptionService.from_settings(get_settings()).decrypt(field=field, **data))


class GoalText(TypeDecorator[str]):
    impl = Text
    cache_ok = True

    def __init__(self, field: str):
        super().__init__()
        self.field = field

    def process_bind_param(self, value: Any, dialect: Any) -> Any:
        return None if value is None else "encrypted-goal:" + json.dumps(seal(value, self.field))

    def process_result_value(self, value: Any, dialect: Any) -> Any:
        if isinstance(value, str) and value.startswith("encrypted-goal:"):
            return unseal(json.loads(value.removeprefix("encrypted-goal:")), self.field)
        return value


class GoalJSON(TypeDecorator[Any]):
    impl = JSON
    cache_ok = True

    def __init__(self, field: str):
        super().__init__()
        self.field = field

    def process_bind_param(self, value: Any, dialect: Any) -> Any:
        return seal(value, self.field)

    def process_result_value(self, value: Any, dialect: Any) -> Any:
        return unseal(value, self.field)
