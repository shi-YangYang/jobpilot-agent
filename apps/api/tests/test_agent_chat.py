import asyncio
import json
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, text

from app.core.database import SessionFactory
from app.models import AgentGoal, AgentMessage, AgentOperation, SearchTask
from test_goal_agent import ControlledProvider, worker, read, SCOPE

pytestmark = pytest.mark.anyio


async def conversation(client):
    r = await client.post("/api/goals/conversations")
    assert r.status_code == 200, r.text
    return r.json()["id"]


async def send(client, gid, body, **extra):
    return await client.post(
        f"/api/goals/{gid}/messages", json={"request_id": str(uuid4()), "text": body, **extra}
    )


async def test_chat_multiturn_idempotency_storage_and_results(client):
    provider = ControlledProvider(
        [
            {"action": "answer", "summary": "请说明城市"},
            {"action": "answer", "summary": "已记录城市"},
            {"action": "answer", "turn_intent": "results", "summary": "尚无岗位记录"},
        ]
    )
    runner = await worker(provider)
    gid = await conversation(client)
    other = await conversation(client)
    assert (await read(client, other))["status"] == "paused"
    body = {"request_id": str(uuid4()), "text": "想找合成隐私条件 Python 岗位"}
    responses = await asyncio.gather(
        *[client.post(f"/api/goals/{gid}/messages", json=body) for _ in range(2)]
    )
    assert [r.status_code for r in responses] == [200, 200]
    await runner.tick()
    assert (await send(client, gid, "上海")).status_code == 200
    await runner.tick()
    await client.post(f"/api/goals/{gid}/command", json={"command": "pause"})
    assert (await send(client, gid, "当前有哪些成果？", intent="progress")).status_code == 200
    await runner.tick()
    assert len(provider.payloads) == 3
    history = (await client.get(f"/api/goals/{gid}/messages")).json()
    assert [m["sequence"] for m in history] == list(range(1, 7))
    assert [m["role"] for m in history] == ["user", "assistant"] * 3
    assert provider.payloads[1]["conversation"][0]["text"] == body["text"]
    assert (await read(client, gid))["search_authorized"] is False
    assert (await client.get(f"/api/goals/{other}/messages")).json() == []
    async with SessionFactory() as session:
        assert await session.scalar(select(SearchTask)) is None
        raw = (await session.execute(text("SELECT body FROM agent_messages"))).scalars().all()
        assert body["text"] in raw
        goal_raw = (
            await session.execute(
                text("SELECT text, title, summary, feedback FROM agent_goals WHERE id=:id"),
                {"id": UUID(gid).hex},
            )
        ).one()
        assert "合成隐私" in json.dumps(list(goal_raw), ensure_ascii=False)
        assert len((await session.scalars(select(AgentOperation))).all()) == 3
    await client.delete(f"/api/goals/{gid}/messages/{history[0]['id']}/context")
    provider.decisions.append({"action": "answer", "summary": "重新开始"})
    await send(client, gid, "新的合成条件")
    await runner.tick()
    assert all("合成隐私" not in m["text"] for m in provider.payloads[-1]["conversation"])
    assert all(
        not m["context_valid"] for m in (await client.get(f"/api/goals/{gid}/messages")).json()[:6]
    )


async def test_chat_busy_pause_late_reply_and_cross_goal(client):
    started, release = asyncio.Event(), asyncio.Event()

    async def slow(_):
        started.set()
        await release.wait()
        return {"action": "answer", "summary": "迟到回复"}

    runner = await worker(ControlledProvider([slow]))
    gid = await conversation(client)
    await send(client, gid, "合成目标")
    task = asyncio.create_task(runner.tick())
    await started.wait()
    assert (await send(client, gid, "重复轮次")).status_code == 409
    second = await conversation(client)
    assert (await send(client, second, "另一会话")).status_code == 409
    await client.post(f"/api/goals/{gid}/command", json={"command": "pause"})
    release.set()
    await task
    assert len((await client.get(f"/api/goals/{gid}/messages")).json()) == 1
    assert (await client.patch(f"/api/goals/{gid}/title", json={"title": "保留标题"})).json()[
        "title"
    ] == "保留标题"
    assert (await client.delete(f"/api/goals/{gid}")).status_code == 204
    async with SessionFactory() as session:
        assert await session.scalar(select(AgentMessage)) is None
        assert await session.get(AgentGoal, UUID(second)) is not None


