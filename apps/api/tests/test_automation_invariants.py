from __future__ import annotations

import asyncio
import time
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select

from app.automation.crypto import EncryptionService
from app.automation.service import queue_eligible_outreach, within_window
from app.core.config import get_settings
from app.core.database import SessionFactory
from app.core.errors import AppError
from app.models import (
    ApprovalItem,
    AutomationAction,
    AutomationLLMUsage,
    AutomationRun,
    AutomationSettings,
    CalendarEvent,
    CompanionEvent,
    ConnectorStatus,
    Conversation,
    ConversationMessage,
    EvaluationJob,
    EvaluationResult,
    JobVersion,
    MessageTemplate,
    Notification,
    PlatformPosition,
    Position,
)

pytestmark = pytest.mark.anyio

PROFILE = {
    "target_roles": [{"name": "后端工程师", "source": "user"}],
    "skills": [{"name": "Python", "status": "possessed", "source": "user"}],
    "total_years": 3,
    "projects": [],
    "education": [],
    "preferences": {
        "locations": {"value": ["上海"], "strength": "soft", "source": "user"},
        "salary_min": None,
        "work_mode": None,
        "role_preferences": None,
    },
    "field_sources": {"skills": "user"},
}

JD = """岗位：后端工程师
公司：合成科技
地点：上海
岗位职责：负责平台 API 开发与维护
任职要求：熟悉 Python、Docker 和 PostgreSQL，有后端工程经验
"""


def automation_settings_payload(**overrides: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "risk_acknowledged": True,
        "timezone": "Asia/Shanghai",
        "window_start": "00:00",
        "window_end": "23:59",
        "minimum_score": 75,
        "minimum_coverage": 0.6,
        "daily_evaluation_limit": 50,
        "daily_contact_limit": 20,
        "daily_provider_request_limit": 200,
        "daily_token_limit": 1000000,
        "daily_cost_limit_usd": 10,
        "run_page_limit": 5,
        "run_job_limit": 50,
        "run_action_limit": 20,
        "run_duration_seconds": 1800,
    }
    payload.update(overrides)
    return payload


async def configure(
    client: AsyncClient,
    *,
    settings_overrides: dict[str, Any] | None = None,
    task_overrides: dict[str, Any] | None = None,
) -> tuple[str, str]:
    await client.put("/api/profile", json=PROFILE)
    task = await client.post(
        "/api/automation/search-tasks",
        json={
            "name": "合成后端岗位",
            "keywords": ["后端"],
            "city": "上海",
            "excluded_companies": ["禁止公司"],
            "enabled": True,
            **(task_overrides or {}),
        },
    )
    template = await client.post(
        "/api/automation/templates",
        json={
            "kind": "outreach",
            "name": "合成首条消息",
            "body": "你好，我熟悉 {{skill}}。",
            "tone": "专业简洁",
            "forbidden_terms": ["保证入职"],
            "approved": True,
            "enabled": True,
        },
    )
    settings = await client.put(
        "/api/automation/settings",
        json=automation_settings_payload(**(settings_overrides or {})),
    )
    assert settings.status_code == 200
    enabled = await client.post("/api/automation/settings/connector", json={"enabled": True})
    assert enabled.status_code == 200
    return task.json()["id"], template.json()["id"]


def test_allowed_window_supports_normal_and_cross_midnight_boundaries() -> None:
    automation = AutomationSettings(
        timezone="Asia/Shanghai", window_start="09:00", window_end="18:00"
    )
    assert within_window(automation, datetime(2026, 8, 22, 1, 0, tzinfo=UTC))
    assert within_window(automation, datetime(2026, 8, 22, 10, 0, tzinfo=UTC))
    assert not within_window(automation, datetime(2026, 8, 22, 10, 1, tzinfo=UTC))
    automation.window_start = "22:00"
    automation.window_end = "02:00"
    assert within_window(automation, datetime(2026, 8, 22, 16, 0, tzinfo=UTC))
    assert within_window(automation, datetime(2026, 8, 22, 18, 0, tzinfo=UTC))
    assert not within_window(automation, datetime(2026, 8, 22, 6, 0, tzinfo=UTC))


async def seed_evaluation(
    *,
    score: Decimal = Decimal("78"),
    coverage: Decimal = Decimal("0.70"),
    conflicts: bool = False,
    run_id: UUID | None = None,
) -> tuple[UUID, UUID]:
    async with SessionFactory() as session:
        position = Position(
            jd_text=JD,
            title="后端工程师",
            company="合成科技",
            location="上海",
            application_status="saved",
        )
        session.add(position)
        await session.flush()
        job = EvaluationJob(
            position_id=position.id,
            automation_run_id=run_id,
            idempotency_key=str(uuid4()),
            status="succeeded",
            profile_snapshot=PROFILE,
            input_corrections=[],
            workflow_thread_id=str(uuid4()),
            progress_stage="completed",
            prompt_version="job-analysis-v0.1",
            scoring_version="match-v0.1",
            provider="fake",
            model="jobpilot-fake-v0.1",
            finished_at=datetime.now(UTC),
        )
        session.add(job)
        await session.flush()
        session.add(
            EvaluationResult(
                job_id=job.id,
                parsed_job={},
                evidence_items=[],
                dimension_scores=[],
                total_score=score,
                evidence_coverage=coverage,
                confidence=coverage,
                recommendation="recommend",
                reasons=[],
                hard_conflicts=["合成硬冲突"] if conflicts else [],
                gaps=[],
                requested_information=[],
                interview_prep=[],
            )
        )
        position.latest_succeeded_job_id = job.id
        await session.commit()
        return position.id, job.id


async def seed_platform_mapping(
    position_id: UUID,
    external_id: str = "synthetic-job-001",
) -> str:
    source_url = f"https://www.zhipin.com/job_detail/{external_id}.html"
    crypto = EncryptionService.from_settings(get_settings())
    async with SessionFactory() as session:
        mapping_id = uuid4()
        encrypted = crypto.encrypt(external_id, record_id=mapping_id, field="external_id")
        session.add(
            PlatformPosition(
                id=mapping_id,
                position_id=position_id,
                platform="boss",
                external_id_hmac=crypto.identifier_hmac(external_id),
                encrypted_external_id=encrypted.ciphertext,
                external_id_nonce=encrypted.nonce,
                key_version=encrypted.key_version,
                source_url=source_url,
                source_task_ids=[],
            )
        )
        await session.commit()
    return source_url


async def seed_pending_evaluation(run_id: UUID) -> UUID:
    async with SessionFactory() as session:
        position = Position(
            jd_text=JD,
            title="等待评估岗位",
            company="合成科技",
            location="上海",
            application_status="saved",
        )
        session.add(position)
        await session.flush()
        job = EvaluationJob(
            position_id=position.id,
            automation_run_id=run_id,
            idempotency_key=str(uuid4()),
            status="running",
            profile_snapshot=PROFILE,
            input_corrections=[],
            workflow_thread_id=str(uuid4()),
            progress_stage="evaluating",
            prompt_version="job-analysis-v0.1",
            scoring_version="match-v0.1",
            provider="fake",
            model="jobpilot-fake-v0.1",
            started_at=datetime.now(UTC),
        )
        session.add(job)
        await session.commit()
        return job.id


def outreach_action(
    *,
    template_id: str,
    position_id: UUID,
    job_id: UUID,
    target: str = "synthetic-job-001",
    kind: str = "send_outreach",
    message: str = "你好，我熟悉 Python。",
    trigger_source: str = "synthetic-test",
) -> dict[str, Any]:
    return {
        "position_id": str(position_id),
        "evaluation_job_id": str(job_id),
        "kind": kind,
        "target_external_id": target,
        "target_position_title": "后端工程师",
        "target_company_name": "合成科技",
        "trigger_source": trigger_source,
        "template_id": template_id,
        "outreach": {
            "message": message,
            "claims": [{"text": "Python", "source_path": "skills.0.name"}],
            "forbidden_flags": [],
        },
        "logical_period": "first-contact",
    }


async def pair(client: AsyncClient) -> tuple[dict[str, str], str]:
    code = await client.post("/api/companion/pairing/code")
    assert code.status_code == 201
    device_id = "synthetic-device-0001"
    token = await client.post(
        "/api/companion/pairing",
        json={
            "code": code.json()["code"],
            "device_id": device_id,
            "device_label": "Synthetic Windows Companion",
            "device_nonce": "synthetic-device-nonce",
        },
    )
    assert token.status_code == 200
    return {"Authorization": f"Bearer {token.json()['access_token']}"}, device_id


