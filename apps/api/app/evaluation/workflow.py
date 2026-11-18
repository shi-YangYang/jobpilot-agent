from __future__ import annotations

# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false, reportUnknownVariableType=false
import json
import re
from collections.abc import Awaitable, Callable
from typing import Any, NotRequired, TypedDict

from langgraph.graph import END, START, StateGraph

from app.core.config import Settings
from app.evaluation.scoring import EvidenceValidationError, calculate_scores, validate_evidence
from app.providers.base import LLMProvider, ProviderFailure, Usage
from app.schemas import (
    EvidenceReference,
    InterviewPreparationOutput,
    JobAnalysisOutput,
    ParsedJob,
)

MAX_EVIDENCE_REPAIRS = 2
_EVIDENCE_STATUS_TARGET = re.compile(r"^evidence_items\.(\d+)\.status$")
_PARSED_JOB_FIELDS = frozenset(ParsedJob.model_fields)
ANALYSIS_SYSTEM_PROMPT = (
    "你是岗位信息与证据分类器。严格区分 matched、missing、conflict、unknown；"
    "用户画像未提及的能力必须为 unknown，不能推断为 missing。"
    "parsed_job 的每个字段都必须包含 value、status、evidence：status=extracted 时"
    "evidence 必须至少包含一条 source_type=jd 且 quote 可在 JD 原文逐字定位的短引用；"
    "status=unknown 时 value 必须为 null 且 evidence 必须为空数组。"
    "每个 evidence_items 项都必须包含 jd_evidence 和 profile_evidence。matched、missing、"
    "conflict 的 profile_evidence 必须是可在用户画像或人工修正中逐字定位的明确证据；"
    "unknown 的 profile_evidence 必须为 null，hard_preference 必须为 false。"
    "收到证据校验反馈时必须逐项修复对应引用。只输出符合 JSON Schema 的 JSON。"
)


class WorkflowState(TypedDict):
    evaluation_job_id: NotRequired[str]
    jd_text: str
    profile: dict[str, Any]
    corrections: list[dict[str, Any]]
    analysis: dict[str, Any]
    scoring: dict[str, Any]
    interview: list[dict[str, Any]]
    input_tokens: int
    output_tokens: int
    provider_requests: int
    retry_ms: int
    max_input_tokens: int
    max_output_tokens: int
    max_provider_requests: int


def _correction_quote(value: Any) -> str:
    if isinstance(value, str):
        return value
    return json.dumps(value, ensure_ascii=False, sort_keys=True, default=str)


def apply_corrections(
    analysis: JobAnalysisOutput, corrections: list[dict[str, Any]]
) -> JobAnalysisOutput:
    """Apply only the two correction shapes exposed by the product API."""
    data = analysis.model_dump(mode="json")
    for correction in corrections:
        target = str(correction.get("target_path", ""))
        value = correction.get("corrected_value")
        if target.startswith("parsed_job."):
            field = target.removeprefix("parsed_job.")
            if field not in _PARSED_JOB_FIELDS:
                raise ValueError("人工修正目标不在允许的岗位字段中")
            if value is None:
                data["parsed_job"][field] = {
                    "value": None,
                    "status": "unknown",
                    "evidence": [],
                }
                continue
            quote = _correction_quote(value)
            if not quote or len(quote) > 500:
                raise ValueError("人工修正值无法作为可追溯证据")
            data["parsed_job"][field] = {
                "value": value,
                "status": "extracted",
                "evidence": [
                    EvidenceReference(
                        source_type="correction", source_path=target, quote=quote
                    ).model_dump(mode="json")
                ],
            }
            continue
        match = _EVIDENCE_STATUS_TARGET.fullmatch(target)
        if match is None:
            raise ValueError("人工修正目标不在允许的岗位字段或匹配状态中")
        item_index = int(match.group(1))
        if item_index >= len(data["evidence_items"]):
            raise ValueError("人工修正引用的匹配项在新结果中不存在")
        if value not in {"matched", "missing", "conflict", "unknown"}:
            raise ValueError("匹配状态修正值无效")
        item = data["evidence_items"][item_index]
        item["status"] = value
        if value == "unknown":
            item["profile_evidence"] = None
            item["hard_preference"] = False
        else:
            item["profile_evidence"] = EvidenceReference(
                source_type="correction", source_path=target, quote=str(value)
            ).model_dump(mode="json")
    return JobAnalysisOutput.model_validate(data)


def _failure_with_prior_usage(error: ProviderFailure, prior_usage: Usage) -> ProviderFailure:
    return ProviderFailure(
        error.code,
        error.summary,
        retryable=error.retryable,
        usage=prior_usage + error.usage,
    )