async def test_chat_readonly_cannot_execute_and_analysis_object(client):
    runner = await worker(
        ControlledProvider(
            [{"action": "search", "scope": SCOPE, "summary": "不应搜索", "turn_intent": "results"}]
        )
    )
    gid = await conversation(client)
    assert (
        await send(client, gid, "分析岗位", intent="analyze", position_id=str(uuid4()))
    ).status_code == 404
    await send(client, gid, "看看进展", intent="progress")
    await runner.tick()
    async with SessionFactory() as session:
        assert await session.scalar(select(SearchTask)) is None
    assert (await read(client, gid))["status"] == "waiting_user"


async def test_upgrade_existing_goal_preserves_identity_and_history_absence(tmp_path):
    import sqlite3
    from pathlib import Path
    from alembic import command
    from alembic.config import Config
    from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
    from app.core.sqlite_migrations import upgrade_database

    import base64

    plain_goal = 'encrypted-goal:{"encrypted_goal_v1":true}'
    envelope = {
        "encrypted_goal_v1": True,
        "record_id": str(uuid4()),
        "key_version": 1,
        "nonce": base64.b64encode(bytes(12)).decode(),
        "ciphertext": base64.b64encode(bytes(34)).decode(),
    }
    sealed_text = "encrypted-goal:" + json.dumps(envelope)
    source = tmp_path / "old-goals.sqlite"
    config = Config()
    config.set_main_option(
        "script_location", str(Path(__file__).resolve().parents[1] / "migrations_sqlite")
    )
    config.set_main_option("sqlalchemy.url", "sqlite:///" + str(source))
    command.upgrade(config, "sqlite_0002")
    gid = uuid4()
    with sqlite3.connect(source) as connection:
        connection.execute(
            "INSERT INTO agent_goals VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                gid.hex,
                None,
                plain_goal,
                "paused",
                3,
                2,
                0,
                '{"encrypted_goal_v1": true, "note": "ordinary JSON"}',
                '[{"id":"old-feedback","text":"旧合成反馈"}]',
                "[]",
                "[]",
                0,
                "旧摘要",
                None,
                None,
                "2026-11-17 00:00:00",
            ),
        )
    command.upgrade(config, "sqlite_0003")
    old_cipher_goal = uuid4().hex
    with sqlite3.connect(source) as connection:
        connection.execute(
            "INSERT INTO agent_goals SELECT ?, active_slot, ?, status, version, sequence,"
            "rounds, plan, feedback, observations, position_ids, search_authorized, summary,"
            "waiting_reason, pending_ref, created_at, title, message_sequence, chat_enabled "
            "FROM agent_goals WHERE id = ?",
            (old_cipher_goal, sealed_text, gid.hex),
        )
        connection.execute(
            "INSERT INTO agent_messages VALUES (?, ?, 1, 'old', 'user', ?, NULL, NULL, 1, CURRENT_TIMESTAMP)",
            (uuid4().hex, old_cipher_goal, sealed_text),
        )
    upgrade_database(source)
    with sqlite3.connect(source) as connection:
        assert connection.execute("SELECT id FROM agent_goals").fetchall() == [(gid.hex,)]
        assert connection.execute("SELECT count(*) FROM agent_messages").fetchone() == (0,)
        assert connection.execute("PRAGMA foreign_key_check").fetchall() == []
    engine = create_async_engine("sqlite+aiosqlite:///" + str(source))
    async with async_sessionmaker(engine)() as session:
        goal = await session.get(AgentGoal, gid)
        assert goal.text == plain_goal and goal.feedback[0]["text"] == "旧合成反馈"
        assert goal.version == 3 and goal.status == "paused"
        assert goal.message_sequence == 0
        assert await session.scalar(select(AgentMessage)) is None
        goal.title = "新的合成会话标题"
        await session.commit()
    await engine.dispose()
    with sqlite3.connect(source) as connection:
        assert (
            connection.execute("SELECT title FROM agent_goals")
            .fetchone()[0]
             == "新的合成会话标题"
        )