async def test_readonly_sync_persists_encrypted_facts_without_automation_side_effects(
    client: AsyncClient,
) -> None:
    headers, _ = await pair(client)
    external_id = "readonlyjob001"
    job_payload = {
        "external_id": external_id,
        "source_url": f"https://www.zhipin.com/job_detail/{external_id}.html",
        "jd_text": JD,
        "title": "后端工程师",
        "company": "合成科技",
        "location": "上海",
        "salary_min": 20000,
        "salary_max": 30000,
        "experience": "3-5年",
        "education": "本科",
    }
    created = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "readonly-job-sync-created",
            "event_type": "readonly_job_synced",
            "payload": job_payload,
        },
    )
    assert created.status_code == 200
    assert created.json()["status"] == "created"
    position_id = UUID(created.json()["position_id"])

    duplicate = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "readonly-job-sync-duplicate",
            "event_type": "readonly_job_synced",
            "payload": job_payload,
        },
    )
    assert duplicate.status_code == 200
    assert duplicate.json()["status"] == "duplicate"
    assert duplicate.json()["position_id"] == str(position_id)

    message_body = "这是一条只读同步的合成招聘者消息。"
    message = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "readonly-message-sync-created",
            "event_type": "readonly_message_synced",
            "payload": {
                "position_id": str(position_id),
                "external_thread_id": external_id,
                "external_message_id": "readonly-message-001",
                "recruiter_id": external_id,
                "recruiter_metadata": {"name": "合成招聘者"},
                "sender": "recruiter",
                "direction": "inbound",
                "platform_time": "2026-08-23T12:00:00Z",
                "body": message_body,
            },
        },
    )
    assert message.status_code == 200
    assert message.json()["status"] == "synced"

    async with SessionFactory() as session:
        mapping = await session.scalar(select(PlatformPosition))
        version = await session.scalar(select(JobVersion))
        conversation = await session.scalar(select(Conversation))
        stored_message = await session.scalar(select(ConversationMessage))
        events = (await session.scalars(select(CompanionEvent))).all()
        assert mapping is not None
        assert version is not None
        assert conversation is not None
        assert stored_message is not None
        crypto = EncryptionService.from_settings(get_settings())
        assert (
            crypto.decrypt(
                mapping.encrypted_external_id,
                mapping.external_id_nonce,
                record_id=mapping.id,
                field="external_id",
                key_version=mapping.key_version,
            )
            == external_id
        )
        assert (
            crypto.decrypt(
                version.ciphertext,
                version.nonce,
                record_id=version.id,
                field="jd",
                key_version=version.key_version,
            )
            == JD
        )
        assert (
            crypto.decrypt(
                stored_message.ciphertext,
                stored_message.nonce,
                record_id=stored_message.id,
                field="body",
                key_version=stored_message.key_version,
            )
            == message_body
        )
        assert all(
            external_id not in str(event.safe_payload)
            and message_body not in str(event.safe_payload)
            for event in events
        )
        assert await session.scalar(select(func.count(EvaluationJob.id))) == 0
        assert await session.scalar(select(func.count(AutomationAction.id))) == 0
        assert await session.scalar(select(func.count(ApprovalItem.id))) == 0
        assert await session.scalar(select(func.count(Notification.id))) == 0
        assert await session.scalar(select(func.count(AutomationLLMUsage.id))) == 0


async def test_readonly_sync_accepts_verified_jd_without_keyword_heuristics(
    client: AsyncClient,
) -> None:
    headers, _ = await pair(client)
    external_id = "readonlyjobneutral001"
    neutral_jd = "参与 API 开发，熟悉 Python 与 Docker。"
    response = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "readonly-job-neutral-jd",
            "event_type": "readonly_job_synced",
            "payload": {
                "external_id": external_id,
                "source_url": f"https://www.zhipin.com/job_detail/{external_id}.html",
                "jd_text": neutral_jd,
                "title": "后端工程师",
                "company": "合成科技",
                "location": "上海",
            },
        },
    )

    assert response.status_code == 200
    assert response.json()["status"] == "created"


async def test_inv_auth_requires_every_configuration_fact_and_keeps_zero_actions(
    client: AsyncClient,
) -> None:
    position_id, job_id = await seed_evaluation()
    response = await client.post(
        "/api/automation/actions",
        json=outreach_action(template_id=str(uuid4()), position_id=position_id, job_id=job_id),
    )
    assert response.status_code == 409
    enable = await client.post("/api/automation/settings/connector", json={"enabled": True})
    assert enable.status_code == 409
    assert (
        "risk_acknowledgement"
        in (await client.get("/api/automation/settings/readiness")).json()["missing"]
    )
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(AutomationAction.id))) == 0


async def test_inv_auth_window_blocks_run_queue_follow_up_and_claim(
    client: AsyncClient,
) -> None:
    task_id, template_id = await configure(client)
    position_id, job_id = await seed_evaluation()
    headers, device_id = await pair(client)
    outbound = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "window-outbound",
            "event_type": "message_synced",
            "payload": {
                "position_id": str(position_id),
                "external_thread_id": "window-thread",
                "external_message_id": "window-outbound-message",
                "recruiter_id": "window-recruiter",
                "sender": "user",
                "direction": "outbound",
                "platform_time": (datetime.now(UTC) - timedelta(hours=49)).isoformat(),
                "body": "合成窗口边界消息",
            },
        },
    )
    assert outbound.status_code == 200
    local = datetime.now(UTC).astimezone().astimezone(ZoneInfo("Asia/Shanghai"))
    outside_start = (local + timedelta(hours=2)).strftime("%H:%M")
    outside_end = (local + timedelta(hours=3)).strftime("%H:%M")
    updated = await client.put(
        "/api/automation/settings",
        json=automation_settings_payload(
            window_start=outside_start,
            window_end=outside_end,
        ),
    )
    assert updated.status_code == 200
    run = await client.post(
        "/api/automation/runs", json={"kind": "immediate", "search_task_id": task_id}
    )
    assert run.status_code == 409
    assert run.json()["code"] == "outside_allowed_window"
    queued = await client.post(
        "/api/automation/actions",
        json=outreach_action(template_id=template_id, position_id=position_id, job_id=job_id),
    )
    assert queued.status_code == 409
    assert queued.json()["code"] == "outside_allowed_window"
    assert (await client.post("/api/automation/runs/followups")).json()["queued"] == 0
    async with SessionFactory() as session:
        settings_row = await session.scalar(select(AutomationSettings))
        assert settings_row is not None
        session.add(
            AutomationAction(
                position_id=position_id,
                kind="send_reply",
                target_hmac="a" * 64,
                idempotency_key="window-planned-action",
                trigger_source="synthetic",
                policy_snapshot={"version": settings_row.policy_version},
                payload_ciphertext="synthetic-ciphertext",
                payload_nonce="synthetic-nonce",
                key_version=1,
                status="planned",
            )
        )
        await session.commit()
    claimed = await client.post(
        "/api/companion/commands/claim", json={"device_id": device_id}, headers=headers
    )
    assert claimed.status_code == 200
    assert claimed.json() is None


async def test_run_finishes_only_after_its_evaluations_and_contacts_are_terminal(
    client: AsyncClient,
) -> None:
    task_id, _ = await configure(client)
    created_run = await client.post(
        "/api/automation/runs", json={"kind": "immediate", "search_task_id": task_id}
    )
    assert created_run.status_code == 201
    run_id = UUID(created_run.json()["id"])
    headers, device_id = await pair(client)
    search = await client.post(
        "/api/companion/commands/claim", json={"device_id": device_id}, headers=headers
    )
    assert search.status_code == 200
    assert search.json()["kind"] == "open_search"
    position_id, _ = await seed_evaluation(run_id=run_id)
    pending_job_id = await seed_pending_evaluation(run_id)
    await seed_platform_mapping(position_id, "ordered-run-job")

    search_result = await client.post(
        f"/api/companion/commands/{search.json()['id']}/result",
        json={"status": "succeeded", "result_code": "bounded_search_completed"},
        headers=headers,
    )
    assert search_result.status_code == 200
    async with SessionFactory() as session:
        run = await session.get(AutomationRun, run_id)
        assert run is not None
        assert run.status == "running"
        assert run.finished_at is None
        assert await session.scalar(select(func.count(Notification.id))) == 0

    async with SessionFactory() as session:
        deferred = await queue_eligible_outreach(session, get_settings())
    assert deferred == {"queued": 0, "skipped": 0}
    async with SessionFactory() as session:
        pending_job = await session.get(EvaluationJob, pending_job_id)
        assert pending_job is not None
        pending_job.status = "failed"
        pending_job.finished_at = datetime.now(UTC)
        await session.commit()

    async with SessionFactory() as session:
        queued = await queue_eligible_outreach(session, get_settings())
    assert queued == {"queued": 1, "skipped": 0}
    async with SessionFactory() as session:
        outreach = await session.scalar(
            select(AutomationAction).where(AutomationAction.kind == "send_outreach")
        )
        assert outreach is not None
        assert outreach.run_id == run_id
        run = await session.get(AutomationRun, run_id)
        assert run is not None
        assert run.status == "running"

    claimed_outreach = await client.post(
        "/api/companion/commands/claim", json={"device_id": device_id}, headers=headers
    )
    assert claimed_outreach.status_code == 200
    assert claimed_outreach.json()["id"] == str(outreach.id)
    outreach_result = await client.post(
        f"/api/companion/commands/{outreach.id}/result",
        json={"status": "succeeded", "result_code": "message_visible"},
        headers=headers,
    )
    assert outreach_result.status_code == 200
    async with SessionFactory() as session:
        run = await session.get(AutomationRun, run_id)
        assert run is not None
        assert run.status == "completed"
        assert run.finished_at is not None
        assert run.counts == {"discovered": 0, "evaluated": 2, "contacted": 1}
        assert await session.scalar(select(func.count(Notification.id))) == 1


@pytest.mark.parametrize(
    ("settings_overrides", "usage", "reason"),
    [
        ({"daily_provider_request_limit": 1}, {"provider_requests": 1}, "provider_requests"),
        (
            {"daily_token_limit": 1000},
            {"input_tokens": 700, "output_tokens": 300},
            "tokens",
        ),
        (
            {"daily_cost_limit_usd": 0},
            {"estimated_cost_usd": Decimal("0.000001")},
            "cost_usd",
        ),
    ],
)
async def test_inv_budget_daily_provider_token_and_cost_stop_before_new_evaluation(
    client: AsyncClient,
    settings_overrides: dict[str, Any],
    usage: dict[str, Any],
    reason: str,
) -> None:
    task_id, _ = await configure(client, settings_overrides=settings_overrides)
    _, job_id = await seed_evaluation()
    async with SessionFactory() as session:
        job = await session.get(EvaluationJob, job_id)
        assert job is not None
        for field, value in usage.items():
            setattr(job, field, value)
        await session.commit()
    headers, _ = await pair(client)
    discovered = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": f"budget-{reason}",
            "event_type": "job_discovered",
            "payload": {
                "search_task_id": task_id,
                "external_id": f"budget-position-{reason}",
                "source_url": "https://www.zhipin.com/job_detail/budget.html",
                "jd_text": JD,
                "title": "后端工程师",
                "company": "合成科技",
                "location": "上海",
            },
        },
    )
    assert discovered.status_code == 200
    assert discovered.json()["status"] == "budget_stopped"
    assert discovered.json()["reason"] == reason


