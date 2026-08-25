from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
from dataclasses import dataclass
from typing import Any, cast
from uuid import UUID

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import Settings
from app.core.errors import AppError


@dataclass(frozen=True)
class EncryptedValue:
    ciphertext: str
    nonce: str
    key_version: int = 1


class EncryptionService:
    def __init__(self, key: bytes, *, key_version: int = 1) -> None:
        if len(key) != 32:
            raise ValueError("automation master key must contain exactly 32 bytes")
        self._key = key
        self.key_version = key_version
        self._aes = AESGCM(key)

    @classmethod
    def from_settings(cls, settings: Settings) -> EncryptionService:
        if not settings.automation_master_key:
            raise AppError(
                503,
                "automation_key_missing",
                "自动化加密密钥未配置；现有岗位评估仍可继续使用。",
            )
        try:
            key = base64.b64decode(settings.automation_master_key, validate=True)
            return cls(key)
        except (ValueError, TypeError) as error:
            raise AppError(
                503,
                "automation_key_invalid",
                "自动化加密密钥格式无效；不会生成临时密钥。",
            ) from error

    @staticmethod
    def _aad(record_id: UUID | str, field: str, key_version: int) -> bytes:
        return f"jobpilot:{record_id}:{field}:v{key_version}".encode()

    def encrypt(self, plaintext: str, *, record_id: UUID | str, field: str) -> EncryptedValue:
        nonce = os.urandom(12)
        ciphertext = self._aes.encrypt(
            nonce,
            plaintext.encode(),
            self._aad(record_id, field, self.key_version),
        )
        return EncryptedValue(
            ciphertext=base64.b64encode(ciphertext).decode(),
            nonce=base64.b64encode(nonce).decode(),
            key_version=self.key_version,
        )

    def decrypt(
        self,
        ciphertext: str,
        nonce: str,
        *,
        record_id: UUID | str,
        field: str,
        key_version: int,
    ) -> str:
        try:
            plaintext = self._aes.decrypt(
                base64.b64decode(nonce, validate=True),
                base64.b64decode(ciphertext, validate=True),
                self._aad(record_id, field, key_version),
            )
        except (InvalidTag, ValueError, TypeError) as error:
            raise AppError(
                409,
                "sensitive_data_unreadable",
                "该敏感记录无法使用当前本地密钥解密。",
            ) from error
        return plaintext.decode()

    def encrypt_json(
        self, value: dict[str, Any] | list[Any], *, record_id: UUID | str, field: str
    ) -> EncryptedValue:
        return self.encrypt(
            json.dumps(value, ensure_ascii=False, separators=(",", ":")),
            record_id=record_id,
            field=field,
        )

    def decrypt_json(
        self,
        ciphertext: str,
        nonce: str,
        *,
        record_id: UUID | str,
        field: str,
        key_version: int,
    ) -> dict[str, Any]:
        value = json.loads(
            self.decrypt(
                ciphertext,
                nonce,
                record_id=record_id,
                field=field,
                key_version=key_version,
            )
        )
        if not isinstance(value, dict):
            raise AppError(409, "sensitive_data_invalid", "敏感记录结构无效。")
        return cast(dict[str, Any], value)

    def identifier_hmac(self, value: str) -> str:
        return hmac.new(self._key, value.encode(), hashlib.sha256).hexdigest()

    def digest(self, value: str) -> str:
        return hashlib.sha256(value.encode()).hexdigest()
