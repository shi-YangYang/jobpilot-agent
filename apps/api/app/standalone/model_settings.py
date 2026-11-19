"""Local desktop configuration; the trusted runtime supplies the path, never HTTP."""

from __future__ import annotations

import asyncio
import json
import os
import tempfile
from pathlib import Path
from typing import Any, Literal, cast
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.errors import AppError
from app.providers.base import ProviderFailure
from app.providers.openai_compatible import OpenAICompatibleProvider

router = APIRouter(prefix="/model-settings", tags=["model-settings"])


class ModelConnection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    base_url: str = Field(default="https://api.deepseek.com", max_length=500)
    api_key: str = Field(default="", max_length=2000)
    clear_key: bool = False

    @field_validator("base_url")
    @classmethod
    def valid_url(cls, value: str) -> str:
        value = value.strip()
        url = urlsplit(value)
        if (
            url.scheme not in {"http", "https"}
            or not url.hostname
            or url.username
            or url.password
            or url.query
            or url.fragment
        ):
            raise ValueError("请输入有效模型服务地址")
        if url.scheme != "https" and url.hostname not in {"localhost", "127.0.0.1", "::1"}:
            raise ValueError("远程模型服务必须使用 HTTPS")
        return value.rstrip("/")


class ModelWrite(ModelConnection):
    provider: Literal["fake", "openai-compatible"]
    model: str = Field(default="deepseek-flash", min_length=1, max_length=120)


class ModelListRead(BaseModel):
    models: list[str]


class ModelRead(BaseModel):
    editable: bool
    provider: str
    base_url: str
    model: str
    configured: bool
    restart_required: bool = False


class ModelTestRead(BaseModel):
    success: bool
    message: str


class Probe(BaseModel):
    ok: bool


def config_path(request: Request) -> Path:
    path = getattr(request.app.state, "standalone_config_path", None)
    if not isinstance(path, Path) or path.name != "standalone.json" or path.is_symlink():
        raise AppError(403, "desktop_required", "请在独立桌面版中配置模型。")
    return path


def read_config(path: Path) -> dict[str, Any]:
    config = json.loads(path.read_text())
    if config.get("schema") != 1:
        raise AppError(409, "runtime_config_invalid", "本机配置无法读取。")
    return config


def public(config: dict[str, Any], restart: bool = False) -> ModelRead:
    return ModelRead(
        editable=True,
        provider=config.get("LLM_PROVIDER", "fake"),
        base_url=config.get("LLM_BASE_URL", "https://api.deepseek.com"),
        model=config.get("LLM_MODEL", "deepseek-flash"),
        configured=bool(config.get("LLM_API_KEY")),
        restart_required=restart,
    )


def connection_key(config: dict[str, Any], payload: ModelConnection) -> str:
    if payload.clear_key:
        return ""
    if payload.api_key:
        return payload.api_key
    stored = config.get("LLM_API_KEY", "")
    if stored and payload.base_url != config.get("LLM_BASE_URL", "https://api.deepseek.com").rstrip(
        "/"
    ):
        raise AppError(422, "model_address_changed", "服务地址已改变，请重新输入 API Key。")
    return stored


def merged(config: dict[str, Any], payload: ModelWrite) -> dict[str, Any]:
    result = {
        **config,
        "LLM_PROVIDER": payload.provider,
        "LLM_BASE_URL": payload.base_url,
        "LLM_MODEL": payload.model,
    }
    key = connection_key(config, payload)
    if key:
        result["LLM_API_KEY"] = key
    else:
        result.pop("LLM_API_KEY", None)
    return result


def save_config(path: Path, payload: ModelWrite) -> dict[str, Any]:
    config = merged(read_config(path), payload)
    write_config(path, config)
    return config


def write_config(path: Path, config: dict[str, Any]) -> None:
    fd, temporary = tempfile.mkstemp(prefix=".model-", dir=path.parent)
    try:
        with os.fdopen(fd, "w") as stream:
            os.fchmod(stream.fileno(), 0o600)
            json.dump(config, stream)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