async def test_inv_budget_single_evaluation_cannot_exceed_reserved_provider_requests(
    client: AsyncClient,
) -> None:
    task_id, _ = await configure(client, settings_overrides={"daily_provider_request_limit": 1})
    headers, _ = await pair(client)
    discovered = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "budget-provider-reservation",
            "event_type": "job_discovered",
            "payload": {
                "search_task_id": task_id,
                "external_id": "budget-provider-reservation",
                "source_url": "https://www.zhipin.com/job_detail/provider-budget.html",
                "jd_text": JD,
                "title": "后端工程师",
                "company": "合成科技",
                "location": "上海",
            },
        },
    )
    assert discovered.status_code == 200
    job_id = UUID(discovered.json()["evaluation_job_id"])
    for _ in range(100):
        async with SessionFactory() as session:
            job = await session.get(EvaluationJob, job_id)
            assert job is not None
            if job.status in {"succeeded", "failed"}:
                assert job.provider_requests <= 1
                assert job.status == "failed"
                assert job.error_code == "request_budget_exceeded"
                break
        await asyncio.sleep(0.02)
    else:
        pytest.fail("预算受限的合成评估未在预期时间内结束")


async def test_inv_budget_run_action_limit_stops_the_batch(
    client: AsyncClient,
) -> None:
    task_id, template_id = await configure(
        client,
        settings_overrides={
            "run_action_limit": 1,
        },
    )
    created_run = await client.post(
        "/api/automation/runs", json={"kind": "immediate", "search_task_id": task_id}
    )
    assert created_run.status_code == 201
    run_id = created_run.json()["id"]
    position_id, job_id = await seed_evaluation()
    blocked_action = await client.post(
        "/api/automation/actions",
        json={
            **outreach_action(
                template_id=template_id,
                position_id=position_id,
                job_id=job_id,
                target="run-action-limit",
            ),
            "run_id": run_id,
        },
    )
    assert blocked_action.status_code == 409
    assert blocked_action.json()["code"] == "run_action_budget_exhausted"
    async with SessionFactory() as session:
        run = await session.get(AutomationRun, UUID(run_id))
        assert run is not None
        assert run.status == "stopped"
        assert run.stop_reason == "run_action_limit"


async def test_inv_budget_run_job_limit_stops_before_second_job(
    client: AsyncClient,
) -> None:
    task_id, _ = await configure(client, settings_overrides={"run_job_limit": 1})
    created_run = await client.post(
        "/api/automation/runs", json={"kind": "immediate", "search_task_id": task_id}
    )
    assert created_run.status_code == 201
    run_id = created_run.json()["id"]
    headers, _ = await pair(client)
    for index in range(2):
        discovered = await client.post(
            "/api/companion/events",
            headers=headers,
            json={
                "event_id": f"run-job-limit-{index}",
                "event_type": "job_discovered",
                "payload": {
                    "run_id": run_id,
                    "search_task_id": task_id,
                    "external_id": f"run-job-position-{index}",
                    "source_url": "https://www.zhipin.com/job_detail/run-budget.html",
                    "jd_text": f"{JD}\n合成编号：{index}",
                    "title": "后端工程师",
                    "company": "合成科技",
                    "location": "上海",
                },
            },
        )
        assert discovered.status_code == 200
        if index == 0:
            assert discovered.json()["status"] == "created"
        else:
            assert discovered.json()["status"] == "budget_stopped"
            assert discovered.json()["reason"] == "run_job_limit"


async def test_inv_budget_run_duration_stops_claim(
    client: AsyncClient,
) -> None:
    task_id, _ = await configure(client, settings_overrides={"run_duration_seconds": 60})
    created_run = await client.post(
        "/api/automation/runs", json={"kind": "immediate", "search_task_id": task_id}
    )
    assert created_run.status_code == 201
    run_id = created_run.json()["id"]
    headers, device_id = await pair(client)
    async with SessionFactory() as session:
        run = await session.get(AutomationRun, UUID(run_id))
        assert run is not None
        run.created_at = datetime.now(UTC) - timedelta(seconds=61)
        await session.commit()
    claimed = await client.post(
        "/api/companion/commands/claim", json={"device_id": device_id}, headers=headers
    )
    assert claimed.json() is None
    async with SessionFactory() as session:
        run = await session.get(AutomationRun, UUID(run_id))
        assert run is not None
        assert run.status == "stopped"
        assert run.stop_reason == "run_duration_seconds"


@pytest.mark.parametrize(
    ("score", "coverage", "conflicts", "allowed"),
    [
        (Decimal("74"), Decimal("0.70"), False, False),
        (Decimal("75"), Decimal("0.59"), False, False),
        (Decimal("75"), Decimal("0.60"), False, True),
        (Decimal("76"), Decimal("0.61"), False, True),
        (Decimal("90"), Decimal("0.90"), True, False),
    ],
)
async def test_inv_budget_and_threshold_semantic_boundaries(
    client: AsyncClient,
    score: Decimal,
    coverage: Decimal,
    conflicts: bool,
    allowed: bool,
) -> None:
    _, template_id = await configure(client)
    position_id, job_id = await seed_evaluation(score=score, coverage=coverage, conflicts=conflicts)
    response = await client.post(
        "/api/automation/actions",
        json=outreach_action(template_id=template_id, position_id=position_id, job_id=job_id),
    )
    assert response.status_code == (201 if allowed else 409)
    async with SessionFactory() as session:
        assert int(await session.scalar(select(func.count(AutomationAction.id))) or 0) == int(
            allowed
        )


async def test_inv_truth_rejects_missing_claim_sensitive_data_and_forbidden_terms(
    client: AsyncClient,
) -> None:
    _, template_id = await configure(client)
    position_id, job_id = await seed_evaluation()
    cases = [
        ("你好，我熟悉 Rust。", "skills.9.name"),
        ("你好，我熟悉 Python，手机号 13800138000。", "skills.0.name"),
        ("你好，我熟悉 Python，保证入职。", "skills.0.name"),
    ]
    for index, (message, source_path) in enumerate(cases):
        payload = outreach_action(
            template_id=template_id,
            position_id=position_id,
            job_id=job_id,
            target=f"truth-{index}",
            message=message,
        )
        payload["outreach"]["claims"][0]["source_path"] = source_path
        response = await client.post("/api/automation/actions", json=payload)
        assert response.status_code == 201
        assert response.json()["kind"] == "message_validation_failed"
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(AutomationAction.id))) == 0
        assert await session.scalar(select(func.count(ApprovalItem.id))) == len(cases)


@pytest.mark.parametrize(
    ("message", "claims", "allowed"),
    [
        ("你好，我熟悉 Python。", [], False),
        (
            "你好，我熟悉 Python，并有九十九年月球经验。",
            [{"text": "Python", "source_path": "skills.0.name"}],
            False,
        ),
        (
            "你好，我熟悉 Python。",
            [
                {"text": "Python", "source_path": "skills.0.name"},
                {"text": "后端工程师", "source_path": "target_roles.0.name"},
            ],
            False,
        ),
        (
            "你好，我熟悉 Python。",
            [{"text": "Python", "source_path": "skills.0.name"}],
            True,
        ),
    ],
)
async def test_inv_truth_template_shape_and_complete_claim_coverage(
    client: AsyncClient,
    message: str,
    claims: list[dict[str, str]],
    allowed: bool,
) -> None:
    _, template_id = await configure(client)
    position_id, job_id = await seed_evaluation()
    payload = outreach_action(
        template_id=template_id,
        position_id=position_id,
        job_id=job_id,
        message=message,
    )
    payload["outreach"]["claims"] = claims
    response = await client.post("/api/automation/actions", json=payload)
    assert response.status_code == 201
    async with SessionFactory() as session:
        assert int(await session.scalar(select(func.count(AutomationAction.id))) or 0) == int(
            allowed
        )
        assert int(await session.scalar(select(func.count(ApprovalItem.id))) or 0) == int(
            not allowed
        )


@pytest.mark.parametrize(
    "kind",
    [
        "send_attachment",
        "confirm_interview",
        "change_interview",
        "reject",
        "offer",
        "onboarding",
    ],
)
async def test_inv_human_high_risk_has_zero_action_until_each_approval(
    client: AsyncClient, kind: str
) -> None:
    _, template_id = await configure(client)
    position_id, job_id = await seed_evaluation()
    payload = outreach_action(
        template_id=template_id,
        position_id=position_id,
        job_id=job_id,
        target=f"human-{kind}",
        kind=kind,
    )
    if kind == "send_attachment":
        payload["attachment"] = {
            "file_path": "C:\\synthetic\\resume-v1.pdf",
            "file_version": "synthetic-v1",
            "recipient_reference": "synthetic-recruiter",
        }
    response = await client.post("/api/automation/actions", json=payload)
    if kind == "send_attachment":
        assert response.status_code == 409  # Legacy non-content approvals fail closed.
        async with SessionFactory() as session:
            assert await session.scalar(select(func.count(AutomationAction.id))) == 0
            assert await session.scalar(select(func.count(ApprovalItem.id))) == 0
        return
    assert response.status_code == 201
    assert response.json()["kind"] == kind
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(AutomationAction.id))) == 0
        assert await session.scalar(select(func.count(ApprovalItem.id))) == 1
    approved = await client.post(
        f"/api/automation/approvals/{response.json()['id']}/decision",
        json={"decision": "approved"},
    )
    assert approved.status_code == 200
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(AutomationAction.id))) == 1


