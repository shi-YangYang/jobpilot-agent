from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest
from pydantic import BaseModel

from app.providers.base import ProviderFailure
from app.providers.openai_compatible import OpenAICompatibleProvider

pytestmark = pytest.mark.anyio


class DemoOutput(BaseModel):
    value: str


class FakeResponse:
    def __init__(
        self,
        status_code: int,
        data: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        self.status_code = status_code
        self._data = data or {}
        self.headers = headers or {}

    def json(self) -> dict[str, Any]:
        return self._data


class FakeClient:
    outcomes: list[FakeResponse | Exception] = []
    requests: list[dict[str, Any]] = []
    calls = 0

    def __init__(self, *, timeout: float) -> None:
        self.timeout = timeout

    async def __aenter__(self) -> FakeClient:
        return self

    async def __aexit__(self, *args: object) -> None:
        del args

    async def post(self, *args: object, **kwargs: object) -> FakeResponse:
        del args
        type(self).calls += 1
        type(self).requests.append(kwargs)
        outcome = type(self).outcomes.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


def success(value: str = "ok") -> FakeResponse:
    return FakeResponse(
        200,
        {
            "choices": [{"message": {"content": f'{{"value":"{value}"}}'}}],
            "usage": {"prompt_tokens": 12, "completion_tokens": 4},
        },
        {"x-request-id": "synthetic-request"},
    )


@pytest.fixture
async def provider(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[OpenAICompatibleProvider]:
    async def no_sleep(delay: float) -> None:
        del delay

    FakeClient.outcomes = []
    FakeClient.requests = []
    FakeClient.calls = 0
    monkeypatch.setattr("app.providers.openai_compatible.httpx.AsyncClient", FakeClient)
    monkeypatch.setattr("app.providers.openai_compatible.asyncio.sleep", no_sleep)
    yield OpenAICompatibleProvider(
        base_url="https://provider.invalid",
        model="synthetic-model",
        api_key="synthetic-key",
        timeout=1,
    )


async def generate(provider: OpenAICompatibleProvider) -> DemoOutput:
    result = await provider.generate(
        schema=DemoOutput,
        system_prompt="synthetic",
        payload={"input": "synthetic"},
        remaining_input_tokens=1_000,
        remaining_output_tokens=100,
        remaining_requests=9,
    )
    return result.value


async def test_retries_timeout_429_and_5xx_within_budget(
    provider: OpenAICompatibleProvider,
) -> None:
    FakeClient.outcomes = [
        httpx.ReadTimeout("synthetic timeout"),
        FakeResponse(429, headers={"retry-after": "0"}),
        success(),
    ]

    assert (await generate(provider)).value == "ok"
    assert FakeClient.calls == 3


async def test_native_structured_output_sends_the_actual_schema(
    provider: OpenAICompatibleProvider,
) -> None:
    FakeClient.outcomes = [success()]

    assert (await generate(provider)).value == "ok"

    body = FakeClient.requests[0]["json"]
    assert body["thinking"] == {"type": "disabled"}
    assert body["response_format"]["type"] == "json_schema"
    assert body["response_format"]["json_schema"]["schema"]["required"] == ["value"]
    assert '"value"' in body["messages"][0]["content"]


@pytest.mark.parametrize("rejection_status", [400, 422])
async def test_falls_back_across_common_openai_compatible_structured_output_modes(
    provider: OpenAICompatibleProvider,
    rejection_status: int,
) -> None:
    FakeClient.outcomes = [
        FakeResponse(rejection_status),
        FakeResponse(rejection_status),
        FakeResponse(rejection_status),
        FakeResponse(rejection_status),
        success(),
    ]

    assert (await generate(provider)).value == "ok"

    bodies = [request["json"] for request in FakeClient.requests]
    assert bodies[0]["response_format"]["type"] == "json_schema"
    assert bodies[1]["response_format"]["type"] == "json_schema"
    assert bodies[2]["response_format"] == {"type": "json_object"}
    assert bodies[3]["response_format"] == {"type": "json_object"}
    assert "response_format" not in bodies[4]
    assert "thinking" in bodies[0]
    assert "thinking" not in bodies[1]
    assert '"value"' in bodies[4]["messages"][0]["content"]
    assert FakeClient.calls == 5


async def test_remembers_the_first_supported_capability_pair(
    provider: OpenAICompatibleProvider,
) -> None:
    FakeClient.outcomes = [FakeResponse(400), success("first"), success("second")]

    assert (await generate(provider)).value == "first"
    assert (await generate(provider)).value == "second"

    bodies = [request["json"] for request in FakeClient.requests]
    assert bodies[0]["response_format"]["type"] == "json_schema"
    assert bodies[1]["response_format"]["type"] == "json_schema"
    assert bodies[2]["response_format"]["type"] == "json_schema"
    assert bodies[0]["thinking"] == {"type": "disabled"}
    assert "thinking" not in bodies[1]
    assert "thinking" not in bodies[2]
    assert FakeClient.calls == 3


async def test_prompt_fallback_accepts_a_fenced_json_value(
    provider: OpenAICompatibleProvider,
) -> None:
    fenced = FakeResponse(
        200,
        {"choices": [{"message": {"content": '```json\n{"value":"ok"}\n```'}}]},
    )
    FakeClient.outcomes = [
        FakeResponse(400),
        FakeResponse(400),
        FakeResponse(400),
        FakeResponse(400),
        fenced,
    ]

    assert (await generate(provider)).value == "ok"


async def test_empty_final_content_reports_only_safe_response_metadata(
    provider: OpenAICompatibleProvider,
) -> None:
    empty = FakeResponse(
        200,
        {
            "choices": [
                {
                    "message": {"content": "", "reasoning_content": "synthetic reasoning"},
                    "finish_reason": "length",
                }
            ]
        },
    )
    FakeClient.outcomes = [empty, empty, empty]

    with pytest.raises(ProviderFailure) as captured:
        await generate(provider)

    assert captured.value.code == "schema_validation_failed"
    assert "finish_reason='length'" in captured.value.summary
    assert "reasoning_content_chars=19" in captured.value.summary
    assert "synthetic reasoning" not in captured.value.summary


async def test_truncated_json_reports_finish_reason_without_raw_content(
    provider: OpenAICompatibleProvider,
) -> None:
    truncated = FakeResponse(
        200,
        {
            "choices": [
                {
                    "message": {"content": '{"value":"private', "reasoning_content": ""},
                    "finish_reason": "length",
                }
            ]
        },
    )
    FakeClient.outcomes = [truncated, truncated, truncated]

    with pytest.raises(ProviderFailure) as captured:
        await generate(provider)

    assert captured.value.code == "schema_validation_failed"
    assert "finish_reason='length'" in captured.value.summary
    assert "content_chars=17" in captured.value.summary
    assert "private" not in captured.value.summary


async def test_schema_repair_includes_sanitized_validation_feedback(
    provider: OpenAICompatibleProvider,
) -> None:
    invalid = FakeResponse(200, {"choices": [{"message": {"content": "{}"}}]})
    FakeClient.outcomes = [invalid, success("repaired")]

    assert (await generate(provider)).value == "repaired"

    repair_prompt = FakeClient.requests[1]["json"]["messages"][0]["content"]
    repair_messages = FakeClient.requests[1]["json"]["messages"]
    assert FakeClient.requests[0]["json"]["response_format"]["type"] == "json_schema"
    assert FakeClient.requests[1]["json"]["response_format"] == {"type": "json_object"}
    assert "value" in repair_prompt
    assert "missing" in repair_prompt
    assert '"value"' in repair_prompt
    assert repair_messages[2] == {"role": "assistant", "content": "{}"}
    assert "修复上一条 assistant 输出" in repair_messages[3]["content"]
    assert FakeClient.calls == 2


@pytest.mark.parametrize(
    ("outcomes", "expected_code"),
    [
        (
            [
                httpx.ReadTimeout("synthetic timeout"),
                httpx.ReadTimeout("synthetic timeout"),
                httpx.ReadTimeout("synthetic timeout"),
            ],
            "provider_network_error",
        ),
        ([FakeResponse(429), FakeResponse(429), FakeResponse(429)], "provider_unavailable"),
        ([FakeResponse(503), FakeResponse(503), FakeResponse(503)], "provider_unavailable"),
    ],
    ids=["network", "rate-limit", "server-error"],
)
async def test_retry_exhaustion_preserves_usage(
    provider: OpenAICompatibleProvider,
    outcomes: list[FakeResponse | Exception],
    expected_code: str,
) -> None:
    FakeClient.outcomes = outcomes

    with pytest.raises(ProviderFailure) as captured:
        await generate(provider)

    assert captured.value.code == expected_code
    assert captured.value.retryable is True
    assert captured.value.usage.requests == 3
    assert captured.value.usage.retry_ms > 0
    assert FakeClient.calls == 3


async def test_schema_repair_is_bounded(provider: OpenAICompatibleProvider) -> None:
    invalid = FakeResponse(200, {"choices": [{"message": {"content": "{}"}}]})
    FakeClient.outcomes = [invalid, invalid, invalid]

    with pytest.raises(ProviderFailure, match="有限修复") as captured:
        await generate(provider)

    assert captured.value.code == "schema_validation_failed"
    assert "value" in captured.value.summary
    assert "missing" in captured.value.summary
    assert captured.value.usage.requests == 3
    assert captured.value.usage.input_tokens > 0
    assert FakeClient.requests[0]["json"]["response_format"]["type"] == "json_schema"
    assert FakeClient.requests[1]["json"]["response_format"] == {"type": "json_object"}
    assert "response_format" not in FakeClient.requests[2]["json"]
    assert FakeClient.calls == 3


async def test_authentication_failure_is_not_retried(provider: OpenAICompatibleProvider) -> None:
    FakeClient.outcomes = [FakeResponse(401)]

    with pytest.raises(ProviderFailure, match="鉴权失败") as captured:
        await generate(provider)

    assert captured.value.code == "provider_auth_error"
    assert captured.value.retryable is False
    assert FakeClient.calls == 1
