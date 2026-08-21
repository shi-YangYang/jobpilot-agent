from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select

from app.core.config import Settings
from app.core.database import SessionFactory
from app.evaluation.worker import EvaluationWorker, recover_interrupted_jobs
from app.evaluation.workflow import build_workflow
from app.models import EvaluationJob, Position, PositionCorrection
from app.providers.base import ProviderFailure, Usage

pytestmark = pytest.mark.anyio

PROFILE = {
    "target_roles": [{"name": "后端工程师", "source": "user"}],
    "skills": [{"name": "Python", "status": "possessed", "source": "user"}],
    "total_years": 3,
    "projects": [
        {
            "name": "合成订单系统",
            "description": "使用 Python 开发 API",
            "technologies": ["Python"],
            "source": "user",
        }
    ],
    "education": [],
    "preferences": {
        "locations": {"value": ["上海"], "strength": "hard", "source": "user"},
        "salary_min": None,
        "work_mode": None,
        "role_preferences": None,
    },
    "field_sources": {"skills": "user"},
}

JD = """岗位：高级后端工程师
公司：合成科技
地点：北京线下
岗位职责：负责平台 API 设计与开发
任职要求：5 年以上经验，熟悉 Python、Docker 和 PostgreSQL
加分项：熟悉 LangGraph
"""


async def wait_for_terminal(client: AsyncClient, job_id: str) -> dict[str, Any]:
    for _ in range(120):
        response = await client.get(f"/api/evaluations/{job_id}")
        assert response.status_code == 200
        body = response.json()
        if body["status"] in {"succeeded", "failed"}:
            return body
        await asyncio.sleep(0.05)
    raise AssertionError("评估任务未在测试时间内进入终态")


@pytest.mark.parametrize(
    ("jd_text", "expected_code"),
    [
        ("", "jd_too_short"),
        ("这不是岗位", "jd_too_short"),
        ("这是一段足够长的普通合成文本，没有任何业务含义。" * 4, "jd_invalid"),
        ("岗位职责和任职要求" + "合成内容" * 8_000, "jd_too_long"),
    ],
    ids=["blank", "too-short", "not-a-jd", "too-long"],
)
async def test_invalid_jd_does_not_create_job(
    client: AsyncClient, jd_text: str, expected_code: str
) -> None:
    await client.put("/api/profile", json=PROFILE)
    response = await client.post(
        "/api/evaluations",
        json={"jd_text": jd_text},
        headers={"Idempotency-Key": "invalid-001"},
    )
    assert response.status_code == 422
    assert response.json()["code"] == expected_code
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(EvaluationJob.id))) == 0