async def test_inv_idempotency_concurrent_requests_create_one_logical_action(
    client: AsyncClient,
) -> None:
    _, template_id = await configure(client)
    position_id, job_id = await seed_evaluation()
    payload = outreach_action(template_id=template_id, position_id=position_id, job_id=job_id)
    responses = await asyncio.gather(
        *(client.post("/api/automation/actions", json=payload) for _ in range(2))
    )
    assert all(response.status_code == 201 for response in responses)
    assert len({response.json()["id"] for response in responses}) == 1
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(AutomationAction.id))) == 1


async def test_outreach_rejects_an_evaluation_from_another_position(
    client: AsyncClient,
) -> None:
    _, template_id = await configure(client)
    position_id, _ = await seed_evaluation()
    _, other_job_id = await seed_evaluation()
    response = await client.post(
        "/api/automation/actions",
        json=outreach_action(
            template_id=template_id,
            position_id=position_id,
            job_id=other_job_id,
        ),
    )
    assert response.status_code == 409
    assert response.json()["code"] == "evaluation_target_mismatch"
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(AutomationAction.id))) == 0


async def test_inv_unknown_is_never_success_or_replayed_after_lease_and_result(
    client: AsyncClient,
) -> None:
    _, template_id = await configure(client)
    position_id, job_id = await seed_evaluation()
    queued = await client.post(
        "/api/automation/actions",
        json=outreach_action(template_id=template_id, position_id=position_id, job_id=job_id),
    )
    headers, device_id = await pair(client)
    claimed = await client.post(
        "/api/companion/commands/claim", json={"device_id": device_id}, headers=headers
    )
    assert claimed.json()["id"] == queued.json()["id"]
    unknown = await client.post(
        f"/api/companion/commands/{queued.json()['id']}/result",
        json={"status": "unknown", "result_code": "response_lost"},
        headers=headers,
    )
    assert unknown.json()["status"] == "unknown"
    assert (
        await client.post(
            "/api/companion/commands/claim", json={"device_id": device_id}, headers=headers
        )
    ).json() is None
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(ApprovalItem.id))) == 1


async def test_real_send_smoke_is_only_claimed_by_exact_id_and_never_by_normal_poll(
    client: AsyncClient,
) -> None:
    _, template_id = await configure(client)
    position_id, job_id = await seed_evaluation()
    source_url = await seed_platform_mapping(position_id)
    mismatch_payload = outreach_action(
        template_id=template_id,
        position_id=position_id,
        job_id=job_id,
        target="https://www.zhipin.com/job_detail/another-job-001.html",
        trigger_source="real_send_smoke",
    )
    mismatch = await client.post("/api/automation/actions", json=mismatch_payload)
    assert mismatch.status_code == 409
    assert mismatch.json()["code"] == "smoke_target_mismatch"
    queued = await client.post(
        "/api/automation/actions",
        json=outreach_action(
            template_id=template_id,
            position_id=position_id,
            job_id=job_id,
            target=source_url,
            trigger_source="real_send_smoke",
        ),
    )
    assert queued.status_code == 201
    headers, device_id = await pair(client)
    async with SessionFactory() as session:
        connector = await session.scalar(
            select(ConnectorStatus).where(ConnectorStatus.connector == "boss")
        )
        assert connector is not None
        connector.state = "ready"
        await session.commit()

    ordinary = await client.post(
        "/api/companion/commands/claim",
        json={"device_id": device_id},
        headers=headers,
    )
    assert ordinary.status_code == 200
    assert ordinary.json() is None

    exact = await client.post(
        f"/api/companion/commands/{queued.json()['id']}/claim",
        json={"device_id": device_id},
        headers=headers,
    )
    assert exact.status_code == 200
    assert exact.json()["id"] == queued.json()["id"]
    assert exact.json()["payload"]["target_position_title"] == "后端工程师"

    ordinary_payload = outreach_action(
        template_id=template_id,
        position_id=position_id,
        job_id=job_id,
        target="synthetic-thread-other",
    )
    ordinary_payload["logical_period"] = "ordinary-contact"
    ordinary = await client.post("/api/automation/actions", json=ordinary_payload)
    assert ordinary.status_code == 201
    rejected = await client.post(
        f"/api/companion/commands/{ordinary.json()['id']}/claim",
        json={"device_id": device_id},
        headers=headers,
    )
    assert rejected.status_code == 409
    assert rejected.json()["code"] == "smoke_action_not_authorized"

    replay = await client.post(
        f"/api/companion/commands/{queued.json()['id']}/claim",
        json={"device_id": device_id},
        headers=headers,
    )
    assert replay.status_code == 200
    assert replay.json() is None


async def test_user_confirmed_real_send_smoke_can_skip_profile_without_enabling_automation(
    client: AsyncClient,
) -> None:
    settings = await client.get("/api/automation/settings")
    assert settings.status_code == 200
    assert settings.json()["enabled"] is False
    assert (await client.get("/api/profile")).status_code == 404
    template = await client.post(
        "/api/automation/templates",
        json={
            "kind": "outreach",
            "name": "单次静态 Smoke",
            "body": "你好，这是一条经过当场授权的静态测试消息。",
            "tone": "专业简洁",
            "forbidden_terms": [],
            "approved": True,
            "enabled": True,
        },
    )
    assert template.status_code == 201
    async with SessionFactory() as session:
        position = Position(
            jd_text=JD,
            title="后端工程师",
            company="合成科技",
            location="上海",
            application_status="saved",
        )
        session.add(position)
        await session.commit()
        position_id = position.id
    source_url = await seed_platform_mapping(position_id)
    payload = {
        "position_id": str(position_id),
        "evaluation_job_id": None,
        "kind": "send_outreach",
        "target_external_id": source_url,
        "target_position_title": "后端工程师",
        "target_company_name": "合成科技",
        "trigger_source": "real_send_smoke",
        "user_confirmed_profile_bypass": True,
        "template_id": template.json()["id"],
        "outreach": {
            "message": "你好，这是一条经过当场授权的静态测试消息。",
            "claims": [],
            "forbidden_flags": [],
        },
        "logical_period": "single-user-confirmed-smoke",
    }

    unmarked = {**payload, "user_confirmed_profile_bypass": False}
    rejected = await client.post("/api/automation/actions", json=unmarked)
    assert rejected.status_code == 409
    assert rejected.json()["code"] == "automation_disabled"
    wrong_source = {**payload, "trigger_source": "ordinary-user-action"}
    invalid = await client.post("/api/automation/actions", json=wrong_source)
    assert invalid.status_code == 422

    queued = await client.post("/api/automation/actions", json=payload)
    assert queued.status_code == 201
    assert queued.json()["status"] == "planned"
    headers, device_id = await pair(client)
    ordinary = await client.post(
        "/api/companion/commands/claim",
        json={"device_id": device_id},
        headers=headers,
    )
    assert ordinary.status_code == 200
    assert ordinary.json() is None
    exact = await client.post(
        f"/api/companion/commands/{queued.json()['id']}/claim",
        json={"device_id": device_id},
        headers=headers,
    )
    assert exact.status_code == 200
    assert exact.json()["id"] == queued.json()["id"]
    assert exact.json()["payload"]["user_confirmed_profile_bypass"] is True
    assert exact.json()["payload"]["evaluation_job_id"] is None
    replay = await client.post(
        f"/api/companion/commands/{queued.json()['id']}/claim",
        json={"device_id": device_id},
        headers=headers,
    )
    assert replay.status_code == 200
    assert replay.json() is None


async def test_limited_low_risk_reply_uses_approved_template_and_real_claims(
    client: AsyncClient,
) -> None:
    await configure(client)
    low_risk = await client.post(
        "/api/automation/templates",
        json={
            "kind": "low_risk_reply",
            "name": "合成地点回复",
            "body": "我的地点偏好是 {{location}}。",
            "tone": "简洁",
            "forbidden_terms": [],
            "approved": True,
            "enabled": True,
        },
    )
    assert low_risk.status_code == 201
    position_id, _ = await seed_evaluation()
    headers, _ = await pair(client)
    synced = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "synthetic-low-risk-message",
            "event_type": "message_synced",
            "payload": {
                "position_id": str(position_id),
                "external_thread_id": "thread-low-risk",
                "external_message_id": "message-low-risk",
                "recruiter_id": "recruiter-low-risk",
                "sender": "recruiter",
                "direction": "inbound",
                "platform_time": datetime.now(UTC).isoformat(),
                "body": "工作地点偏好是哪里？",
            },
        },
    )
    assert synced.status_code == 200
    async with SessionFactory() as session:
        action = await session.scalar(select(AutomationAction))
        assert action is not None
        assert action.kind == "send_reply"
        assert await session.scalar(select(func.count(AutomationLLMUsage.id))) == 1


