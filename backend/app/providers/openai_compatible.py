from __future__ import annotations

import asyncio
import json
import random
import re
from typing import Any, Literal, cast

import httpx
from pydantic import ValidationError

from app.providers.base import ProviderFailure, ProviderResult, SchemaT, Usage

StructuredOutputMode = Literal["json_schema", "json_object", "prompt"]
STRUCTURED_OUTPUT_MODES: tuple[StructuredOutputMode, ...] = (
    "json_schema",
    "json_object",
    "prompt",
)
COMPATIBILITY_REJECTION_STATUSES = {400, 422}


def _schema_name(schema: type[SchemaT]) -> str:
    normalized = re.sub(r"[^a-zA-Z0-9_-]", "_", schema.__name__)
    return normalized[:64] or "structured_output"


def _structured_prompt(
    system_prompt: str,
    schema_json: str,
    validation_feedback: str | None,
) -> str:
    prompt = (
        f"{system_prompt}\n\n"
        "输出必须是一个 JSON 值，不得包含 Markdown 代码块或 JSON 之外的说明。"
        "尽量使用不缩进、不换行的紧凑 JSON。必须严格满足以下完整 JSON Schema：\n"
        f"{schema_json}"
    )
    if validation_feedback is not None:
        prompt += (
            "\n\n上一次输出未通过结构校验。请修复下列问题，并重新返回完整 JSON：\n"
            f"{validation_feedback}"
        )
    return prompt


def _validation_feedback(error: Exception) -> str:
    if not isinstance(error, ValidationError):
        return f"- $: response_shape_error ({type(error).__name__}: {str(error)[:160]})"
    details: list[str] = []
    for item in error.errors(include_url=False, include_context=False, include_input=False)[:8]:
        location = ".".join(str(part) for part in item["loc"]) or "$"
        details.append(f"- {location}: {item['type']} ({item['msg']})")
    return "\n".join(details) or "- $: validation_error"


def _json_text(content: Any) -> str:
    if isinstance(content, str):
        text = content.strip()
        if text.startswith("```") and text.endswith("```"):
            lines = text.splitlines()
            if len(lines) >= 3:
                text = "\n".join(lines[1:-1]).strip()
        return text
    if isinstance(content, (dict, list)):
        return json.dumps(content, ensure_ascii=False)
    raise TypeError("message.content 必须是字符串或 JSON 值")