async def test_result_turn_cannot_upgrade_itself_to_execution(client):
    runner = await worker(
        ControlledProvider(
            [
                {"action": "read_progress", "turn_intent": "results", "summary": "读取进展"},
                {
                    "action": "search",
                    "turn_intent": "execute",
                    "scope": SCOPE,
                    "summary": "不应执行",
                },
            ]
        )
    )
    gid = await conversation(client)
    async with SessionFactory() as session:
        goal = await session.get(AgentGoal, UUID(gid))
        goal.plan = {"scope": SCOPE}
        goal.search_authorized = True
        await session.commit()
    await send(client, gid, "解释目前成果")
    await runner.tick()
    await runner.tick()
    async with SessionFactory() as session:
        assert await session.scalar(select(SearchTask)) is None
    assert (await read(client, gid))["status"] == "waiting_user"


async def test_acceptance_forget_legacy_conditions_excludes_all_old_sources(client):
    """The UI promises that earlier conditions no longer enter future replies."""
    provider = ControlledProvider([
        {"action": "answer", "summary": "继续讨论"},
        {"action": "answer", "summary": "从新条件开始"},
    ])
    runner = await worker(provider)
    old_text = "合成验收旧目标：只考虑杭州嵌入式"
    old_feedback = "合成验收旧反馈：排除夜班"
    gid = (await client.post("/api/goals", json={"text": old_text})).json()["id"]
    await client.post(f"/api/goals/{gid}/command", json={"command": "pause"})
    await client.post(f"/api/goals/{gid}/feedback", json={"text": old_feedback})
    await send(client, gid, "先聊一下之前的条件")
    await runner.tick()
    history = (await client.get(f"/api/goals/{gid}/messages")).json()
    response = await client.delete(f"/api/goals/{gid}/messages/{history[0]['id']}/context")
    assert response.status_code == 200
    assert not response.json()["search_authorized"] and response.json()["plan"] == {}
    await send(client, gid, "重新开始：我想讨论深圳岗位")
    await runner.tick()
    payload = json.dumps(provider.payloads[-1], ensure_ascii=False)
    assert old_text not in payload and old_feedback not in payload, payload


@pytest.mark.parametrize("action,turn_intent", [("search", "execute"), ("propose_plan", "results"), ("propose_plan", "change"), ("answer", "change"), ("complete", "execute")])
async def test_acceptance_explicit_progress_cannot_mutate_plan_or_search(client, action, turn_intent):
    provider = ControlledProvider([
        {"action": "propose_plan", "scope": SCOPE, "summary": "原计划"},
        {"action": "answer", "summary": "原计划已确认"},
        {"action": action, "turn_intent": turn_intent, "scope": SCOPE, "summary": "模型偏离只读请求"},
    ])
    runner = await worker(provider)
    gid = await conversation(client)
    await send(client, gid, "找上海 Python 岗位")
    await runner.tick()
    await runner.tick()
    original_plan = (await read(client, gid))["plan"]
    await send(client, gid, "仅查看已有进展，不要搜索，也不要重新制定计划", intent="progress")
    await runner.tick()
    state = await read(client, gid)
    async with SessionFactory() as session:
        searches = list((await session.scalars(select(SearchTask))).all())
    assert not searches and not state["search_authorized"] and state["plan"] == original_plan, {
        "search_count": len(searches), "goal": state,
    }


async def test_acceptance_forget_during_model_discards_late_reply_and_conflicting_retry(client):
    started, release = asyncio.Event(), asyncio.Event()
    async def slow(_):
        started.set()
        await release.wait()
        return {"action": "propose_plan", "scope": SCOPE, "summary": "不可恢复的迟到计划"}
    provider = ControlledProvider([slow, {"action": "answer", "summary": "新会话独立回答"}])
    runner = await worker(provider)
    gid = await conversation(client)
    body = {"request_id": str(uuid4()), "text": "合成验收敏感条件甲"}
    assert (await client.post(f"/api/goals/{gid}/messages", json=body)).status_code == 200
    task = asyncio.create_task(runner.tick())
    await asyncio.wait_for(started.wait(), 5)
    history = (await client.get(f"/api/goals/{gid}/messages")).json()
    await client.delete(f"/api/goals/{gid}/messages/{history[0]['id']}/context")
    release.set()
    await task
    assert len((await client.get(f"/api/goals/{gid}/messages")).json()) == 1
    assert (await read(client, gid))["plan"] == {}
    conflict = await client.post(f"/api/goals/{gid}/messages", json={**body, "text": "另一条消息"})
    assert conflict.status_code == 409
    other = await conversation(client)
    await send(client, other, "独立会话条件乙")
    await runner.tick()
    assert "合成验收敏感条件甲" not in json.dumps(provider.payloads[-1], ensure_ascii=False)
    async with SessionFactory() as session:
        assert len((await session.scalars(select(AgentOperation))).all()) == 2
        raw = (await session.execute(text("SELECT body FROM agent_messages"))).scalars().all()
        assert all(not value.startswith("encrypted-goal:") for value in raw)