async def test_low_risk_reply_keeps_identity_through_multi_message_claim(
    client: AsyncClient,
) -> None:
    await configure(client)
    low_risk = await client.post(
        "/api/automation/templates",
        json={
            "kind": "low_risk_reply",
            "name": "合成多消息地点回复",
            "body": "我的地点偏好是 {{location}}。",
            "tone": "简洁",
            "forbidden_terms": [],
            "approved": True,
            "enabled": True,
        },
    )
    assert low_risk.status_code == 201
    primary_id, _ = await seed_evaluation()
    followup_id, _ = await seed_evaluation()
    headers, device_id = await pair(client)

    async def sync(
        *,
        event_id: str,
        position_id: UUID,
        thread_id: str,
        message_id: str,
        direction: str,
        body: str,
        offset_seconds: int,
    ) -> None:
        response = await client.post(
            "/api/companion/events",
            headers=headers,
            json={
                "event_id": event_id,
                "event_type": "message_synced",
                "payload": {
                    "position_id": str(position_id),
                    "external_thread_id": thread_id,
                    "external_message_id": message_id,
                    "recruiter_id": f"recruiter-{thread_id}",
                    "sender": "user" if direction == "outbound" else "recruiter",
                    "direction": direction,
                    "platform_time": (
                        datetime.now(UTC) + timedelta(seconds=offset_seconds)
                    ).isoformat(),
                    "body": body,
                },
            },
        )
        assert response.status_code == 200

    await sync(
        event_id="multi-outbound-primary",
        position_id=primary_id,
        thread_id="synthetic-thread-primary",
        message_id="multi-outbound-primary-message",
        direction="outbound",
        body="合成首联一",
        offset_seconds=0,
    )
    await sync(
        event_id="multi-outbound-followup",
        position_id=followup_id,
        thread_id="synthetic-thread-followup",
        message_id="multi-outbound-followup-message",
        direction="outbound",
        body="合成首联二",
        offset_seconds=1,
    )
    for index, (message_id, body) in enumerate(
        [
            ("multi-location", "你好，方便了解一下工作地点偏好吗？"),
            ("multi-private", "请发送简历和微信，SYNTHETIC_PRIVATE_BOUNDARY。"),
            (
                "multi-interview",
                "面试时间 2026-08-25T02:00:00Z https://meet.example.invalid/multi",
            ),
        ],
        start=2,
    ):
        await sync(
            event_id=f"event-{message_id}",
            position_id=primary_id,
            thread_id="synthetic-thread-primary",
            message_id=message_id,
            direction="inbound",
            body=body,
            offset_seconds=index,
        )

    claimed = await client.post(
        "/api/companion/commands/claim",
        json={"device_id": device_id},
        headers=headers,
    )
    assert claimed.status_code == 200
    command = claimed.json()
    assert command["kind"] == "send_reply"
    assert command["status"] == "executing"
    assert command["trigger_source"] == "low_risk_intent"
    assert command["payload"]["target_external_id"] == "synthetic-thread-primary"
    assert command["payload"]["target_position_title"] == "后端工程师"
    assert command["payload"]["target_company_name"] == "合成科技"
    assert command["payload"]["outreach"] == {
        "message": "我的地点偏好是上海。",
        "claims": [{"text": "上海", "source_path": "preferences.locations.value"}],
        "forbidden_flags": [],
    }
    async with SessionFactory() as session:
        assert (
            await session.scalar(
                select(func.count(AutomationAction.id)).where(AutomationAction.kind == "send_reply")
            )
            == 1
        )
        assert (
            await session.scalar(
                select(func.count(ApprovalItem.id)).where(ApprovalItem.kind == "inbound_attachment")
            )
            == 1
        )
        assert (
            await session.scalar(
                select(func.count(CalendarEvent.id)).where(
                    CalendarEvent.kind == "interview",
                    CalendarEvent.status == "pending",
                )
            )
            == 1
        )


async def test_low_risk_reply_without_local_company_fails_closed(
    client: AsyncClient,
) -> None:
    await configure(client)
    template = await client.post(
        "/api/automation/templates",
        json={
            "kind": "low_risk_reply",
            "name": "缺失身份的合成地点回复",
            "body": "我的地点偏好是 {{location}}。",
            "tone": "简洁",
            "forbidden_terms": [],
            "approved": True,
            "enabled": True,
        },
    )
    assert template.status_code == 201
    async with SessionFactory() as session:
        position = Position(
            jd_text=JD,
            title="后端工程师",
            company=None,
            location="上海",
            application_status="saved",
        )
        session.add(position)
        await session.commit()
        position_id = position.id
    headers, _ = await pair(client)
    synced = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "missing-company-location",
            "event_type": "message_synced",
            "payload": {
                "position_id": str(position_id),
                "external_thread_id": "thread-missing-company",
                "external_message_id": "message-missing-company",
                "recruiter_id": "recruiter-missing-company",
                "sender": "recruiter",
                "direction": "inbound",
                "platform_time": datetime.now(UTC).isoformat(),
                "body": "工作地点偏好是哪里？",
            },
        },
    )
    assert synced.status_code == 200
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(AutomationAction.id))) == 0
        approval = await session.scalar(select(ApprovalItem))
        assert approval is not None
        assert approval.kind == "low_risk_reply_blocked"


async def test_real_raw_message_chain_classifies_and_extracts_pending_interview(
    client: AsyncClient,
) -> None:
    await configure(client)
    position_id, _ = await seed_evaluation()
    headers, _ = await pair(client)
    start = (datetime.now(UTC).replace(microsecond=0) + timedelta(days=2)).isoformat()
    synced = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "raw-interview-chain",
            "event_type": "message_synced",
            "payload": {
                "position_id": str(position_id),
                "external_thread_id": "raw-interview-thread",
                "external_message_id": "raw-interview-message",
                "recruiter_id": "raw-interview-recruiter",
                "sender": "recruiter",
                "direction": "inbound",
                "platform_time": datetime.now(UTC).isoformat(),
                "body": f"面试时间 {start}，会议链接 https://meet.example.invalid/raw",
            },
        },
    )
    assert synced.status_code == 200
    assert "item_id" in synced.json()
    calendar = (await client.get("/api/automation/calendar")).json()
    assert len(calendar) == 1
    assert calendar[0]["status"] == "pending"
    assert calendar[0]["position_id"] == str(position_id)
    async with SessionFactory() as session:
        usages = (
            await session.scalars(
                select(AutomationLLMUsage).order_by(AutomationLLMUsage.created_at)
            )
        ).all()
        assert [usage.purpose for usage in usages] == [
            "inbound_intent",
            "interview_candidate",
        ]
        assert all(usage.provider_requests == 1 for usage in usages)


@pytest.mark.parametrize(
    "intent",
    [
        {
            "intent": "location",
            "confidence": 0.97,
            "sensitive_categories": ["salary"],
            "proposed_reply": "我的地点偏好是上海。",
            "claims": [{"text": "上海", "source_path": "preferences.locations.value"}],
        },
        {
            "intent": "location",
            "confidence": 0.79,
            "proposed_reply": "我的地点偏好是上海。",
            "claims": [{"text": "上海", "source_path": "preferences.locations.value"}],
        },
    ],
)
async def test_inv_human_mixed_sensitive_and_low_confidence_never_auto_reply(
    client: AsyncClient, intent: dict[str, Any]
) -> None:
    await configure(client)
    await client.post(
        "/api/automation/templates",
        json={
            "kind": "low_risk_reply",
            "name": "合成地点回复",
            "body": "我的地点偏好是 {{location}}。",
            "tone": "简洁",
            "forbidden_terms": [],
            "approved": True,
            "enabled": True,
        },
    )
    position_id, _ = await seed_evaluation()
    headers, _ = await pair(client)
    sensitive_count = len(intent.get("sensitive_categories", []))
    synced = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": f"human-{intent['confidence']}-{sensitive_count}",
            "event_type": "message_synced",
            "payload": {
                "position_id": str(position_id),
                "external_thread_id": "human-mixed-thread",
                "external_message_id": f"human-{intent['confidence']}",
                "recruiter_id": "human-recruiter",
                "sender": "recruiter",
                "direction": "inbound",
                "platform_time": datetime.now(UTC).isoformat(),
                "body": (
                    "地点和薪资怎么考虑？"
                    if intent.get("sensitive_categories")
                    else "地点大概怎么考虑？"
                ),
                "intent": intent,
            },
        },
    )
    assert synced.status_code == 200
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(AutomationAction.id))) == 0
        assert await session.scalar(select(func.count(ApprovalItem.id))) == 1


async def test_inv_human_continuous_auto_reply_failures_lock_conversation(
    client: AsyncClient,
) -> None:
    await configure(client)
    position_id, _ = await seed_evaluation()
    headers, _ = await pair(client)
    for index in range(3):
        synced = await client.post(
            "/api/companion/events",
            headers=headers,
            json={
                "event_id": f"reply-failure-{index}",
                "event_type": "message_synced",
                "payload": {
                    "position_id": str(position_id),
                    "external_thread_id": "reply-failure-thread",
                    "external_message_id": f"reply-failure-message-{index}",
                    "recruiter_id": "reply-failure-recruiter",
                    "sender": "recruiter",
                    "direction": "inbound",
                    "platform_time": (datetime.now(UTC) + timedelta(seconds=index)).isoformat(),
                    "body": "工作地点偏好是哪里？",
                    "intent": {
                        "intent": "location",
                        "confidence": 0.95,
                        "proposed_reply": "我的地点偏好是上海。",
                        "claims": [
                            {
                                "text": "上海",
                                "source_path": "preferences.locations.value",
                            }
                        ],
                    },
                },
            },
        )
        assert synced.status_code == 200
    async with SessionFactory() as session:
        conversation = await session.scalar(select(Conversation))
        assert conversation is not None
        assert conversation.auto_reply_failures == 3
        assert conversation.status == "manual_required"
        assert await session.scalar(select(func.count(AutomationAction.id))) == 0
        assert await session.scalar(select(func.count(ApprovalItem.id))) == 3