@router.get("", response_model=ModelRead)
async def get_model_settings(request: Request) -> ModelRead:
    if not getattr(request.app.state, "standalone_config_path", None):
        return ModelRead(
            editable=False,
            provider="fake",
            base_url="https://api.deepseek.com",
            model="deepseek-flash",
            configured=False,
        )
    config = await asyncio.to_thread(read_config, config_path(request))
    from app.core.config import get_settings

    active = get_settings()
    changed = (
        active.llm_provider != config.get("LLM_PROVIDER", "fake")
        or active.llm_model != config.get("LLM_MODEL", active.llm_model)
        or active.llm_api_key != config.get("LLM_API_KEY", "")
        or active.llm_base_url != config.get("LLM_BASE_URL", active.llm_base_url)
    )
    return public(config, changed)


@router.put("", response_model=ModelRead)
async def put_model_settings(payload: ModelWrite, request: Request) -> ModelRead:
    config = await asyncio.to_thread(save_config, config_path(request), payload)
    return public(config, True)


@router.post("/test", response_model=ModelTestRead)
async def test_model_settings(payload: ModelWrite, request: Request) -> ModelTestRead:
    config = merged(await asyncio.to_thread(read_config, config_path(request)), payload)
    if payload.provider == "fake":
        return ModelTestRead(success=True, message="演示模式，无需连接模型服务。")
    if not config.get("LLM_API_KEY"):
        raise AppError(422, "model_key_required", "请输入 API Key。")
    provider = OpenAICompatibleProvider(
        base_url=payload.base_url, model=payload.model, api_key=config["LLM_API_KEY"], timeout=15
    )
    try:
        result = await provider.generate(
            schema=Probe,
            system_prompt='连接测试。只输出 {"ok":true}。',
            payload={"test": "synthetic connection probe"},
            remaining_input_tokens=1000,
            remaining_output_tokens=128,
            remaining_requests=3,
        )
        return ModelTestRead(
            success=result.value.ok,
            message="连接成功。保存后重启应用生效。"
            if result.value.ok
            else "模型未通过连接测试，请检查模型配置。",
        )
    except ProviderFailure:
        return ModelTestRead(
            success=False, message="连接失败，请检查服务地址、模型名称、API Key 和网络。"
        )


@router.post("/models", response_model=ModelListRead)
async def list_models(payload: ModelConnection, request: Request) -> ModelListRead:
    config = await asyncio.to_thread(read_config, config_path(request))
    key = connection_key(config, payload)
    if not key:
        raise AppError(422, "model_key_required", "请输入 API Key。")
    try:
        async with (
            asyncio.timeout(20),
            httpx.AsyncClient(timeout=15, follow_redirects=False) as client,
            client.stream(
                "GET", f"{payload.base_url}/models", headers={"Authorization": f"Bearer {key}"}
            ) as response,
        ):
            if response.status_code in {401, 403}:
                raise AppError(422, "model_list_auth", "认证失败，请检查 API Key。")
            if response.status_code in {404, 405, 501}:
                raise AppError(
                    422, "model_list_unsupported", "服务不支持获取模型，请直接输入模型 ID。"
                )
            if response.status_code != 200:
                raise AppError(
                    502,
                    "model_list_failed",
                    "获取失败，请检查服务地址或稍后重试；也可直接输入模型 ID。",
                )
            data = bytearray()
            async for chunk in response.aiter_bytes():
                data.extend(chunk)
                if len(data) > 2 * 1024 * 1024:
                    raise AppError(502, "model_list_too_large", "模型列表过大，请直接输入模型 ID。")
        body = json.loads(data)
        rows: Any = cast(dict[str, Any], body).get("data") if isinstance(body, dict) else None
        if not isinstance(rows, list):
            raise ValueError("invalid model list")
        ids: list[str] = []
        for row in cast(list[Any], rows):
            model: Any = cast(dict[str, Any], row).get("id") if isinstance(row, dict) else None
            if (
                not isinstance(model, str)
                or not model.strip()
                or len(model) > 120
                or any(ord(c) < 32 for c in model)
                or key in model
            ):
                raise ValueError("invalid model id")
            ids.append(model.strip())
        return ModelListRead(models=list(dict.fromkeys(ids)))
    except (httpx.TimeoutException, TimeoutError) as exc:
        raise AppError(504, "model_list_timeout", "获取超时，请重试或直接输入模型 ID。") from exc
    except (httpx.RequestError, ValueError, UnicodeError) as exc:
        raise AppError(
            502, "model_list_invalid", "无法读取模型列表，请检查服务地址或直接输入模型 ID。"
        ) from exc
