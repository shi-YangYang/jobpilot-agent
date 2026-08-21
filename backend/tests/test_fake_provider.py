from __future__ import annotations

import pytest

from app.providers.fake import FakeProvider
from app.schemas import JobAnalysisOutput

pytestmark = pytest.mark.anyio


async def test_unmentioned_skill_is_unknown() -> None:
    provider = FakeProvider()
    result = await provider.generate(
        schema=JobAnalysisOutput,
        system_prompt="synthetic",
        payload={
            "jd_text": "岗位：后端工程师\n岗位职责：负责 API 开发\n任职要求：熟悉 Python 和 Docker",
            "profile": {"skills": [{"name": "Python", "status": "possessed"}]},
            "corrections": [],
        },
        remaining_input_tokens=30_000,
        remaining_output_tokens=10_000,
        remaining_requests=9,
    )
    states = {row.requirement: row.status for row in result.value.evidence_items}
    assert states["Python"] == "matched"
    assert states["Docker"] == "unknown"