async def test_single_follow_up_after_48_hours_and_reply_cancels_pending(
    client: AsyncClient,
) -> None:
    await configure(client)
    follow_up = await client.post(
        "/api/automation/templates",
        json={
            "kind": "follow_up",
            "name": "合成单次跟进",
            "body": "你好，想跟进一下岗位进展。",
            "tone": "礼貌",
            "forbidden_terms": [],
            "approved": True,
            "enabled": True,
        },
    )
    assert follow_up.status_code == 201
    position_id, _ = await seed_evaluation()
    headers, _ = await pair(client)
    outbound_time = datetime.now(UTC) - timedelta(hours=49)
    outbound = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "synthetic-outbound-first-contact",
            "event_type": "message_synced",
            "payload": {
                "position_id": str(position_id),
                "external_thread_id": "thread-follow-up",
                "external_message_id": "message-outbound-first",
                "recruiter_id": "recruiter-follow-up",
                "sender": "user",
                "direction": "outbound",
                "platform_time": outbound_time.isoformat(),
                "body": "你好，这是合成首次联系。",
            },
        },
    )
    assert outbound.status_code == 200
    first = await client.post("/api/automation/runs/followups")
    second = await client.post("/api/automation/runs/followups")
    assert first.json()["queued"] == 1
    assert second.json()["queued"] == 0
    async with SessionFactory() as session:
        assert (
            await session.scalar(
                select(func.count(AutomationAction.id)).where(
                    AutomationAction.kind == "send_follow_up"
                )
            )
            == 1
        )
    inbound = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "synthetic-inbound-cancels-follow-up",
            "event_type": "message_synced",
            "payload": {
                "position_id": str(position_id),
                "external_thread_id": "thread-follow-up",
                "external_message_id": "message-inbound-reply",
                "recruiter_id": "recruiter-follow-up",
                "sender": "recruiter",
                "direction": "inbound",
                "platform_time": datetime.now(UTC).isoformat(),
                "body": "已收到。",
                "intent": {"intent": "received", "confidence": 0.9},
            },
        },
    )
    assert inbound.status_code == 200
    async with SessionFactory() as session:
        action = await session.scalar(
            select(AutomationAction).where(AutomationAction.kind == "send_follow_up")
        )
        assert action is not None
        assert action.status == "cancelled"


async def test_inv_budget_contact_19_20_21_and_no_midnight_overflow(
    client: AsyncClient,
) -> None:
    _, template_id = await configure(client)
    position_id, job_id = await seed_evaluation()
    async with SessionFactory() as session:
        template = await session.get(MessageTemplate, UUID(template_id))
        assert template is not None
        for index in range(19):
            session.add(
                AutomationAction(
                    position_id=position_id,
                    kind="send_outreach",
                    target_hmac=f"{index:064d}",
                    idempotency_key=f"budget-{index}",
                    trigger_source="synthetic",
                    policy_snapshot={"version": 2},
                    payload_ciphertext="synthetic-ciphertext",
                    payload_nonce="synthetic-nonce",
                    key_version=1,
                    status="succeeded",
                )
            )
        await session.commit()
    twentieth = await client.post(
        "/api/automation/actions",
        json=outreach_action(
            template_id=template_id,
            position_id=position_id,
            job_id=job_id,
            target="budget-20",
        ),
    )
    assert twentieth.status_code == 201
    twenty_first = await client.post(
        "/api/automation/actions",
        json=outreach_action(
            template_id=template_id,
            position_id=position_id,
            job_id=job_id,
            target="budget-21",
        ),
    )
    assert twenty_first.status_code == 409
    assert twenty_first.json()["code"] == "contact_budget_exhausted"


async def test_inv_privacy_ciphertext_notifications_wrong_key_and_delete(
    client: AsyncClient,
) -> None:
    await configure(client)
    position_id, _ = await seed_evaluation()
    headers, _ = await pair(client)
    sensitive_body = "合成招聘者询问一段不应进入日志或通知的私密正文"
    synced = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "synthetic-message-event-0001",
            "event_type": "message_synced",
            "payload": {
                "position_id": str(position_id),
                "external_thread_id": "thread-synthetic",
                "external_message_id": "message-synthetic",
                "recruiter_id": "recruiter-synthetic",
                "recruiter_metadata": {"display_name": "合成招聘者"},
                "sender": "recruiter",
                "direction": "inbound",
                "platform_time": datetime.now(UTC).isoformat(),
                "body": sensitive_body,
                "intent": {"intent": "salary", "confidence": 0.99},
            },
        },
    )
    assert synced.status_code == 200
    async with SessionFactory() as session:
        message = await session.scalar(select(ConversationMessage))
        assert message is not None
        assert sensitive_body not in message.ciphertext
        notifications = (await session.scalars(select(Notification))).all()
        assert notifications
        assert all(sensitive_body not in item.safe_summary for item in notifications)
        wrong = EncryptionService(b"1" * 32)
        with pytest.raises(AppError):
            wrong.decrypt(
                message.ciphertext,
                message.nonce,
                record_id=message.id,
                field="body",
                key_version=message.key_version,
            )
    conversations = (await client.get("/api/automation/conversations")).json()
    assert conversations[0]["messages"][0]["body"] == sensitive_body
    await client.delete(f"/api/automation/conversations/position/{position_id}")
    conversations = (await client.get("/api/automation/conversations")).json()
    assert conversations[0]["messages"] == []


async def test_inv_stop_blocks_new_actions_within_two_seconds_and_does_not_replay(
    client: AsyncClient,
) -> None:
    _, template_id = await configure(client)
    position_id, job_id = await seed_evaluation()
    queued = await client.post(
        "/api/automation/actions",
        json=outreach_action(template_id=template_id, position_id=position_id, job_id=job_id),
    )
    started = time.perf_counter()
    stopped = await client.post("/api/automation/emergency-stop", json={"stopped": True})
    elapsed = time.perf_counter() - started
    assert stopped.status_code == 200
    assert elapsed < 2
    assert (
        await client.post(
            "/api/automation/actions",
            json=outreach_action(
                template_id=template_id,
                position_id=position_id,
                job_id=job_id,
                target="after-stop",
            ),
        )
    ).status_code == 409
    enabled = await client.post("/api/automation/settings/connector", json={"enabled": True})
    assert enabled.status_code == 200
    headers, device_id = await pair(client)
    claimed = await client.post(
        "/api/companion/commands/claim", json={"device_id": device_id}, headers=headers
    )
    assert claimed.json() is None
    action = (await client.get("/api/automation/actions")).json()[0]
    assert action["id"] == queued.json()["id"]
    assert action["status"] == "cancelled"


async def test_inv_time_utc_pending_conflict_ambiguous_and_change_preserves_original(
    client: AsyncClient,
) -> None:
    await configure(client)
    position_id, _ = await seed_evaluation()
    headers, _ = await pair(client)
    start = datetime.now(UTC).replace(microsecond=0) + timedelta(days=2)

    async def interview_event(
        event_id: str,
        *,
        action: str,
        candidates: list[str],
        certain: bool,
        supersedes_id: str | None = None,
    ) -> Any:
        return await client.post(
            "/api/companion/events",
            headers=headers,
            json={
                "event_id": event_id,
                "event_type": "interview_detected",
                "payload": {
                    "position_id": str(position_id),
                    "supersedes_id": supersedes_id,
                    "candidate": {
                        "raw_time_expression": "合成明确时间",
                        "utc_candidates": candidates,
                        "timezone": "Asia/Shanghai",
                        "timezone_certain": certain,
                        "meeting_link": "https://meet.example.invalid/synthetic",
                        "action": action,
                    },
                },
            },
        )

    first = await interview_event(
        "synthetic-interview-0001",
        action="create",
        candidates=[start.isoformat()],
        certain=True,
    )
    assert first.status_code == 200
    event_id = first.json()["item_id"]
    calendar = (await client.get("/api/automation/calendar")).json()
    assert calendar[0]["status"] == "pending"
    assert datetime.fromisoformat(calendar[0]["start_at"]).utcoffset() == timedelta(0)
    ambiguous = await interview_event(
        "synthetic-interview-ambiguous",
        action="create",
        candidates=[start.isoformat(), (start + timedelta(hours=1)).isoformat()],
        certain=False,
    )
    assert ambiguous.status_code == 200
    assert len((await client.get("/api/automation/calendar")).json()) == 1
    second = await interview_event(
        "synthetic-interview-conflict",
        action="create",
        candidates=[(start + timedelta(minutes=30)).isoformat()],
        certain=True,
    )
    assert second.status_code == 200
    assert any(item["conflict"] for item in (await client.get("/api/automation/calendar")).json())
    changed = await interview_event(
        "synthetic-interview-change",
        action="change",
        candidates=[(start + timedelta(days=1)).isoformat()],
        certain=True,
        supersedes_id=event_id,
    )
    assert changed.status_code == 200
    async with SessionFactory() as session:
        assert await session.get(CalendarEvent, UUID(event_id)) is not None


async def test_inv_time_confirm_and_cancel_preserve_evidence_and_queue_one_reply_each(
    client: AsyncClient,
) -> None:
    await configure(client)
    position_id, _ = await seed_evaluation()
    headers, _ = await pair(client)
    outbound = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "calendar-thread-context",
            "event_type": "message_synced",
            "payload": {
                "position_id": str(position_id),
                "external_thread_id": "calendar-thread",
                "external_message_id": "calendar-outbound",
                "recruiter_id": "calendar-recruiter",
                "sender": "user",
                "direction": "outbound",
                "platform_time": datetime.now(UTC).isoformat(),
                "body": "合成日历线程上下文",
            },
        },
    )
    assert outbound.status_code == 200
    start = datetime.now(UTC).replace(microsecond=0) + timedelta(days=3)

    async def calendar_candidate(
        event_id: str,
        action: str,
        candidates: list[str],
        supersedes_id: str | None = None,
    ) -> Any:
        return await client.post(
            "/api/companion/events",
            headers=headers,
            json={
                "event_id": event_id,
                "event_type": "interview_detected",
                "payload": {
                    "position_id": str(position_id),
                    "supersedes_id": supersedes_id,
                    "candidate": {
                        "raw_time_expression": "合成面试安排",
                        "utc_candidates": candidates,
                        "timezone": "Asia/Shanghai",
                        "timezone_certain": True,
                        "meeting_link": "https://meet.example.invalid/calendar",
                        "action": action,
                    },
                },
            },
        )

    created = await calendar_candidate("calendar-create", "create", [start.isoformat()])
    created_id = created.json()["item_id"]
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(AutomationAction.id))) == 0
    confirmed = await client.post(f"/api/automation/calendar/{created_id}/confirm")
    assert confirmed.status_code == 200
    assert confirmed.json()["kind"] == "interview"
    assert confirmed.json()["status"] == "confirmed"
    cancel = await calendar_candidate("calendar-cancel", "cancel", [], created_id)
    cancel_id = cancel.json()["item_id"]
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(AutomationAction.id))) == 1
    cancelled = await client.post(f"/api/automation/calendar/{cancel_id}/confirm")
    assert cancelled.status_code == 200
    assert cancelled.json()["kind"] == "interview_cancel"
    assert cancelled.json()["status"] == "applied"
    async with SessionFactory() as session:
        original = await session.get(CalendarEvent, UUID(created_id))
        request = await session.get(CalendarEvent, UUID(cancel_id))
        assert original is not None and request is not None
        assert original.status == "cancelled"
        assert request.supersedes_id == original.id
        actions = (
            await session.scalars(select(AutomationAction).order_by(AutomationAction.created_at))
        ).all()
        assert [action.kind for action in actions] == [
            "confirm_interview",
            "cancel_interview",
        ]
        assert all(action.position_id == position_id for action in actions)


