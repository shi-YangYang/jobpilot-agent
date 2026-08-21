from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Generic, Protocol, TypeVar

from pydantic import BaseModel

SchemaT = TypeVar("SchemaT", bound=BaseModel)


@dataclass(frozen=True)
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    requests: int = 0
    retry_ms: int = 0
    request_id: str | None = None

    def __add__(self, other: Usage) -> Usage:
        return Usage(
            input_tokens=self.input_tokens + other.input_tokens,
            output_tokens=self.output_tokens + other.output_tokens,
            requests=self.requests + other.requests,
            retry_ms=self.retry_ms + other.retry_ms,
            request_id=other.request_id or self.request_id,
        )


@dataclass(frozen=True)
class ProviderResult(Generic[SchemaT]):
    value: SchemaT
    usage: Usage


class ProviderFailure(Exception):
    def __init__(
        self,
        code: str,
        summary: str,
        *,
        retryable: bool = False,
        usage: Usage | None = None,
    ) -> None:
        super().__init__(summary)
        self.code = code
        self.summary = summary
        self.retryable = retryable
        self.usage = usage or Usage()


class LLMProvider(Protocol):
    name: str
    model: str

    async def generate(
        self,
        *,
        schema: type[SchemaT],
        system_prompt: str,
        payload: dict[str, Any],
        remaining_input_tokens: int,
        remaining_output_tokens: int,
        remaining_requests: int,
    ) -> ProviderResult[SchemaT]: ...