def build_workflow(
    provider: LLMProvider,
    settings: Settings,
    checkpointer: Any,
    before_model: Callable[[WorkflowState], Awaitable[None]] | None = None,
) -> Any:
    async def analyze(state: WorkflowState) -> dict[str, Any]:
        usage = Usage()
        max_input_tokens = state.get("max_input_tokens", settings.llm_max_input_tokens)
        max_output_tokens = state.get("max_output_tokens", settings.llm_max_output_tokens)
        max_provider_requests = state.get(
            "max_provider_requests", settings.llm_max_provider_requests
        )
        validation_feedback: str | None = None
        for evidence_attempt in range(MAX_EVIDENCE_REPAIRS + 1):
            remaining_requests = max_provider_requests - usage.requests
            if remaining_requests <= 0:
                raise ProviderFailure(
                    "request_budget_exceeded",
                    "模型请求次数超过预算",
                    usage=usage,
                )
            payload = {
                "jd_text": state["jd_text"],
                "profile": state["profile"],
                "corrections": state["corrections"],
            }
            if validation_feedback is not None:
                payload["evidence_validation_feedback"] = validation_feedback
            try:
                if before_model is not None:
                    await before_model(state)
                result = await provider.generate(
                    schema=JobAnalysisOutput,
                    system_prompt=ANALYSIS_SYSTEM_PROMPT,
                    payload=payload,
                    remaining_input_tokens=max(0, max_input_tokens - usage.input_tokens),
                    remaining_output_tokens=max(0, max_output_tokens - usage.output_tokens),
                    remaining_requests=remaining_requests,
                )
            except ProviderFailure as error:
                raise _failure_with_prior_usage(error, usage) from error
            usage += result.usage
            try:
                corrected_analysis = apply_corrections(result.value, state["corrections"])
                validate_evidence(
                    corrected_analysis.evidence_items,
                    state["jd_text"],
                    state["profile"],
                    state["corrections"],
                )
            except EvidenceValidationError as error:
                if (
                    evidence_attempt >= MAX_EVIDENCE_REPAIRS
                    or usage.requests >= max_provider_requests
                ):
                    raise ProviderFailure(
                        "evidence_validation_failed",
                        "模型证据在有限修复后仍无法验证，评估未保存。",
                        usage=usage,
                    ) from error
                validation_feedback = error.feedback
                continue
            except ValueError as error:
                raise ProviderFailure(
                    "correction_application_failed",
                    "人工修正无法安全应用到新结果，请检查修正后重试。",
                    usage=usage,
                ) from error
            return {
                "analysis": corrected_analysis.model_dump(mode="json"),
                "input_tokens": usage.input_tokens,
                "output_tokens": usage.output_tokens,
                "provider_requests": usage.requests,
                "retry_ms": usage.retry_ms,
            }
        raise AssertionError("证据修复循环必须返回或抛出异常")

    async def score(state: WorkflowState) -> dict[str, Any]:
        analysis = JobAnalysisOutput.model_validate(state["analysis"])
        scoring = calculate_scores(analysis.evidence_items)
        return {
            "scoring": {
                **scoring,
                "dimension_scores": [
                    row.model_dump(mode="json") for row in scoring["dimension_scores"]
                ],
            }
        }

    async def interview(state: WorkflowState) -> dict[str, Any]:
        max_input_tokens = state.get("max_input_tokens", settings.llm_max_input_tokens)
        max_output_tokens = state.get("max_output_tokens", settings.llm_max_output_tokens)
        max_provider_requests = state.get(
            "max_provider_requests", settings.llm_max_provider_requests
        )
        remaining_input = max_input_tokens - state.get("input_tokens", 0)
        remaining_output = max_output_tokens - state.get("output_tokens", 0)
        remaining_requests = max_provider_requests - state.get("provider_requests", 0)
        if remaining_requests <= 0:
            raise ProviderFailure(
                "request_budget_exceeded",
                "模型请求次数超过预算",
                usage=Usage(
                    input_tokens=state.get("input_tokens", 0),
                    output_tokens=state.get("output_tokens", 0),
                    requests=state.get("provider_requests", 0),
                    retry_ms=state.get("retry_ms", 0),
                ),
            )
        try:
            if before_model is not None:
                await before_model(state)
            result = await provider.generate(
                schema=InterviewPreparationOutput,
                system_prompt=(
                    "基于岗位要求与用户已有证据生成中文面试准备题。没有用户证据时必须要求补充或"
                    "给出学习准备方向，禁止虚构用户经历。只输出符合 JSON Schema 的 JSON。"
                ),
                payload={
                    "evidence_items": state["analysis"]["evidence_items"],
                    "profile": state["profile"],
                },
                remaining_input_tokens=max(0, remaining_input),
                remaining_output_tokens=max(0, remaining_output),
                remaining_requests=max(0, remaining_requests),
            )
        except ProviderFailure as error:
            raise _failure_with_prior_usage(
                error,
                Usage(
                    input_tokens=state.get("input_tokens", 0),
                    output_tokens=state.get("output_tokens", 0),
                    requests=state.get("provider_requests", 0),
                    retry_ms=state.get("retry_ms", 0),
                ),
            ) from error
        return {
            "interview": [row.model_dump(mode="json") for row in result.value.questions],
            "input_tokens": state.get("input_tokens", 0) + result.usage.input_tokens,
            "output_tokens": state.get("output_tokens", 0) + result.usage.output_tokens,
            "provider_requests": state.get("provider_requests", 0) + result.usage.requests,
            "retry_ms": state.get("retry_ms", 0) + result.usage.retry_ms,
        }

    graph = StateGraph(WorkflowState)
    graph.add_node("analyze", analyze)
    graph.add_node("score", score)
    graph.add_node("interview", interview)
    graph.add_edge(START, "analyze")
    graph.add_edge("analyze", "score")
    graph.add_edge("score", "interview")
    graph.add_edge("interview", END)
    return graph.compile(checkpointer=checkpointer)