async def test_acceptance_existing_position_analysis_uses_owned_evaluation(client):
    from app.models import Position, EvaluationJob
    from test_api_integration import PROFILE, JD, wait_for_terminal
    provider = ControlledProvider([])
    runner = await worker(provider)
    await client.put('/api/profile', json=PROFILE)
    async with SessionFactory() as session:
        position = Position(jd_text=JD, title='合成分析岗位')
        session.add(position)
        await session.commit()
        pid = str(position.id)
    provider.decisions.extend([
        {"action": "propose_plan", "position_id": pid, "summary": "仅评估合成岗位"},
        {"action": "evaluate", "turn_intent": "execute", "position_id": pid, "summary": "按确认范围评估"},
    ])
    gid = await conversation(client)
    assert (await send(client, gid, "分析这份已有岗位", intent='analyze', position_id=pid)).status_code == 200
    await runner.tick()
    state = await read(client, gid)
    assert state['status'] == 'ready' and not state['search_authorized']
    await runner.tick()
    async with SessionFactory() as session:
        job = await session.scalar(select(EvaluationJob))
        assert job.agent_goal_id == UUID(gid) and job.position_id == UUID(pid)
        assert await session.scalar(select(SearchTask)) is None
        jid = str(job.id)
    assert (await wait_for_terminal(client, jid))['status'] == 'succeeded'
    assert (await client.delete(f'/api/goals/{gid}')).status_code == 204
    async with SessionFactory() as session:
        assert await session.get(Position, UUID(pid)) is not None
        assert await session.get(EvaluationJob, UUID(jid)) is not None


async def test_rework_forget_archives_legacy_and_accepts_only_new_conditions(client):
    provider = ControlledProvider([{"action": "answer", "summary": "新条件"}])
    runner = await worker(provider)
    gid = (await client.post('/api/goals', json={'text': '合成旧目标北京硬件'})).json()['id']
    await client.post(f'/api/goals/{gid}/command', json={'command': 'pause'})
    await client.post(f'/api/goals/{gid}/feedback', json={'text': '合成旧反馈排除出差'})
    await send(client, gid, '准备忘记旧条件')
    history = (await client.get(f'/api/goals/{gid}/messages')).json()
    await client.delete(f"/api/goals/{gid}/messages/{history[0]['id']}/context")
    state = await read(client, gid)
    assert state['text'] == ''
    assert state['feedback'][0]['text'] == '合成旧反馈排除出差'
    assert state['feedback'][0]['context_valid'] is False
    archived = (await client.get(f'/api/goals/{gid}/messages')).json()[-1]
    assert archived['role'] == 'history' and archived['body'] == '合成旧目标北京硬件'
    assert not archived['context_valid']
    await client.put(f'/api/goals/{gid}', json={'text': '合成新目标广州后端'})
    await client.post(f'/api/goals/{gid}/feedback', json={'text': '合成新反馈接受出差'})
    await send(client, gid, '解释新条件')
    await runner.tick()
    payload = json.dumps(provider.payloads[-1], ensure_ascii=False)
    assert '合成旧' not in payload
    assert '合成新目标广州后端' in payload and '合成新反馈接受出差' in payload


@pytest.mark.parametrize('intent', ['progress', None])
@pytest.mark.parametrize('action', ['search', 'propose_plan', 'answer', 'suggest_contact', 'complete'])
async def test_rework_readonly_turn_stays_readonly_after_read_and_rejected_change(client, intent, action):
    provider = ControlledProvider([
        {'action': 'read_progress', 'turn_intent': 'execute', 'summary': '先读现状'},
        {'action': action, 'turn_intent': 'change', 'scope': SCOPE, 'summary': '试图升级或重置计划'},
    ])
    runner = await worker(provider)
    gid = await conversation(client)
    async with SessionFactory() as session:
        g = await session.get(AgentGoal, UUID(gid))
        g.plan = {'scope': SCOPE}
        g.search_authorized = True
        await session.commit()
    await send(client, gid, '解释已有进展', intent=intent)
    await runner.tick()
    await runner.tick()
    state = await read(client, gid)
    assert state['search_authorized'] and state['plan'] == {'scope': SCOPE}
    assert state['status'] == 'waiting_user'
    async with SessionFactory() as session:
        assert await session.scalar(select(SearchTask)) is None