def _usage_integer(value: Any, fallback: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return fallback


class OpenAICompatibleProvider:
    name = "openai-compatible"

    def __init__(self, *, base_url: str, model: str, api_key: str, timeout: float) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.api_key = api_key
        self.timeout = timeout
        self._structured_output_mode: StructuredOutputMode | None = None
        self._disable_thinking: bool | None = None

    def _candidate_thinking_options(self) -> tuple[bool, ...]:
        if self._disable_thinking is None:
            return (True, False)
        return (self._disable_thinking,)

    async def generate(
        self,
        *,
        schema: type[SchemaT],
        system_prompt: str,
        payload: dict[str, Any],
        remaining_input_tokens: int,
        remaining_output_tokens: int,
        remaining_requests: int,
    ) -> ProviderResult[SchemaT]:
        if not self.api_key:
            raise ProviderFailure("provider_not_configured", "真实模型尚未配置 API Key")

        schema_value = schema.model_json_schema(mode="validation")
        schema_json = json.dumps(schema_value, ensure_ascii=False, separators=(",", ":"))
        total_requests = 0
        retry_ms = 0
        input_tokens = 0
        output_tokens = 0
        request_id: str | None = None
        last_validation: str | None = None
        validation_feedback: str | None = None
        previous_invalid_output: str | None = None

        def usage() -> Usage:
            return Usage(
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                requests=total_requests,
                retry_ms=retry_ms,
                request_id=request_id,
            )

        def failure(code: str, summary: str, *, retryable: bool = False) -> ProviderFailure:
            return ProviderFailure(code, summary, retryable=retryable, usage=usage())

        async def post(body: dict[str, Any]) -> httpx.Response:
            nonlocal request_id, retry_ms, total_requests
            for network_attempt in range(3):
                if total_requests >= remaining_requests:
                    raise failure("request_budget_exceeded", "模型请求次数超过预算")
                total_requests += 1
                try:
                    async with httpx.AsyncClient(timeout=self.timeout) as client:
                        response = await client.post(
                            f"{self.base_url}/chat/completions",
                            headers={"Authorization": f"Bearer {self.api_key}"},
                            json=body,
                        )
                except (httpx.TimeoutException, httpx.NetworkError) as exc:
                    if network_attempt == 2:
                        raise failure(
                            "provider_network_error",
                            "模型服务暂时不可用，请稍后重试",
                            retryable=True,
                        ) from exc
                    delay = min(4.0, (2**network_attempt) + random.random())
                    retry_ms += int(delay * 1000)
                    await asyncio.sleep(delay)
                    continue

                request_id = response.headers.get("x-request-id") or request_id
                if response.status_code in {401, 403}:
                    raise failure("provider_auth_error", "模型服务鉴权失败，请检查配置")
                if response.status_code == 429 or 500 <= response.status_code < 600:
                    if network_attempt == 2:
                        raise failure(
                            "provider_unavailable",
                            "模型服务限流或暂时异常，请稍后重试",
                            retryable=True,
                        )
                    retry_after = response.headers.get("retry-after")
                    try:
                        delay = (
                            float(retry_after)
                            if retry_after
                            else 2**network_attempt + random.random()
                        )
                    except ValueError:
                        delay = 2**network_attempt + random.random()
                    delay = min(10.0, delay)
                    retry_ms += int(delay * 1000)
                    await asyncio.sleep(delay)
                    continue
                if (
                    response.status_code >= 400
                    and response.status_code not in COMPATIBILITY_REJECTION_STATUSES
                ):
                    raise failure("provider_rejected", "模型服务未能处理此次内容")
                return response
            raise AssertionError("网络重试循环必须返回或抛出异常")

        mode_floor = (
            STRUCTURED_OUTPUT_MODES.index(self._structured_output_mode)
            if self._structured_output_mode is not None
            else 0
        )
        for _schema_attempt in range(3):
            prompt = _structured_prompt(system_prompt, schema_json, validation_feedback)
            messages: list[dict[str, str]] = [
                {"role": "system", "content": prompt},
                {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
            ]
            if previous_invalid_output is not None:
                messages.extend(
                    [
                        {"role": "assistant", "content": previous_invalid_output},
                        {
                            "role": "user",
                            "content": (
                                "修复上一条 assistant 输出。保留可验证的信息，修正截断、"
                                "字段缺失和类型错误，然后只返回完整 JSON。"
                            ),
                        },
                    ]
                )
            estimated_input = (
                len(json.dumps(messages, ensure_ascii=False, default=str, separators=(",", ":")))
                // 3
            )
            if input_tokens + estimated_input > remaining_input_tokens:
                raise failure("input_budget_exceeded", "本次分析超过输入 Token 预算")

            response: httpx.Response | None = None
            response_mode: StructuredOutputMode | None = None
            for mode in STRUCTURED_OUTPUT_MODES[mode_floor:]:
                for disable_thinking in self._candidate_thinking_options():
                    body: dict[str, Any] = {
                        "model": self.model,
                        "messages": messages,
                        "max_tokens": remaining_output_tokens,
                        "stream": False,
                    }
                    if disable_thinking:
                        body["thinking"] = {"type": "disabled"}
                    if mode == "json_schema":
                        body["response_format"] = {
                            "type": "json_schema",
                            "json_schema": {
                                "name": _schema_name(schema),
                                "strict": True,
                                "schema": schema_value,
                            },
                        }
                    elif mode == "json_object":
                        body["response_format"] = {"type": "json_object"}

                    candidate = await post(body)
                    if candidate.status_code in COMPATIBILITY_REJECTION_STATUSES:
                        continue
                    response = candidate
                    self._disable_thinking = disable_thinking
                    response_mode = mode
                    break
                if response is not None:
                    break

            if response is None:
                raise failure("provider_request_error", "模型服务拒绝了结构化输出参数")
            assert response_mode is not None

            finish_reason: Any = None
            content_chars = 0
            reasoning_chars = 0
            candidate_text: str | None = None
            try:
                raw_data: Any = response.json()
                if not isinstance(raw_data, dict):
                    raise TypeError("响应正文必须是 JSON 对象")
                data = cast(dict[str, Any], raw_data)
                raw_usage: Any = data.get("usage")
                usage_data = cast(dict[str, Any], raw_usage) if isinstance(raw_usage, dict) else {}
                input_tokens += _usage_integer(
                    usage_data.get("prompt_tokens", usage_data.get("input_tokens")),
                    estimated_input,
                )
                output_tokens += _usage_integer(
                    usage_data.get("completion_tokens", usage_data.get("output_tokens"))
                )
                request_id = (
                    response.headers.get("x-request-id")
                    or (str(data["id"]) if data.get("id") else None)
                    or request_id
                )
                if input_tokens > remaining_input_tokens:
                    raise failure("input_budget_exceeded", "本次分析超过输入 Token 预算")
                if output_tokens > remaining_output_tokens:
                    raise failure("output_budget_exceeded", "模型输出超过 Token 预算")
                choice = data["choices"][0]
                message = choice["message"]
                finish_reason = choice.get("finish_reason")
                raw = message["content"]
                content_chars = len(raw) if isinstance(raw, str) else 0
                reasoning = message.get("reasoning_content")
                reasoning_chars = len(reasoning) if isinstance(reasoning, str) else 0
                if raw is None or (isinstance(raw, str) and not raw.strip()):
                    raise TypeError(
                        "message.content 为空；"
                        f"finish_reason={finish_reason!r}；"
                        f"reasoning_content_chars={reasoning_chars}"
                    )
                candidate_text = _json_text(raw)
                value = schema.model_validate_json(candidate_text)
                self._structured_output_mode = response_mode
                return ProviderResult(value=value, usage=usage())
            except ProviderFailure:
                raise
            except (KeyError, IndexError, TypeError, ValidationError, ValueError) as exc:
                last_validation = type(exc).__name__
                validation_feedback = (
                    f"{_validation_feedback(exc)}\n"
                    f"- $response: finish_reason={finish_reason!r}; "
                    f"content_chars={content_chars}; reasoning_content_chars={reasoning_chars}"
                )
                if candidate_text:
                    previous_invalid_output = candidate_text
                mode_floor = min(
                    STRUCTURED_OUTPUT_MODES.index(response_mode) + 1,
                    len(STRUCTURED_OUTPUT_MODES) - 1,
                )

        raise failure(
            "schema_validation_failed",
            "模型输出在有限修复后仍不符合结构要求"
            f"（{last_validation or 'unknown'}；"
            f"{(validation_feedback or '- $: validation_error').replace(chr(10), '; ')[:300]}）",
        )