async def test_inv_isolation_connector_disabled_keeps_core_views_available(
    client: AsyncClient,
) -> None:
    await configure(client)
    await seed_evaluation()
    disabled = await client.post("/api/automation/settings/connector", json={"enabled": False})
    assert disabled.status_code == 200
    for path in (
        "/api/positions",
        "/api/automation/pipeline",
        "/api/automation/conversations",
        "/api/automation/calendar",
    ):
        assert (await client.get(path)).status_code == 200


async def test_inv_fail_closed_incompatible_heartbeat_disables_and_cancels_actions(
    client: AsyncClient,
) -> None:
    _, template_id = await configure(client)
    position_id, job_id = await seed_evaluation()
    queued = await client.post(
        "/api/automation/actions",
        json=outreach_action(template_id=template_id, position_id=position_id, job_id=job_id),
    )
    assert queued.status_code == 201
    headers, device_id = await pair(client)
    heartbeat = await client.post(
        "/api/companion/heartbeat",
        headers=headers,
        json={
            "device_id": device_id,
            "connector_version": "boss-web-v2026.08",
            "connector_state": "incompatible",
            "compatibility_reason": "synthetic_local_override",
        },
    )
    assert heartbeat.status_code == 200
    assert heartbeat.json()["connector_state"] == "incompatible"
    settings = (await client.get("/api/automation/settings")).json()
    assert settings["enabled"] is False
    readiness = (await client.get("/api/companion/readiness", headers=headers)).json()
    assert readiness["configured"] is False
    assert readiness["connector_state"] == "incompatible"
    assert "connector_compatible" in readiness["missing"]
    assert (
        await client.post("/api/automation/settings/connector", json={"enabled": True})
    ).status_code == 409
    async with SessionFactory() as session:
        action = await session.get(AutomationAction, UUID(queued.json()["id"]))
        assert action is not None
        assert action.status == "cancelled"
        assert action.result_code == "connector_incompatible"


async def test_discovery_filters_before_llm_deduplicates_and_versions_jd(
    client: AsyncClient,
) -> None:
    task_id, _ = await configure(client)
    headers, _ = await pair(client)

    async def discovered(event_id: str, jd_text: str, company: str) -> Any:
        return await client.post(
            "/api/companion/events",
            headers=headers,
            json={
                "event_id": event_id,
                "event_type": "job_discovered",
                "payload": {
                    "search_task_id": task_id,
                    "external_id": "synthetic-platform-position",
                    "source_url": "https://www.zhipin.com/job_detail/synthetic.html",
                    "jd_text": jd_text,
                    "title": "后端工程师",
                    "company": company,
                    "location": "上海",
                },
            },
        )

    filtered = await discovered("synthetic-discovery-filter", JD, "禁止公司合成分部")
    assert filtered.json()["status"] == "filtered"
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(EvaluationJob.id))) == 0
    created = await discovered("synthetic-discovery-create", JD, "合成科技")
    assert created.json()["status"] == "created"
    replay_event = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "synthetic-discovery-create",
            "event_type": "job_discovered",
            "payload": {},
        },
    )
    assert replay_event.json()["deduplicated"] is True
    duplicate = await discovered("synthetic-discovery-duplicate", JD, "合成科技")
    assert duplicate.json()["status"] == "duplicate"
    changed = await discovered(
        "synthetic-discovery-version",
        JD + "\n新增要求：熟悉异步任务编排。",
        "合成科技",
    )
    assert changed.json()["status"] == "created"
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(Position.id))) == 1
        assert await session.scalar(select(func.count(EvaluationJob.id))) == 2


@pytest.mark.parametrize(
    ("event_fields", "expected_reason"),
    [
        ({"salary_min": None, "salary_max": None}, "salary_unknown"),
        ({"salary_min": 10000, "salary_max": 20000}, "salary_mismatch"),
        (
            {
                "salary_min": 25000,
                "salary_max": 30000,
                "experience": None,
            },
            "experience_unknown",
        ),
        (
            {
                "salary_min": 25000,
                "salary_max": 30000,
                "experience": "1年",
            },
            "experience_mismatch",
        ),
        (
            {
                "salary_min": 25000,
                "salary_max": 30000,
                "experience": "3-5年",
                "education": None,
            },
            "education_unknown",
        ),
        (
            {
                "salary_min": 25000,
                "salary_max": 30000,
                "experience": "3-5年",
                "education": "大专",
            },
            "education_mismatch",
        ),
    ],
)
async def test_salary_experience_and_education_filters_run_before_llm(
    client: AsyncClient,
    event_fields: dict[str, Any],
    expected_reason: str,
) -> None:
    task_id, _ = await configure(
        client,
        task_overrides={
            "salary_min": 25000,
            "salary_max": 40000,
            "experience": "3-5年",
            "education": "本科",
        },
    )
    headers, _ = await pair(client)
    response = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": f"synthetic-local-filter-{expected_reason}",
            "event_type": "job_discovered",
            "payload": {
                "search_task_id": task_id,
                "external_id": f"synthetic-filter-{expected_reason}",
                "source_url": "https://www.zhipin.com/job_detail/synthetic-filter.html",
                "jd_text": JD,
                "title": "后端工程师",
                "company": "合成科技",
                "location": "上海",
                **event_fields,
            },
        },
    )
    assert response.status_code == 200
    assert response.json()["status"] == "filtered"
    assert response.json()["reason"] == expected_reason
    assert response.json()["deduplicated"] is False
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(EvaluationJob.id))) == 0


async def test_salary_overlap_and_exact_experience_education_create_evaluation(
    client: AsyncClient,
) -> None:
    task_id, _ = await configure(
        client,
        task_overrides={
            "salary_min": 25000,
            "salary_max": 40000,
            "experience": "3-5年",
            "education": "本科",
        },
    )
    headers, _ = await pair(client)
    response = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "synthetic-local-filter-match",
            "event_type": "job_discovered",
            "payload": {
                "search_task_id": task_id,
                "external_id": "synthetic-filter-match",
                "source_url": "https://www.zhipin.com/job_detail/synthetic-match.html",
                "jd_text": JD,
                "title": "后端工程师",
                "company": "合成科技",
                "location": "上海",
                "salary_min": 25000,
                "salary_max": 30000,
                "experience": "3-5年",
                "education": "本科",
            },
        },
    )
    assert response.status_code == 200
    assert response.json()["status"] == "created"
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(EvaluationJob.id))) == 1


async def test_product_action_trace_attachment_approval_and_calendar_agenda(
    client: AsyncClient,
) -> None:
    _, template_id = await configure(client)
    position_id, job_id = await seed_evaluation()
    headers, _ = await pair(client)
    outbound = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "synthetic-product-outbound",
            "event_type": "message_synced",
            "payload": {
                "position_id": str(position_id),
                "external_thread_id": "synthetic-product-thread",
                "external_message_id": "synthetic-product-message",
                "recruiter_id": "synthetic-product-recruiter",
                "recruiter_metadata": {"display_name": "合成招聘者"},
                "sender": "user",
                "direction": "outbound",
                "platform_time": (datetime.now(UTC) - timedelta(hours=1)).isoformat(),
                "body": "你好，我熟悉 Python。",
            },
        },
    )
    assert outbound.status_code == 200
    conversation = (await client.get("/api/automation/conversations")).json()[0]

    attachment = await client.post(
        f"/api/automation/conversations/{conversation['id']}/attachment-approval",
        json={
            "file_path": "C:\\synthetic\\resume-v2.pdf",
            "file_version": "sha256:" + "a" * 64,
        },
    )
    assert attachment.status_code == 201
    assert attachment.json()["kind"] == "send_attachment"
    assert attachment.json()["status"] == "pending"

    outreach = await client.post(
        "/api/automation/actions",
        json=outreach_action(
            template_id=template_id,
            position_id=position_id,
            job_id=job_id,
            target="synthetic-product-thread",
        ),
    )
    assert outreach.status_code == 201
    actions = (await client.get("/api/automation/actions")).json()
    traced = next(item for item in actions if item["id"] == outreach.json()["id"])
    assert traced["evaluation_job_id"] == str(job_id)
    assert traced["template_id"] == template_id
    assert traced["policy_snapshot"]["template_version"] == 1
    assert traced["policy_snapshot"]["daily_provider_request_limit"] == 200
    assert traced["payload"]["outreach"]["message"] == "你好，我熟悉 Python。"

    timeline = (await client.get(f"/api/automation/pipeline/{position_id}/timeline")).json()
    action_event = next(item for item in timeline if item["id"] == outreach.json()["id"])
    assert action_event["evaluation_job_id"] == str(job_id)
    assert action_event["template_version"] == 1
    assert action_event["actual_content"] == "你好，我熟悉 Python。"
    assert action_event["fact_sources"] == ["skills.0.name"]
    assert any(item["type"] == "evaluation" for item in timeline)
    assert any(item["type"] == "approval" for item in timeline)

    agenda = (await client.get("/api/automation/calendar/agenda")).json()
    assert {item["source"] for item in agenda} >= {"follow_up", "user_task"}
    assert any(item["kind"] == "send_attachment" for item in agenda)