async def test_rework_changed_conditions_revoke_plan_even_if_execution_is_rejected(client):
    runner = await worker(ControlledProvider([
        {'action': 'search', 'turn_intent': 'change', 'scope': SCOPE, 'summary': '修改条件但未确认新计划'},
    ]))
    gid = await conversation(client)
    async with SessionFactory() as session:
        g = await session.get(AgentGoal, UUID(gid))
        g.plan, g.search_authorized = {'scope': SCOPE}, True
        await session.commit()
    await send(client, gid, '修改硬条件', intent='conditions')
    await runner.tick()
    state = await read(client, gid)
    assert state['plan'] == {} and not state['search_authorized']
    async with SessionFactory() as session:
        assert await session.scalar(select(SearchTask)) is None


async def test_acceptance2_repeat_forget_scrubs_derived_sources_and_archives_once(client):
    from datetime import datetime, UTC
    provider = ControlledProvider([
        {'action': 'answer', 'summary': '合成历史回复含厦门图形约束'},
        {'action': 'answer', 'summary': '只使用最新条件'},
    ])
    runner = await worker(provider)
    secret = '合成旧条件厦门图形拒绝周末'
    gid = (await client.post('/api/goals', json={'text': secret})).json()['id']
    await client.post(f'/api/goals/{gid}/command', json={'command': 'pause'})
    await client.post(f'/api/goals/{gid}/feedback', json={'text': secret + '反馈'})
    await send(client, gid, '继续说明合成条件')
    await runner.tick()
    history = (await client.get(f'/api/goals/{gid}/messages')).json()
    started = datetime.now(UTC).replace(tzinfo=None)
    for _ in range(2):
        response = await client.delete(f"/api/goals/{gid}/messages/{history[0]['id']}/context")
        assert response.status_code == 200
    archived = (await client.get(f'/api/goals/{gid}/messages')).json()
    events = [m for m in archived if m['role'] == 'history']
    assert len(events) == 1 and events[0]['body'] == secret
    assert datetime.fromisoformat(events[0]['created_at']).replace(tzinfo=None) >= started
    assert all(not m['context_valid'] for m in archived)
    async with SessionFactory() as session:
        g = await session.get(AgentGoal, UUID(gid))
        assert g.observations == [] and g.plan == {} and g.text == ''
        assert all(op.request == {} for op in (await session.scalars(select(AgentOperation))).all())
        raw = (await session.execute(text('SELECT body FROM agent_messages'))).scalars().all()
        assert secret in raw
    await client.post(f'/api/goals/{gid}/feedback', json={'text': '合成新条件成都测试'})
    await send(client, gid, '仅解释新的求职想法')
    await runner.tick()
    payload = json.dumps(provider.payloads[-1], ensure_ascii=False)
    assert '厦门' not in payload and '图形' not in payload
    assert '合成新条件成都测试' in payload


@pytest.mark.parametrize('intent', [None, 'progress'])
@pytest.mark.parametrize('action', ['evaluate', 'suggest_reply', 'propose_plan'])
async def test_acceptance2_read_activity_cannot_upgrade_or_replace_approved_plan(client, intent, action):
    from app.models import EvaluationJob, ApprovalItem, AutomationAction, Position
    scope = {'keywords': ['合成 Rust'], 'city': '成都', 'excluded_companies': []}
    pid = uuid4()
    provider = ControlledProvider([
        {'action': 'read_activity', 'turn_intent': 'discuss', 'summary': '查看已有记录', 'position_id': pid},
        {'action': action, 'turn_intent': 'execute', 'scope': scope, 'summary': '试图升级任务', 'position_id': pid},
    ])
    runner = await worker(provider)
    gid = await conversation(client)
    async with SessionFactory() as session:
        g = await session.get(AgentGoal, UUID(gid))
        session.add(Position(id=pid, jd_text='合成 Rust 职位', title='合成岗位'))
        g.position_ids = [str(pid)]
        g.plan, g.search_authorized = {'scope': scope}, True
        await session.commit()
    await send(client, gid, '解释已有沟通记录', intent=intent)
    await runner.tick()
    await runner.tick()
    state = await read(client, gid)
    assert state['plan'] == {'scope': scope} and state['search_authorized']
    assert state['status'] == 'waiting_user' and '仅查看已有信息' in state['waiting_reason']
    assert [o['action'] for o in state['observations']] == ['read_activity']
    async with SessionFactory() as session:
        for model in (SearchTask, EvaluationJob, ApprovalItem, AutomationAction):
            assert await session.scalar(select(model)) is None


