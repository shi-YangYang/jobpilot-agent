from datetime import datetime, timezone
from uuid import UUID
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from app.models import Position
from app.core.database import SessionFactory
from app.position.stages import classification, STAGES


def test_legacy_classification():
    for stage, values in STAGES.items():
        for value in values:
            assert classification(value) == ("applications", stage)
    assert classification("planned") == ("favorites", None)
    assert classification("closed") == ("archived", None)
    assert classification("future_unknown") == ("unknown", None)


@pytest.mark.anyio
async def test_group_pagination_archive_restore_and_partial_patch(client: AsyncClient):
    values = [
        "saved",
        "planned",
        "applied",
        "chatting",
        "interviewing",
        "offered",
        "offer",
        "onboarding",
        "hired",
        "rejected",
        "withdrawn",
        "closed",
        "future_unknown",
    ]
    async with SessionFactory() as session:
        rows = [
            Position(
                jd_text="合成岗位描述",
                title="测试岗位",
                company="合成公司",
                application_status=value,
            )
            for value in values
        ]
        session.add_all(rows)
        await session.commit()
        ids = {row.application_status: str(row.id) for row in rows}
    for scope, total in [("favorites", 2), ("applications", 8), ("archived", 2), ("unknown", 1)]:
        response = await client.get("/api/positions", params={"scope": scope, "page_size": 1})
        assert response.status_code == 200, response.text
        assert response.json()["total"] == total
        assert len(response.json()["items"]) == 1
    offers = await client.get("/api/positions", params={"stage": "offered"})
    assert offers.json()["total"] == 4
    target = ids["chatting"]
    contact = "2026-01-02T03:04:05Z"
    await client.patch(f"/api/positions/{target}/tracking", json={"last_contact_at": contact})
    await client.patch(f"/api/positions/{target}/tracking", json={"next_action": "只改备注"})
    detail = (await client.get(f"/api/positions/{target}")).json()
    assert detail["application_status"] == "chatting"
    assert detail["last_contact_at"].startswith("2026-01-02T03:04:05")
    before = (await client.get("/api/automation/stats")).json()["metrics"]
    for value in ["chatting", "offered", "future_unknown"]:
        archived = await client.post(f"/api/positions/{ids[value]}/archive")
        assert archived.json()["archived_from_status"] == value
        assert archived.json()["application_status"] == "withdrawn"
    after = (await client.get("/api/automation/stats")).json()["metrics"]
    assert before["applications"] == after["applications"] == 8
    assert before["outcomes"] == after["outcomes"] == 4
    for value in ["chatting", "offered", "future_unknown"]:
        restored = await client.post(f"/api/positions/{ids[value]}/restore", json={})
        assert restored.json()["application_status"] == value
    assert (
        await client.post(f"/api/positions/{ids['closed']}/restore", json={})
    ).status_code == 422
    assert (
        await client.post(f"/api/positions/{ids['closed']}/restore", json={"restore_to": "saved"})
    ).json()["list_scope"] == "favorites"


@pytest.mark.anyio
async def test_attachment_selection_zero_send_and_changed_target(client: AsyncClient):
    from test_automation_invariants import configure, pair, seed_evaluation
    from app.models import AutomationAction, Conversation
    from app.automation.service import claim_action
    from app.core.config import get_settings
    from sqlalchemy import func

    await configure(client)
    position_id, _ = await seed_evaluation()
    headers, _ = await pair(client)
    response = await client.post(
        "/api/companion/events",
        headers=headers,
        json={
            "event_id": "spec005-conversation",
            "event_type": "message_synced",
            "payload": {
                "position_id": str(position_id),
                "external_thread_id": "synthetic-spec005-thread",
                "external_message_id": "synthetic-spec005-message",
                "recruiter_id": "synthetic-recruiter",
                "recruiter_metadata": {"display_name": "合成招聘者"},
                "sender": "user",
                "direction": "outbound",
                "platform_time": datetime.now(timezone.utc).isoformat(),
                "body": "合成消息",
            },
        },
    )
    assert response.status_code == 200, response.text
    conversation = (await client.get("/api/automation/conversations")).json()[0]
    path = f"/api/automation/conversations/{conversation['id']}/attachment-approval"
    payload = {"file_path": "/synthetic/file.pdf", "file_version": "sha256:" + "a" * 64}
    first = await client.post(path, json=payload)
    assert first.status_code == 201, first.text
    assert "file.pdf" in first.json()["summary"]
    async with SessionFactory() as session:
        assert await session.scalar(select(func.count(AutomationAction.id))) == 0
    second = await client.post(path, json={**payload, "file_version": "sha256:" + "b" * 64})
    old = await client.post(
        f"/api/automation/approvals/{first.json()['id']}/decision", json={"decision": "approved"}
    )
    assert old.json()["status"] == "rejected"
    async with SessionFactory() as session:
        conversation_row = await session.get(Conversation, UUID(conversation["id"]))
        conversation_row.status = "closed"
        await session.commit()
    changed = await client.post(
        f"/api/automation/approvals/{second.json()['id']}/decision", json={"decision": "approved"}
    )
    assert changed.status_code == 409, changed.text
    async with SessionFactory() as session:
        conversation_row = await session.get(Conversation, UUID(conversation["id"]))
        conversation_row.status = "active"
        await session.commit()
    approved = await client.post(
        f"/api/automation/approvals/{second.json()['id']}/decision", json={"decision": "approved"}
    )
    assert approved.status_code == 200, approved.text
    async with SessionFactory() as session:
        action = await session.scalar(select(AutomationAction))
        assert action is not None and action.status == "planned"
        conversation_row = await session.get(Conversation, UUID(conversation["id"]))
        conversation_row.recruiter_digest = "c" * 64
        await session.commit()
        assert (
            await claim_action(session, get_settings(), "synthetic-device", action_id=action.id)
            is None
        )
        await session.refresh(action)
        assert action.status == "cancelled"


@pytest.mark.anyio
async def test_unknown_never_becomes_write_or_automation_permission(client: AsyncClient):
    from test_automation_invariants import configure
    from app.automation.schemas import ActionRequest
    from app.automation.service import queue_action
    from app.core.config import get_settings
    from app.core.errors import AppError
    from sqlalchemy.exc import IntegrityError

    await configure(client)
    async with SessionFactory() as session:
        row = Position(
            jd_text="合成", title="测试", company="合成公司", application_status="future_unknown"
        )
        session.add(row)
        await session.commit()
        position_id = row.id
        with pytest.raises(AppError):
            await queue_action(
                session,
                get_settings(),
                ActionRequest(
                    kind="send_reply",
                    position_id=position_id,
                    target_external_id="synthetic",
                    trigger_source="test",
                    logical_period="test",
                ),
            )
    for value in ["future_unknown", "", "   "]:
        assert (
            await client.patch(
                f"/api/positions/{position_id}/tracking", json={"application_status": value}
            )
        ).status_code == 422
    async with SessionFactory() as session:
        session.add(Position(jd_text="合成", application_status="   "))
        with pytest.raises(IntegrityError):
            await session.commit()
        await session.rollback()