async def test_full_evaluation_tracking_correction_retry_and_delete(client: AsyncClient) -> None:
    profile_response = await client.put("/api/profile", json=PROFILE)
    assert profile_response.status_code == 200
    first_version = profile_response.json()["version"]

    created = await client.post(
        "/api/evaluations", json={"jd_text": JD}, headers={"Idempotency-Key": "synthetic-001"}
    )
    assert created.status_code == 202
    replay = await client.post(
        "/api/evaluations", json={"jd_text": JD}, headers={"Idempotency-Key": "synthetic-001"}
    )
    assert replay.json()["job_id"] == created.json()["job_id"]
    assert replay.json()["deduplicated"] is True

    job = await wait_for_terminal(client, created.json()["job_id"])
    assert job["status"] == "succeeded"
    assert job["result"]["scoring_version"] == "match-v0.1"
    states = {item["requirement"]: item["status"] for item in job["result"]["evidence_items"]}
    assert states["Python"] == "matched"
    assert states["Docker"] == "unknown"
    assert states["北京线下"] == "conflict"
    assert job["result"]["recommendation"] != "recommend"

    position_id = created.json()["position_id"]
    detail = await client.get(f"/api/positions/{position_id}")
    assert detail.status_code == 200
    assert detail.json()["application_status"] == "saved"

    patched = await client.patch(
        f"/api/positions/{position_id}/tracking", json={"next_action": "准备系统设计题"}
    )
    assert patched.status_code == 200
    assert patched.json()["application_status"] == "saved"
    assert patched.json()["next_action"] == "准备系统设计题"

    correction = await client.post(
        f"/api/positions/{position_id}/corrections",
        json={
            "source_job_id": created.json()["job_id"],
            "target_path": "parsed_job.title",
            "original_value": "高级后端工程师",
            "corrected_value": "后端平台工程师",
        },
    )
    assert correction.status_code == 201
    reevaluated = await client.post(f"/api/positions/{position_id}/evaluations")
    assert reevaluated.status_code == 202
    second = await wait_for_terminal(client, reevaluated.json()["job_id"])
    assert second["status"] == "succeeded"
    assert second["previous_job_id"] == created.json()["job_id"]
    assert second["result"]["parsed_job"]["title"]["value"] == "后端平台工程师"
    original_after_correction = await client.get(f"/api/evaluations/{created.json()['job_id']}")
    assert (
        original_after_correction.json()["result"]["parsed_job"]["title"]["value"]
        == "高级后端工程师"
    )

    unsafe_correction = await client.post(
        f"/api/positions/{position_id}/corrections",
        json={
            "source_job_id": second["id"],
            "target_path": "parsed_job.title.evidence",
            "original_value": None,
            "corrected_value": "越权修改",
        },
    )
    assert unsafe_correction.status_code == 422
    assert unsafe_correction.json()["code"] == "correction_path_invalid"

    updated_profile = {**PROFILE, "total_years": 4}
    update_response = await client.put("/api/profile", json=updated_profile)
    assert update_response.json()["version"] == first_version + 1
    historical = await client.get(f"/api/evaluations/{created.json()['job_id']}")
    assert historical.json()["result"]["scoring_version"] == "match-v0.1"

    deleted = await client.delete(f"/api/positions/{position_id}")
    assert deleted.status_code == 204
    assert (await client.get(f"/api/positions/{position_id}")).status_code == 404
    assert (await client.get("/api/profile")).status_code == 200


async def test_correction_rejects_evidence_index_missing_from_source_result(
    client: AsyncClient,
) -> None:
    await client.put("/api/profile", json=PROFILE)
    created = await client.post(
        "/api/evaluations",
        json={"jd_text": JD},
        headers={"Idempotency-Key": "correction-index-001"},
    )
    succeeded = await wait_for_terminal(client, created.json()["job_id"])
    assert succeeded["status"] == "succeeded"
    source_items = succeeded["result"]["evidence_items"]
    valid_index = len(source_items) - 1
    original_status = source_items[valid_index]["status"]
    corrected_status = "missing" if original_status == "unknown" else "unknown"
    missing_index = len(source_items)

    async def correction_count() -> int:
        async with SessionFactory() as session:
            count = await session.scalar(
                select(func.count(PositionCorrection.id)).where(
                    PositionCorrection.position_id == UUID(created.json()["position_id"])
                )
            )
        return int(count or 0)

    valid = await client.post(
        f"/api/positions/{created.json()['position_id']}/corrections",
        json={
            "source_job_id": succeeded["id"],
            "target_path": f"evidence_items.{valid_index}.status",
            "original_value": original_status,
            "corrected_value": corrected_status,
        },
    )
    assert valid.status_code == 201
    assert await correction_count() == 1

    for invalid_index in (missing_index, missing_index + 1):
        response = await client.post(
            f"/api/positions/{created.json()['position_id']}/corrections",
            json={
                "source_job_id": succeeded["id"],
                "target_path": f"evidence_items.{invalid_index}.status",
                "original_value": None,
                "corrected_value": "matched",
            },
        )
        assert response.status_code == 422
        assert response.json()["code"] == "correction_path_invalid"
        assert await correction_count() == 1

    other_created = await client.post(
        "/api/evaluations",
        json={"jd_text": JD},
        headers={"Idempotency-Key": "correction-index-other-position"},
    )
    other_succeeded = await wait_for_terminal(client, other_created.json()["job_id"])
    assert other_succeeded["status"] == "succeeded"
    other_source = await client.post(
        f"/api/positions/{created.json()['position_id']}/corrections",
        json={
            "source_job_id": other_succeeded["id"],
            "target_path": "evidence_items.0.status",
            "original_value": None,
            "corrected_value": "matched",
        },
    )
    assert other_source.status_code == 422
    assert other_source.json()["code"] == "correction_source_invalid"
    assert await correction_count() == 1

    async with SessionFactory() as session:
        failed_source = EvaluationJob(
            position_id=UUID(created.json()["position_id"]),
            idempotency_key="correction-index-failed-source",
            status="failed",
            profile_snapshot=PROFILE,
            input_corrections=[],
            workflow_thread_id="correction-index-failed-source",
            progress_stage="failed",
            prompt_version="job-analysis-v0.1",
            scoring_version="match-v0.1",
            provider="fake",
            model="jobpilot-fake-v0.1",
        )
        succeeded_without_result = EvaluationJob(
            position_id=UUID(created.json()["position_id"]),
            idempotency_key="correction-index-result-missing",
            status="succeeded",
            profile_snapshot=PROFILE,
            input_corrections=[],
            workflow_thread_id="correction-index-result-missing",
            progress_stage="completed",
            prompt_version="job-analysis-v0.1",
            scoring_version="match-v0.1",
            provider="fake",
            model="jobpilot-fake-v0.1",
        )
        session.add_all([failed_source, succeeded_without_result])
        await session.commit()
        failed_source_id = failed_source.id
        missing_result_source_id = succeeded_without_result.id

    invalid_sources = [
        (failed_source_id, "correction_source_invalid"),
        (missing_result_source_id, "correction_path_invalid"),
    ]
    for source_job_id, expected_code in invalid_sources:
        response = await client.post(
            f"/api/positions/{created.json()['position_id']}/corrections",
            json={
                "source_job_id": str(source_job_id),
                "target_path": "evidence_items.0.status",
                "original_value": None,
                "corrected_value": "matched",
            },
        )
        assert response.status_code == 422
        assert response.json()["code"] == expected_code
        assert await correction_count() == 1

    reevaluated = await client.post(f"/api/positions/{created.json()['position_id']}/evaluations")
    assert reevaluated.status_code == 202
    updated = await wait_for_terminal(client, reevaluated.json()["job_id"])
    assert updated["status"] == "succeeded"
    assert updated["previous_job_id"] == succeeded["id"]
    assert updated["result"]["evidence_items"][valid_index]["status"] == corrected_status
    original = await client.get(f"/api/evaluations/{succeeded['id']}")
    assert original.json()["result"]["evidence_items"][valid_index]["status"] == original_status
    assert await correction_count() == 1