@pytest.mark.parametrize("executing", [False, True])
async def test_stop_rework_terminal_run_and_review_before_new_run(
    client: AsyncClient, executing: bool
) -> None:
    from app.automation.service import claim_action, complete_action

    task_id, _ = await configure(client)
    run = (await client.post("/api/automation/runs", json={"search_task_id": task_id})).json()
    async with SessionFactory() as session:
        if executing:
            claimed = await claim_action(session, get_settings(), "stop-test-device")
            assert claimed is not None
        action = await session.scalar(select(AutomationAction))
        assert action is not None
        action_id = action.id
    stopped = await client.post("/api/automation/emergency-stop", json={"stopped": True})
    assert stopped.status_code == 200
    assert stopped.json()["enabled"] is False
    runs = (await client.get("/api/automation/runs")).json()
    assert runs[0]["status"] == ("unknown" if executing else "stopped")
    assert runs[0]["stop_reason"] == "emergency_stop"
    assert runs[0]["finished_at"] is not None
    await client.post("/api/automation/emergency-stop", json={"stopped": True})
    assert (await client.get("/api/automation/runs")).json() == runs
    async with SessionFactory() as session:
        late = await complete_action(
            session,
            get_settings(),
            action_id,
            device_id="stop-test-device",
            status="succeeded",
            result_code="late_success",
            safe_error=None,
        )
        assert late.status == ("unknown" if executing else "cancelled")
    approvals = (await client.get("/api/automation/approvals")).json()
    assert len(approvals) == int(executing)
    if executing:
        assert approvals[0]["kind"] == "unknown_action_result"
        assert approvals[0]["related_action_id"] == str(action_id)
        assert approvals[0]["status"] == "pending"
        assert (
            await client.post("/api/automation/settings/connector", json={"enabled": True})
        ).status_code == 409
        assert (
            await client.post("/api/automation/runs", json={"search_task_id": task_id})
        ).status_code == 409
        reviewed = await client.post(
            f"/api/automation/approvals/{approvals[0]['id']}/decision",
            json={"decision": "approved"},
        )
        assert reviewed.status_code == 200
        await client.post("/api/automation/emergency-stop", json={"stopped": True})
        assert len((await client.get("/api/automation/approvals")).json()) == 1
        async with SessionFactory() as session:
            assert await session.scalar(select(func.count(AutomationAction.id))) == 1
    assert (
        await client.post("/api/automation/settings/connector", json={"enabled": True})
    ).status_code == 200
    fresh = await client.post("/api/automation/runs", json={"search_task_id": task_id})
    assert fresh.status_code == 201
    assert fresh.json()["id"] != run["id"]
    async with SessionFactory() as session:
        old = await session.get(AutomationAction, action_id)
        assert old is not None and old.status == ("unknown" if executing else "cancelled")
        assert await session.scalar(select(func.count(AutomationAction.id))) == 2


@pytest.mark.parametrize("legacy_unknown", [False, True])
async def test_stop_rework_startup_repairs_legacy_without_reopening_review(
    client: AsyncClient,
    legacy_unknown: bool,
) -> None:
    from app.automation.service import recover_expired_actions

    task_id, _ = await configure(client)
    run = (await client.post("/api/automation/runs", json={"search_task_id": task_id})).json()
    async with SessionFactory() as session:
        automation = await session.scalar(select(AutomationSettings))
        assert automation is not None
        automation.enabled = False
        automation.emergency_stopped = True
        action = await session.scalar(select(AutomationAction))
        assert action is not None
        action.status = "unknown" if legacy_unknown else "cancelled"
        action.result_code = "stopped_after_start" if legacy_unknown else "emergency_stop"
        action.finished_at = datetime.now(UTC)
        action_id = action.id
        history = AutomationRun(
            kind="manual",
            search_task_id=UUID(task_id),
            status="completed",
            date_bucket="2026-01-01",
            budget_snapshot={},
            counts={"contacted": 2},
            finished_at=datetime.now(UTC),
        )
        session.add(history)
        await session.commit()
        history_id, history_finished = history.id, history.finished_at
    async with SessionFactory() as session:
        await recover_expired_actions(session, get_settings())
    old_run = next(
        item
        for item in (await client.get("/api/automation/runs")).json()
        if item["id"] == run["id"]
    )
    assert old_run["status"] == ("unknown" if legacy_unknown else "stopped")
    approvals = (await client.get("/api/automation/approvals")).json()
    assert len(approvals) == int(legacy_unknown)
    if legacy_unknown:
        await client.post(
            f"/api/automation/approvals/{approvals[0]['id']}/decision",
            json={"decision": "approved"},
        )
    async with SessionFactory() as session:
        await recover_expired_actions(session, get_settings())
    assert old_run in (await client.get("/api/automation/runs")).json()
    async with SessionFactory() as session:
        if legacy_unknown:
            approval = await session.scalar(select(ApprovalItem))
            assert approval is not None and approval.status == "approved"
            assert approval.related_action_id == action_id
        assert await session.scalar(select(func.count(ApprovalItem.id))) == int(legacy_unknown)
        assert await session.scalar(select(func.count(AutomationAction.id))) == 1
        history = await session.get(AutomationRun, history_id)
        assert history is not None and history.status == "completed"
        assert history.finished_at == history_finished and history.counts == {"contacted": 2}


@pytest.mark.parametrize("operation", ["start", "save", "result", "recover"])
@pytest.mark.parametrize("stop_first", [False, True])
async def test_stop_rework_serializes_concurrent_operations(
    client: AsyncClient, operation: str, stop_first: bool
) -> None:
    from sqlalchemy import text

    from app.automation.schemas import AutomationRunCreate, AutomationSettingsWrite
    from app.automation.service import (
        claim_action,
        complete_action,
        create_run,
        emergency_stop,
        recover_expired_actions,
        update_settings,
    )

    task_id, _ = await configure(client)
    action_id = None
    if operation in {"result", "recover"}:
        await client.post("/api/automation/runs", json={"search_task_id": task_id})
        async with SessionFactory() as session:
            claimed = await claim_action(session, get_settings(), "race-device")
            assert claimed is not None
            action_id = claimed.id
            if operation == "recover":
                action = await session.get(AutomationAction, action_id)
                assert action is not None
                action.lease_expires_at = datetime.now(UTC) - timedelta(seconds=60)
                await session.commit()

    async def change(session: Any) -> None:
        if operation == "start":
            await create_run(
                session, get_settings(), AutomationRunCreate(search_task_id=UUID(task_id))
            )
        elif operation == "save":
            await update_settings(
                session,
                get_settings(),
                AutomationSettingsWrite(**automation_settings_payload(daily_contact_limit=7)),
            )
        elif operation == "result":
            assert action_id is not None
            await complete_action(
                session,
                get_settings(),
                action_id,
                device_id="race-device",
                status="succeeded",
                result_code="visible_success",
                safe_error=None,
            )
        else:
            await recover_expired_actions(session, get_settings())

    async with SessionFactory() as first, SessionFactory() as second:
        # Hold the same row first and prove the other transaction actually waits in PG.
        await first.scalar(select(AutomationSettings).with_for_update())
        waiting = asyncio.create_task(
            change(second) if stop_first else emergency_stop(second, get_settings(), True)
        )
        try:
            if first.bind.dialect.name == "sqlite":
                # First owns BEGIN IMMEDIATE; a second connection cannot finish
                # until it is released. PG's observer would itself contend here.
                await asyncio.sleep(0.05)
                assert not waiting.done(), "competing SQLite transaction did not wait"
            else:
                async with SessionFactory() as observer:
                    for _ in range(100):
                        await observer.execute(text("SELECT pg_stat_clear_snapshot()"))
                        blocked = await observer.scalar(
                            text(
                                "SELECT count(*) FROM pg_stat_activity "
                                "WHERE datname=current_database() AND wait_event_type='Lock' "
                                "AND cardinality(pg_blocking_pids(pid)) > 0"
                            )
                        )
                        if blocked:
                            break
                        await asyncio.sleep(0.01)
                    assert blocked, "competing operation never reached the row lock"
            if stop_first:
                await emergency_stop(first, get_settings(), True)
            else:
                await change(first)
            if operation == "start" and stop_first:
                with pytest.raises(AppError) as rejected:
                    await waiting
                assert rejected.value.code == "automation_disabled"
            else:
                await waiting
        finally:
            if not waiting.done():
                waiting.cancel()
                await asyncio.gather(waiting, return_exceptions=True)
    async with SessionFactory() as session:
        automation = await session.scalar(select(AutomationSettings))
        assert automation is not None and automation.emergency_stopped and not automation.enabled
        assert (
            await session.scalar(
                select(func.count(AutomationRun.id)).where(
                    AutomationRun.status.in_(("planned", "running"))
                )
            )
            == 0
        )
        if operation == "save":
            assert automation.daily_contact_limit == 7
        if action_id is not None:
            action = await session.get(AutomationAction, action_id)
            assert action is not None
            expected = "succeeded" if operation == "result" and not stop_first else "unknown"
            assert action.status == expected
            assert await session.scalar(
                select(func.count(ApprovalItem.id)).where(
                    ApprovalItem.related_action_id == action_id
                )
            ) == int(expected == "unknown")


async def test_stop_rework_unconfigured_stop_does_not_require_encryption_key(
    client: AsyncClient,
) -> None:
    from app.automation.service import emergency_stop

    del client
    settings = get_settings().model_copy(update={"automation_master_key": None})
    async with SessionFactory() as session:
        stopped = await emergency_stop(session, settings, True)
        assert stopped.emergency_stopped and not stopped.enabled