@pytest.mark.parametrize(("message", "city", "expected"), [
    ("给我列出上海的 SRE 职位", "上海", True),
    ("帮我找上海的 SRE 岗位，不用评估", "上海", True),
    ("之前说上海，这次帮我找北京的 SRE 岗位", "上海", False),
    ("刚才搜到了哪些上海的 SRE 岗位？", "上海", False),
    ("不要搜索上海的 SRE 岗位", "上海", False),
    ("如何找上海的 SRE 岗位？", "上海", False),
    ("把偏好改成上海的 SRE 岗位", "上海", False),
    ("帮我找上海的工作", "上海", False),
    ("上海 SRE 岗位好找吗？", "上海", False),
    ("帮我找上海 SRE 岗位。算了，先不要执行。", "上海", False),
    ("取消搜索上海的 SRE 岗位", "上海", False),
    ("能帮我找上海 SRE 岗位吗？", "上海", True),
])
async def test_direct_request_controls_search_even_when_model_requests_execution(
    client, message, city, expected
):
    from app.models import AutomationAction, EvaluationJob
    decision = {"action": "search", "scope": {"keywords":["SRE"],"city":city},
                "turn_intent":"execute","summary":"尝试搜索"}
    runner = await worker(ControlledProvider([decision]))
    gid = await conversation(client)
    response = await send(client, gid, message)
    assert response.status_code == 200
    await runner.tick()
    async with SessionFactory() as session:
        actions = (await session.scalars(select(AutomationAction))).all()
        assert [a.kind for a in actions] == (["open_search"] if expected else [])
        assert await session.scalar(select(EvaluationJob)) is None


@pytest.mark.parametrize("local", [True, False])
async def test_search_task_uses_the_user_salary_and_exclusions(client, local):
    from app.providers.fake import FakeProvider
    # The provider uses the city the user explicitly excluded and omits both filters.
    proposed = {"action": "search", "scope": {"keywords": ["后端"], "city": "北京"},
                "turn_intent": "execute", "summary": "搜索岗位"}
    runner = await worker(FakeProvider() if local else ControlledProvider([proposed]))
    gid = await conversation(client)
    await send(client, gid, "找上海后端岗位，薪资 25–35K，不考虑北京，不考虑外包")
    await runner.tick()
    async with SessionFactory() as session:
        task = await session.scalar(select(SearchTask))
        assert (task.city, task.salary_min, task.salary_max, task.excluded_companies) == (
            "上海", 25000, 35000, ["外包"]
        )


async def test_mixed_search_keyword_requires_evidence_for_all_parts(client):
    proposed = {"action": "search", "scope": {"keywords": ["后端 销售"], "city": "上海"},
                "turn_intent": "execute", "summary": "搜索岗位"}
    runner = await worker(ControlledProvider([proposed]))
    gid = await conversation(client)
    await send(client, gid, "找上海后端岗位")
    await runner.tick()
    async with SessionFactory() as session:
        assert await session.scalar(select(SearchTask)) is None


async def test_clarification_runs_once_without_confirmation(client):
    from app.models import AutomationAction
    from app.providers.fake import FakeProvider
    runner = await worker(FakeProvider())
    gid = await conversation(client)
    await send(client, gid, "帮我找 SRE 岗位")
    await runner.tick()
    assert (await read(client, gid))['status'] == 'waiting_user'
    body = {"request_id": str(uuid4()), "text":"上海，最好浦东"}
    url = f"/api/goals/{gid}/messages"
    assert (await client.post(url, json=body)).status_code == 200
    await runner.tick()
    assert (await client.post(url, json=body)).status_code == 200
    await runner.tick()
    async with SessionFactory() as session:
        actions = (await session.scalars(select(AutomationAction))).all()
        task = await session.scalar(select(SearchTask))
        assert task.city == "上海" and task.keywords == ["SRE"]
        assert [a.kind for a in actions] == ["open_search"]