async def test_tracking_patch_preserves_untouched_times_and_clears_each_independently(
    client: AsyncClient,
) -> None:
    await client.put("/api/profile", json=PROFILE)
    created = await client.post(
        "/api/evaluations",
        json={"jd_text": JD},
        headers={"Idempotency-Key": "tracking-times-001"},
    )
    succeeded = await wait_for_terminal(client, created.json()["job_id"])
    assert succeeded["status"] == "succeeded"
    position_id = created.json()["position_id"]
    stored_last_contact = datetime(2026, 8, 21, 2, 30, tzinfo=UTC)
    stored_follow_up = datetime(2026, 8, 21, 18, 30, tzinfo=UTC)

    seeded = await client.patch(
        f"/api/positions/{position_id}/tracking",
        json={
            "last_contact_at": stored_last_contact.isoformat(),
            "follow_up_at": stored_follow_up.isoformat(),
        },
    )
    assert seeded.status_code == 200

    updated_action = await client.patch(
        f"/api/positions/{position_id}/tracking",
        json={"next_action": "准备合成系统设计题"},
    )
    assert updated_action.status_code == 200
    async with SessionFactory() as session:
        position = await session.get(Position, UUID(position_id))
        assert position is not None
        assert position.last_contact_at == stored_last_contact
        assert position.follow_up_at == stored_follow_up

    cleared_last_contact = await client.patch(
        f"/api/positions/{position_id}/tracking",
        json={"last_contact_at": None},
    )
    assert cleared_last_contact.status_code == 200
    async with SessionFactory() as session:
        position = await session.get(Position, UUID(position_id))
        assert position is not None
        assert position.last_contact_at is None
        assert position.follow_up_at == stored_follow_up

    restored_last_contact = await client.patch(
        f"/api/positions/{position_id}/tracking",
        json={"last_contact_at": stored_last_contact.isoformat()},
    )
    assert restored_last_contact.status_code == 200
    cleared_follow_up = await client.patch(
        f"/api/positions/{position_id}/tracking",
        json={"follow_up_at": None},
    )
    assert cleared_follow_up.status_code == 200
    async with SessionFactory() as session:
        position = await session.get(Position, UUID(position_id))
        assert position is not None
        assert position.last_contact_at == stored_last_contact
        assert position.follow_up_at is None


