from __future__ import annotations

from typing import Any, cast

import pytest
from pydantic import BaseModel

from app.core.config import Settings
from app.evaluation.workflow import WorkflowState, build_workflow
from app.providers.base import ProviderFailure, ProviderResult, SchemaT
from app.providers.fake import FakeProvider
from app.schemas import EvidenceReference, JobAnalysisOutput

pytestmark = pytest.mark.anyio

JD = "岗位：后端工程师\n岗位职责：负责 API 开发\n任职要求：熟悉 Python 和 Docker"
PROFILE = {"skills": [{"name": "Python", "status": "possessed"}]}


class EvidenceRepairProvider:
    name = "synthetic-repair"
    model = "synthetic-repair-v0.1"

    def __init__(self, invalid_analysis_responses: int) -> None:
        self.delegate = FakeProvider()
        self.invalid_analysis_responses = invalid_analysis_responses
        self.analysis_calls = 0
        self.payloads: list[dict[str, Any]] = []
        self.system_prompts: list[str] = []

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
        self.payloads.append(payload)
        self.system_prompts.append(system_prompt)
        result = await self.delegate.generate(
            schema=schema,
            system_prompt=system_prompt,
            payload=payload,
            remaining_input_tokens=remaining_input_tokens,
            remaining_output_tokens=remaining_output_tokens,
            remaining_requests=remaining_requests,
        )
        value: BaseModel = result.value
        if schema is JobAnalysisOutput:
            self.analysis_calls += 1
            if self.analysis_calls <= self.invalid_analysis_responses:
                analysis = cast(JobAnalysisOutput, result.value).model_copy(deep=True)
                analysis.evidence_items[0].jd_evidence = EvidenceReference(
                    source_type="jd",
                    source_path="required_skills",
                    quote="无法定位的合成引用",
                )
                value = analysis
        return ProviderResult(value=cast(SchemaT, value), usage=result.usage)


def state(corrections: list[dict[str, Any]] | None = None) -> WorkflowState:
    return cast(
        WorkflowState,
        {
            "jd_text": JD,
            "profile": PROFILE,
            "corrections": corrections or [],
        },
    )


async def test_evidence_validation_feedback_repairs_output() -> None:
    provider = EvidenceRepairProvider(invalid_analysis_responses=1)
    graph = build_workflow(provider, Settings(), None)

    output = await graph.ainvoke(state())

    assert provider.analysis_calls == 2
    assert "evidence_validation_feedback" in provider.payloads[1]
    assert output["provider_requests"] == 3
    assert output["provider_requests"] <= Settings().llm_max_provider_requests


async def test_analysis_prompt_exposes_semantics_not_represented_by_json_schema() -> None:
    provider = EvidenceRepairProvider(invalid_analysis_responses=0)
    graph = build_workflow(provider, Settings(), None)

    await graph.ainvoke(state())

    analysis_prompt = provider.system_prompts[0]
    assert "status=extracted" in analysis_prompt
    assert "status=unknown" in analysis_prompt
    assert "profile_evidence 必须为 null" in analysis_prompt
    assert "不能推断为 missing" in analysis_prompt


async def test_evidence_repair_exhaustion_fails_after_bounded_attempts() -> None:
    provider = EvidenceRepairProvider(invalid_analysis_responses=10)
    graph = build_workflow(provider, Settings(), None)

    with pytest.raises(ProviderFailure) as captured:
        await graph.ainvoke(state())

    assert captured.value.code == "evidence_validation_failed"
    assert captured.value.usage.requests == 3
    assert provider.analysis_calls == 3


async def test_evidence_repair_never_exceeds_total_request_budget() -> None:
    provider = EvidenceRepairProvider(invalid_analysis_responses=10)
    settings = Settings(llm_max_provider_requests=2)
    graph = build_workflow(provider, settings, None)

    with pytest.raises(ProviderFailure) as captured:
        await graph.ainvoke(state())

    assert captured.value.code == "evidence_validation_failed"
    assert captured.value.usage.requests == 2
    assert provider.analysis_calls == 2


async def test_correction_is_applied_after_provider_output() -> None:
    provider = EvidenceRepairProvider(invalid_analysis_responses=0)
    graph = build_workflow(provider, Settings(), None)
    corrections = [
        {
            "target_path": "parsed_job.title",
            "original_value": "后端工程师",
            "corrected_value": "后端平台工程师",
            "source_type": "correction",
        }
    ]

    output = await graph.ainvoke(state(corrections))

    title = output["analysis"]["parsed_job"]["title"]
    assert title["value"] == "后端平台工程师"
    assert title["evidence"][0]["source_type"] == "correction"