async def test_legacy_plan_prompt_only_changed_for_its_recorded_operation(client):
    from app.agent.chat import append_message
    gid = await conversation(client)
    label = "在上海寻找Python岗位，请确认范围。"
    async with SessionFactory() as session:
        goal = await session.get(AgentGoal, UUID(gid))
        op = AgentOperation(goal_id=goal.id, version=1, sequence=1, action="propose_plan",
                            request={"scope": SCOPE}, status="done")
        session.add(op)
        await session.flush()
        await append_message(session, goal, key=f"operation:{op.id}", role="assistant", body=label)
        await append_message(session, goal, key=str(uuid4()), role="user", body=label)
        await session.commit()
    result = (await client.get(f"/api/goals/{gid}/messages")).json()
    assert [m["body"] for m in result] == ["在上海寻找Python岗位。", label]
    async with SessionFactory() as session:
        saved = (await session.scalars(select(AgentMessage.body))).all()
        assert saved == [label, label]

@pytest.mark.parametrize("protocol_count, metadata_failure", [(None, False), (0, False), (None, True)])
async def test_chat_reports_current_search_read_without_inventing_zero_jobs(client, protocol_count, metadata_failure):
    from app.automation.schemas import SearchReadCounts
    from app.automation.service import claim_action, complete_action
    from app.core.config import get_settings
    from app.models import PlatformPosition, Position

    runner = await worker(ControlledProvider([
        {"action": "search", "scope": SCOPE, "turn_intent": "execute", "summary": "开始搜索"}
    ]))
    gid = await conversation(client)
    assert (await send(client, gid, "帮我搜索上海的 Python 岗位")).status_code == 200
    await runner.tick()
    async with SessionFactory() as session:
        settings = get_settings()
        action = await claim_action(session, settings, "synthetic", goal_search_only=True)
        assert action is not None
        # Prior results linked to the same task are not evidence of a read in this run.
        previous = Position(jd_text="旧的合成岗位详情", title="Python")
        session.add(previous)
        await session.flush()
        session.add(PlatformPosition(
            position_id=previous.id, platform="boss", external_id_digest="a" * 64,
            external_id="synthetic-old", source_url="https://example.invalid/synthetic",
            source_task_ids=[str(action.payload["search_task_id"])],
        ))
        await session.commit()
        await complete_action(session, settings, action.id, device_id="synthetic", status="failed" if metadata_failure else "succeeded",
            result_code=("connector_fail_closed:detail_missing:company.edu" if metadata_failure else "bounded_search_completed"), safe_error=None, search_read=SearchReadCounts(
                visible_job_count=15, protocol_job_count=protocol_count, indexed_job_count=protocol_count, anonymous_skipped_count=3,
            ))
    await runner.tick()
    state = await read(client, gid)
    assert state["position_ids"] == []
    assert state["observations"][-1]["search_read"]["protocol_job_count"] == protocol_count
    message = (await client.get(f"/api/goals/{gid}/messages")).json()[-1]["body"]
    assert "3 个岗位未公开公司，已跳过，未打开详情。" in message
    assert "页面显示 15 个岗位" in message
    assert ("没有取得可核对的接口列表" if protocol_count is None else "接口列表有 0 条") in message
    assert "不能据此判断是否有匹配岗位" in message
    if metadata_failure:
        assert "岗位详情资料不足（公司、学历），未采用该岗位。" in message


def test_public_document_summary_reports_only_confirmed_results():
    from app.agent.service import _document_read_summary

    assert _document_read_summary("public_docs_partial:2:1:truncated") == (
        "已核实 2 份完整职位描述，另有 1 份未采用。原因：页面只提供了部分正文。"
    )
    assert "已核实 0 份" in (_document_read_summary("public_docs_unavailable:0:3:empty") or "")
    assert "岗位或公司无法核对" in (_document_read_summary("public_docs_partial:1:2:identity") or "")
    assert _document_read_summary("public_docs_unavailable:1:1:empty") is None
    assert _document_read_summary("connector_fail_closed:page_blocked") is None