async def test_failed_attempt_retries_as_new_linked_job(client: AsyncClient) -> None:
    await client.put("/api/profile", json=PROFILE)
    jd = JD + "\n[FAKE_FAIL_ONCE]"
    created = await client.post(
        "/api/evaluations", json={"jd_text": jd}, headers={"Idempotency-Key": "failure-001"}
    )
    failed = await wait_for_terminal(client, created.json()["job_id"])
    assert failed["status"] == "failed"
    assert failed["result"] is None
    assert "暂时不可用" in failed["error_summary"]
    assert failed["provider_requests"] == 1

    retried = await client.post(f"/api/evaluations/{failed['id']}/retry")
    assert retried.status_code == 202
    succeeded = await wait_for_terminal(client, retried.json()["job_id"])
    assert succeeded["status"] == "succeeded"
    assert succeeded["previous_job_id"] == failed["id"]
    original = await client.get(f"/api/evaluations/{failed['id']}")
    assert original.json()["status"] == "failed"


async def test_running_job_is_marked_interrupted_on_recovery(client: AsyncClient) -> None:
    del client
    async with SessionFactory() as session:
        position = Position(jd_text=JD, application_status="saved")
        session.add(position)
        await session.flush()
        job = EvaluationJob(
            position_id=position.id,
            idempotency_key="interrupted-001",
            status="running",
            profile_snapshot=PROFILE,
            input_corrections=[],
            workflow_thread_id="interrupted-001",
            progress_stage="analysis",
            prompt_version="job-analysis-v0.1",
            scoring_version="match-v0.1",
            provider="fake",
            model="jobpilot-fake-v0.1",
        )
        session.add(job)
        await session.commit()
        job_id = job.id
    await recover_interrupted_jobs()
    async with SessionFactory() as session:
        recovered = await session.get(EvaluationJob, job_id)
        assert recovered is not None
        assert recovered.status == "failed"
        assert recovered.error_code == "worker_interrupted"
        assert recovered.error_summary == "评估因后端重启而中断，请点击重试。"


class ExhaustedProvider:
    name = "openai-compatible"
    model = "synthetic-model"

    async def generate(self, **kwargs: Any) -> Any:
        del kwargs
        raise ProviderFailure(
            "provider_network_error",
            "模型服务暂时不可用，请稍后重试",
            retryable=True,
            usage=Usage(
                input_tokens=17,
                output_tokens=5,
                requests=3,
                retry_ms=250,
                request_id="synthetic-failed-request",
            ),
        )


async def test_exhausted_provider_usage_is_persisted(client: AsyncClient) -> None:
    del client
    settings = Settings(
        llm_provider="openai-compatible",
        llm_api_key="synthetic-key",
        llm_input_cost_per_million_usd="1",
        llm_output_cost_per_million_usd="1",
    )
    async with SessionFactory() as session:
        position = Position(jd_text=JD, application_status="saved")
        session.add(position)
        await session.flush()
        job = EvaluationJob(
            position_id=position.id,
            idempotency_key="exhausted-provider-001",
            status="running",
            profile_snapshot=PROFILE,
            input_corrections=[],
            workflow_thread_id="exhausted-provider-001",
            progress_stage="analysis",
            started_at=datetime.now(UTC),
            prompt_version="job-analysis-v0.1",
            scoring_version="match-v0.1",
            provider="openai-compatible",
            model="synthetic-model",
        )
        session.add(job)
        await session.commit()
        job_id = job.id

    worker = EvaluationWorker(settings, ExhaustedProvider())
    worker.graph = build_workflow(worker.provider, settings, None)
    await worker._execute(job_id)

    async with SessionFactory() as session:
        failed = await session.get(EvaluationJob, job_id)
        assert failed is not None
        assert failed.status == "failed"
        assert failed.error_code == "provider_network_error"
        assert failed.provider_requests == 3
        assert failed.retry_ms == 250
        assert failed.input_tokens == 17
        assert failed.output_tokens == 5
        assert failed.estimated_cost_usd is not None
        assert failed.estimated_cost_usd > 0
