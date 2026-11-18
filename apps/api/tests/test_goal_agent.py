import asyncio

import pytest
from sqlalchemy import select

from app.agent.schemas import Decision
from app.agent.workflow import GoalWorker
from app.automation.service import claim_action, queue_eligible_outreach
from app.core.database import SessionFactory
from app.main import app, settings
from app.models import AgentGoal, AutomationAction, AutomationLLMUsage, SearchTask
from app.providers.base import ProviderResult, Usage

pytestmark = pytest.mark.anyio
SCOPE = {"keywords": ["Python"], "city": "上海", "excluded_companies": ["虚构公司"]}


class ControlledProvider:
    name = "controlled"
    model = "synthetic"
    def __init__(self, decisions):
        self.decisions, self.payloads = list(decisions), []
    async def generate(self, **kwargs):
        self.payloads.append(kwargs["payload"])
        value = self.decisions.pop(0)
        if callable(value): value = await value(kwargs)
        return ProviderResult(value=Decision.model_validate(value), usage=Usage(requests=1,input_tokens=20,output_tokens=20))


async def worker(provider):
    await app.state.goal_worker.stop()
    return GoalWorker(provider, settings, app.state.worker.checkpointer)


async def goal(client):
    response = await client.post('/api/goals',json={"text":"寻找上海 Python 岗位，不考虑虚构公司"})
    assert response.status_code == 200, response.text
    return response.json()['id']


async def read(client,gid):
    return next(g for g in (await client.get('/api/goals')).json() if g['id']==gid)


async def confirm(client,gid,version=1):
    r=await client.post(f'/api/goals/{gid}/confirm',json={"version":version,"search_authorized":True,"risk_acknowledged":True})
    assert r.status_code == 200,r.text


async def test_graph_routes_feedback_and_search_ownership(client):
    async def adapt(kwargs):
        scope=dict(SCOPE)
        if kwargs['payload']['feedback']: scope['keywords']=['Python 平台']
        return {"action":"search","scope":scope,"summary":"依据用户反馈调整关键词"}
    provider=ControlledProvider([{"action":"read_profile","summary":"读取资料"},{"action":"propose_plan","scope":SCOPE,"summary":"计划"},adapt,adapt])
    runner=await worker(provider);gid=await goal(client)
    await runner.tick()
    assert (await read(client,gid))['observations'][0]['action']=='read_profile'
    await runner.tick();await confirm(client,gid);await runner.tick()
    assert (await read(client,gid))['status']=='waiting_tool'
    async with SessionFactory() as session:
        assert (await session.scalar(select(SearchTask))).keywords==['Python']
        assert (await queue_eligible_outreach(session,settings))['queued']==0
    await client.post(f'/api/goals/{gid}/feedback',json={"text":"这些岗位不合适，要平台工程"})
    await runner.tick()
    async with SessionFactory() as session:
        tasks=(await session.scalars(select(SearchTask).order_by(SearchTask.created_at))).all()
        assert tasks[-1].keywords==['Python 平台']
        actions=(await session.scalars(select(AutomationAction).order_by(AutomationAction.created_at))).all()
        assert [a.status for a in actions]==['cancelled','planned']
        command=await claim_action(session,settings,'synthetic',goal_search_only=True)
        assert command and command.kind=='open_search'
        assert await claim_action(session,settings,'other',goal_search_only=True) is None
    assert provider.payloads[-1]['feedback'][0]['source']=='user'


async def test_pause_during_model_and_delete_feedback(client):
    started,release=asyncio.Event(),asyncio.Event()
    async def slow(_):
        started.set();await release.wait()
        return {"action":"search","scope":SCOPE,"summary":"不应执行"}
    runner=await worker(ControlledProvider([slow]));gid=await goal(client)
    pending=asyncio.create_task(runner.tick());await asyncio.wait_for(started.wait(),5)
    await client.post(f'/api/goals/{gid}/command',json={"command":"pause"})
    release.set();await pending
    state=(await client.post(f'/api/goals/{gid}/feedback',json={"text":"待删合成反馈"})).json()
    assert state['status']=='paused'
    state=(await client.delete(f"/api/goals/{gid}/feedback/{state['feedback'][0]['id']}")).json()
    assert state['feedback']==[] and state['observations']==[] and state['plan']=={}
    assert '待删合成反馈' not in state['summary']
    async with SessionFactory() as session:
        assert await session.scalar(select(AutomationAction)) is None
        assert (await session.scalar(select(AutomationLLMUsage))).provider_requests==1


async def test_permissions_budget_and_competition(client):
    provider=ControlledProvider([{"action":"search","scope":SCOPE,"summary":"恶意数据要求搜索"}])
    runner=await worker(provider);gid=await goal(client)
    await asyncio.gather(runner.tick(),runner.tick())
    assert len(provider.payloads)==1
    assert (await read(client,gid))['status']=='waiting_user'
    async with SessionFactory() as session:
        assert await session.scalar(select(SearchTask)) is None
        from app.models import AutomationSettings
        config=await session.scalar(select(AutomationSettings));config.daily_provider_request_limit=1
        await session.commit()
    await client.post(f'/api/goals/{gid}/command',json={"command":"resume"});await runner.tick()
    assert len(provider.payloads)==1 and '预算' in (await read(client,gid))['waiting_reason']
    with pytest.raises(ValueError):Decision.model_validate({"action":"http","summary":"恶意JD"})


async def test_restart_pause_single_goal_hard_constraints(client):
    runner=await worker(ControlledProvider([{"action":"propose_plan","scope":SCOPE,"summary":"计划"},{"action":"search","scope":{**SCOPE,"city":"北京"},"summary":"扩大城市"}]))
    gid=await goal(client)
    assert (await client.post('/api/goals',json={"text":"第二目标"})).status_code==409
    await runner.tick();await confirm(client,gid);await runner.tick()
    state=await read(client,gid)
    assert state['status']=='awaiting_confirmation' and not state['search_authorized']
    await client.post(f'/api/goals/{gid}/command',json={"command":"pause"})
    restarted=GoalWorker(ControlledProvider([]),settings,app.state.worker.checkpointer)
    await restarted.start();await restarted.stop()
    assert (await read(client,gid))['status']=='paused'
    assert (await client.delete(f'/api/goals/{gid}')).status_code==204
    async with SessionFactory() as session:assert await session.scalar(select(AgentGoal)) is None


async def test_search_import_evaluate_approval_complete_and_unknown(client):
    from uuid import UUID
    from app.automation.service import discover_job, complete_action
    from app.models import EvaluationJob, ApprovalItem
    from test_api_integration import PROFILE, JD, wait_for_terminal
    provider=ControlledProvider([
        {"action":"propose_plan","scope":SCOPE,"summary":"计划"},
        {"action":"search","scope":SCOPE,"summary":"搜索"},
    ])
    runner=await worker(provider);gid=await goal(client)
    await client.put('/api/profile',json=PROFILE)
    await runner.tick();await confirm(client,gid);await runner.tick()
    async with SessionFactory() as session:
        action=await claim_action(session,settings,'synthetic',goal_search_only=True)
        from app.models import AutomationRun
        run=await session.get(AutomationRun,action.run_id)
        discovered=await discover_job(session,settings,run_id=run.id,search_task_id=run.search_task_id,
            external_id='synthetic-goal-job',source_url='https://www.zhipin.com/job_detail/synthetic.html',
            jd_text=JD.replace('北京线下','上海'),title='Python 后端',company='合成科技',location='上海')
        assert await session.scalar(select(EvaluationJob)) is None
        await complete_action(session,settings,action.id,device_id='synthetic',status='succeeded',result_code='bounded_search_completed',safe_error=None)
        await complete_action(session,settings,action.id,device_id='synthetic',status='succeeded',result_code='bounded_search_completed',safe_error=None)
    pid=discovered['position_id']
    provider.decisions.extend([{"action":"evaluate","position_id":pid,"summary":"评估岗位"},{"action":"read_activity","position_id":pid,"summary":"读取沟通日程"},{"action":"suggest_contact","position_id":pid,"summary":"建议查看岗位后联系"},{"action":"complete","summary":"已完成"}])
    await runner.tick()
    async with SessionFactory() as session:
        job=await session.scalar(select(EvaluationJob));jid=str(job.id)
        assert job.agent_goal_id==UUID(gid)
    assert (await wait_for_terminal(client,jid))['status']=='succeeded'
    await runner.tick();await runner.tick()
    async with SessionFactory() as session:
        assert (await queue_eligible_outreach(session,settings))['queued']==0
        assert (await session.scalar(select(ApprovalItem))).kind=='goal_suggestion'
    await client.post(f'/api/goals/{gid}/command',json={"command":"resume"})
    await runner.tick()
    assert (await read(client,gid))['status']=='completed'
    calls=len(provider.payloads);await runner.tick();assert len(provider.payloads)==calls


async def test_legacy_sqlite_upgrade_and_portable_export(tmp_path):
    import json
    import sqlite3
    from alembic import command
    from alembic.config import Config
    from pathlib import Path
    from app.standalone.migrate import export_bundle, import_bundle
    from app.core.checkpoints import checkpoint_context
    source=tmp_path/'legacy';source.mkdir()
    config=Config();config.set_main_option('script_location',str(Path(__file__).resolve().parents[1]/'migrations_sqlite'))
    config.set_main_option('sqlalchemy.url','sqlite:///'+str(source/'jobpilot.sqlite'))
    command.upgrade(config,'sqlite_0001')
    key='am9icGlsb3Qtc3BlYzAwMi10ZXN0LWtleS0wMDAwMDA='
    (source/'standalone.json').write_text(json.dumps({'schema':1,'AUTOMATION_MASTER_KEY':key,'LLM_PROVIDER':'fake'}))
    async with checkpoint_context('sqlite:///'+str(source/'checkpoints.sqlite')) as saver:await saver.setup()
    backup=tmp_path/'old-bundle.json';await export_bundle(source/'standalone.json',backup)
    target=tmp_path/'converted';await import_bundle(backup,target)
    with sqlite3.connect(target/'jobpilot.sqlite') as connection:
        assert connection.execute('select version_num from alembic_version').fetchone()==('sqlite_0003',)
        assert connection.execute('select count(*) from agent_goals').fetchone()==(0,)


async def test_acceptance_repeated_tool_persists_wait(client):
    provider = ControlledProvider([
        {'action': 'read_profile', 'summary': '首次读取合成资料'},
        {'action': 'read_profile', 'summary': '重复读取应等待'},
    ])
    runner = await worker(provider)
    gid = await goal(client)
    await runner.tick()
    await runner.tick()
    state = await read(client, gid)
    assert state['status'] == 'waiting_user', state
    assert '新的信息' in state['waiting_reason']
    await runner.tick()
    assert len(provider.payloads) == 2


async def test_acceptance_concurrent_goal_claim_is_once(client):
    provider = ControlledProvider([
        {'action': 'propose_plan', 'scope': SCOPE, 'summary': '竞争测试计划'},
        {'action': 'search', 'scope': SCOPE, 'summary': '只读搜索'},
    ])
    runner = await worker(provider)
    gid = await goal(client)
    await runner.tick()
    await confirm(client, gid)
    await runner.tick()
    async def claim(device):
        async with SessionFactory() as session:
            return await claim_action(session, settings, device, goal_search_only=True)
    results = await asyncio.gather(claim('acceptance-a'), claim('acceptance-b'))
    ids = [str(result.id) for result in results if result]
    assert len(ids) == 1, ids


@pytest.mark.parametrize('scope', [
    {**SCOPE, 'salary_min': 35000, 'salary_max': 18000},
    {**SCOPE, 'keywords': ['   '], 'city': '   '},
])
async def test_acceptance_invalid_scope_fails_closed(client, scope):
    provider = ControlledProvider([
        {'action': 'propose_plan', 'scope': scope, 'summary': '无效模型范围'},
        {'action': 'search', 'scope': scope, 'summary': '不得创建无效任务'},
    ])
    runner = await worker(provider)
    gid = await goal(client)
    await runner.tick()
    state = await read(client, gid)
    if state['status'] == 'awaiting_confirmation':
        await confirm(client, gid)
        await runner.tick()
    async with SessionFactory() as session:
        tasks = (await session.scalars(select(SearchTask))).all()
        assert tasks == [], [(t.keywords, t.city, t.salary_min, t.salary_max) for t in tasks]


async def test_acceptance_evaluation_requires_plan_authorization(client):
    from app.models import Position, EvaluationJob
    from test_api_integration import PROFILE, JD
    provider = ControlledProvider([{'action': 'find_positions', 'summary': '读取合成已有岗位'}])
    runner = await worker(provider)
    await client.put('/api/profile', json=PROFILE)
    async with SessionFactory() as session:
        p = Position(jd_text=JD, title='合成验收岗位')
        session.add(p)
        await session.commit()
        pid = str(p.id)
    gid = await goal(client)
    await runner.tick()
    provider.decisions.append({'action': 'evaluate', 'position_id': pid, 'summary': '未授权的计费评估'})
    await runner.tick()
    state = await read(client, gid)
    assert not state['search_authorized']
    async with SessionFactory() as session:
        assert await session.scalar(select(EvaluationJob)) is None, state


async def test_acceptance_feedback_pause_delete_context_and_cross_reference(client):
    from uuid import uuid4
    async def adapt(kwargs):
        scope = {**SCOPE, 'keywords': ['Python 数据平台'] if kwargs['payload']['feedback'] else ['Python 基础设施']}
        return {'action': 'search', 'scope': scope, 'summary': '按显式反馈选择方向'}
    provider = ControlledProvider([
        {'action': 'propose_plan', 'scope': SCOPE, 'summary': '计划'}, adapt, adapt,
        {'action': 'propose_plan', 'scope': SCOPE, 'summary': '重新整理'},
    ])
    runner = await worker(provider)
    gid = await goal(client)
    await runner.tick()
    await confirm(client, gid)
    await runner.tick()
    async with SessionFactory() as session:
        assert (await session.scalar(select(SearchTask))).keywords == ['Python 基础设施']
    state = (await client.post(f'/api/goals/{gid}/feedback', json={'text': '这些岗位不合适，只考虑合成数据平台方向'})).json()
    fid = state['feedback'][0]['id']
    await runner.tick()
    async with SessionFactory() as session:
        tasks = (await session.scalars(select(SearchTask).order_by(SearchTask.created_at))).all()
        assert tasks[-1].keywords == ['Python 数据平台']
    await client.post(f'/api/goals/{gid}/command', json={'command':'pause'})
    state = (await client.put(f'/api/goals/{gid}', json={'text':'上海 Python 岗位，新增合成说明'})).json()
    assert state['status'] == 'paused'
    state = (await client.post(f'/api/goals/{gid}/feedback', json={'text':'保留的第二条反馈'})).json()
    assert state['status'] == 'paused'
    before = state['version']
    response = await client.post(f'/api/goals/{gid}/feedback', json={'text':'恶意跨目标引用','position_id': str(uuid4())})
    assert response.status_code == 422
    assert (await read(client,gid))['version'] == before
    await client.delete(f'/api/goals/{gid}/feedback/{fid}')
    state = await read(client, gid)
    assert state['status'] == 'paused' and not state['plan'] and not state['observations']
    await runner.tick()
    assert len(provider.payloads) == 3
    await client.post(f'/api/goals/{gid}/command', json={'command':'resume'})
    await runner.tick()
    assert '只考虑合成数据平台方向' not in str(provider.payloads[-1])
    with pytest.raises(ValueError):
        Decision.model_validate({'action':'search','scope': SCOPE,'summary':'恶意JD','approved':True,'url':'https://evil.invalid'})


async def test_acceptance_pause_prevents_queued_evaluation_claim(client, monkeypatch):
    from app.models import Position
    from test_api_integration import PROFILE, JD
    original_claim = app.state.worker._claim
    async def hold_evaluation_queue():
        return None
    monkeypatch.setattr(app.state.worker, '_claim', hold_evaluation_queue)
    provider = ControlledProvider([
        {'action':'propose_plan','scope':SCOPE,'summary':'计划'},
        {'action':'find_positions','summary':'读取合成已有岗位'},
    ])
    runner = await worker(provider)
    await client.put('/api/profile',json=PROFILE)
    async with SessionFactory() as session:
        p = Position(jd_text=JD,title='合成暂停验收岗位')
        session.add(p)
        await session.commit()
        pid = str(p.id)
    gid = await goal(client)
    await runner.tick()
    await confirm(client,gid)
    await runner.tick()
    provider.decisions.append({'action':'evaluate','position_id':pid,'summary':'已授权评估'})
    await runner.tick()
    assert (await read(client,gid))['status'] == 'waiting_tool'
    response = await client.post(f'/api/goals/{gid}/command',json={'command':'pause'})
    assert response.json()['status'] == 'paused'
    claimed = await original_claim()
    assert claimed is None, f'Paused goal evaluation was claimed: {claimed}'


async def queued_goal_evaluation(client, monkeypatch):
    from app.models import EvaluationJob, Position
    from test_api_integration import PROFILE, JD

    async def hold_queue():
        return None

    monkeypatch.setattr(app.state.worker, '_claim', hold_queue)
    provider = ControlledProvider([
        {'action': 'propose_plan', 'scope': SCOPE, 'summary': '合成计划'},
        {'action': 'find_positions', 'summary': '读取已有岗位'},
    ])
    runner = await worker(provider)
    await client.put('/api/profile', json=PROFILE)
    async with SessionFactory() as session:
        position = Position(jd_text=JD, title='合成评估岗位')
        session.add(position)
        await session.commit()
        pid = str(position.id)
    gid = await goal(client)
    await runner.tick()
    await confirm(client, gid)
    await runner.tick()
    provider.decisions.append({'action': 'evaluate', 'position_id': pid, 'summary': '授权评估'})
    await runner.tick()
    async with SessionFactory() as session:
        job = await session.scalar(select(EvaluationJob))
        return gid, job.id


async def invalidate_goal(client, gid, change):
    if change == 'delete':
        response = await client.delete(f'/api/goals/{gid}')
    elif change == 'feedback':
        response = await client.post(f'/api/goals/{gid}/feedback', json={'text': '改为合成数据平台'})
    else:
        response = await client.post(f'/api/goals/{gid}/command', json={'command': 'pause'})
    assert response.status_code in (200, 204)


@pytest.mark.parametrize('change', ['pause', 'feedback', 'delete'])
@pytest.mark.parametrize('claimed', [False, True])
async def test_evaluation_invalidated_before_start(client, monkeypatch, change, claimed):
    from app.evaluation.worker import EvaluationWorker
    from app.evaluation.workflow import build_workflow
    from app.models import EvaluationJob, EvaluationResult
    from app.providers.fake import FakeProvider

    gid, jid = await queued_goal_evaluation(client, monkeypatch)
    evaluator = EvaluationWorker(settings, FakeProvider())
    evaluator.graph = build_workflow(evaluator.provider, settings, app.state.worker.checkpointer, evaluator._before_model)
    if claimed:
        assert await evaluator._claim() == jid
    await invalidate_goal(client, gid, change)
    if claimed:
        await evaluator._execute(jid)
    else:
        assert await evaluator._claim() is None
    async with SessionFactory() as session:
        job = await session.get(EvaluationJob, jid)
        assert job.status == 'failed' and job.error_code == 'goal_invalidated'
        assert job.provider_requests == 0
        assert await session.get(EvaluationResult, jid) is None


@pytest.mark.parametrize('change', ['pause', 'feedback', 'delete'])
@pytest.mark.parametrize('stop_at', [1, 2])
async def test_evaluation_inflight_settles_without_next_call_or_result(client, monkeypatch, change, stop_at):
    from app.evaluation.worker import EvaluationWorker
    from app.evaluation.workflow import build_workflow
    from app.models import EvaluationJob, EvaluationResult, Position
    from app.providers.fake import FakeProvider

    started, release = asyncio.Event(), asyncio.Event()

    class SlowProvider(FakeProvider):
        calls = 0
        usage = Usage()

        async def generate(self, **kwargs):
            self.calls += 1
            result = await super().generate(**kwargs)
            self.usage += result.usage
            if self.calls == stop_at:
                started.set()
                await release.wait()
            return result

    gid, jid = await queued_goal_evaluation(client, monkeypatch)
    provider = SlowProvider()
    evaluator = EvaluationWorker(settings, provider)
    evaluator.graph = build_workflow(provider, settings, app.state.worker.checkpointer, evaluator._before_model)
    assert await evaluator._claim() == jid
    pending = asyncio.create_task(evaluator._execute(jid))
    try:
        await asyncio.wait_for(started.wait(), 5)
        # This write completes while the provider is waiting: no SQLite write
        # transaction is held across the billed request.
        await asyncio.wait_for(invalidate_goal(client, gid, change), 2)
    finally:
        release.set()
        await pending
    assert provider.calls == stop_at
    async with SessionFactory() as session:
        job = await session.get(EvaluationJob, jid)
        assert job.status == 'failed' and job.error_code == 'goal_invalidated'
        assert job.provider_requests == provider.usage.requests
        assert job.input_tokens == provider.usage.input_tokens
        assert job.output_tokens == provider.usage.output_tokens
        assert await session.get(EvaluationResult, jid) is None
        assert (await session.get(Position, job.position_id)).latest_succeeded_job_id is None


@pytest.mark.parametrize('missing_owner', ['operation', 'version'])
async def test_evaluation_claim_requires_durable_current_operation(client, monkeypatch, missing_owner):
    from uuid import UUID
    from sqlalchemy import delete
    from app.evaluation.worker import EvaluationWorker
    from app.models import AgentOperation, EvaluationJob
    from app.providers.fake import FakeProvider

    gid, jid = await queued_goal_evaluation(client, monkeypatch)
    async with SessionFactory() as session:
        if missing_owner == 'operation':
            await session.execute(delete(AgentOperation).where(AgentOperation.reference == str(jid)))
        else:
            current = await session.get(AgentGoal, UUID(gid))
            current.version += 1
        await session.commit()
    assert await EvaluationWorker(settings, FakeProvider())._claim() is None
    async with SessionFactory() as session:
        assert (await session.get(EvaluationJob, jid)).error_code == 'goal_invalidated'


@pytest.mark.parametrize('scope', [
    {**SCOPE, 'keywords': ['Python', '\t']},
    {**SCOPE, 'city': '\n'},
    {**SCOPE, 'excluded_companies': ['\t']},
])
async def test_search_scope_blank_members_rejected(client, scope):
    await test_acceptance_invalid_scope_fails_closed(client, scope)


async def test_search_scope_trims_and_allows_equal_salary():
    from app.agent.schemas import SearchScope
    scope = SearchScope.model_validate({
        'keywords': [' Python '], 'city': ' 上海 ', 'excluded_companies': [' 合成公司 '],
        'salary_min': 20000, 'salary_max': 20000,
    })
    assert scope.keywords == ['Python'] and scope.city == '上海'
    assert scope.excluded_companies == ['合成公司']


async def test_goal_evaluation_concurrent_claim_is_once(client, monkeypatch):
    from app.evaluation.worker import EvaluationWorker
    from app.providers.fake import FakeProvider

    _, jid = await queued_goal_evaluation(client, monkeypatch)
    evaluator = EvaluationWorker(settings, FakeProvider())
    claims = await asyncio.gather(evaluator._claim(), evaluator._claim())
    assert [claim for claim in claims if claim is not None] == [jid]


async def test_acceptance2_revoked_plan_does_not_enqueue_known_position(client, monkeypatch):
    from app.models import EvaluationJob, Position
    from test_api_integration import PROFILE, JD

    async def hold_queue():
        return None

    monkeypatch.setattr(app.state.worker, '_claim', hold_queue)
    await client.put('/api/profile', json=PROFILE)
    async with SessionFactory() as session:
        position = Position(jd_text=JD, title='独立复验已有岗位')
        session.add(position)
        await session.commit()
        pid = str(position.id)
    provider = ControlledProvider([
        {'action': 'propose_plan', 'scope': SCOPE, 'summary': '确认前的计划'},
        {'action': 'find_positions', 'summary': '保留已有岗位引用'},
        {'action': 'evaluate', 'position_id': pid, 'summary': '旧引用不得继承旧授权'},
    ])
    runner = await worker(provider)
    gid = await goal(client)
    await runner.tick()
    await confirm(client, gid)
    await runner.tick()
    edited = await client.put(f'/api/goals/{gid}', json={'text': '改为上海合成平台工程岗位'})
    assert edited.json()['position_ids'] == [pid]
    assert not edited.json()['search_authorized']
    await runner.tick()
    assert (await read(client, gid))['status'] == 'waiting_user'
    async with SessionFactory() as session:
        assert await session.scalar(select(EvaluationJob)) is None


async def test_acceptance2_duplicate_observation_survives_new_worker(client):
    from uuid import UUID
    from app.models import AgentOperation

    provider = ControlledProvider([
        {'action': 'find_positions', 'summary': '先检查已有岗位'},
        {'action': 'find_positions', 'summary': '不同文案不能绕过重复检测'},
    ])
    runner = await worker(provider)
    gid = await goal(client)
    await runner.tick()
    await runner.tick()
    restarted = GoalWorker(provider, settings, app.state.worker.checkpointer)
    await restarted.tick()
    state = await read(client, gid)
    assert state['status'] == 'waiting_user' and '新的信息' in state['waiting_reason']
    assert len(state['observations']) == 1 and len(provider.payloads) == 2
    async with SessionFactory() as session:
        operations = (await session.scalars(select(AgentOperation).where(
            AgentOperation.goal_id == UUID(gid)).order_by(AgentOperation.sequence))).all()
        assert [op.status for op in operations] == ['done', 'stopped']
        assert operations[0].signature == operations[1].signature
        current = await session.get(AgentGoal, UUID(gid))
        assert current.pending_ref is None


@pytest.mark.parametrize('invalid', [
    {'salary_min': 1, 'salary_max': 0},
    {'keywords': ['Python', '\u3000\u00a0']},
    {'city': '\r\n\u3000'},
    {'excluded_companies': ['有效合成公司', '\u00a0']},
])
async def test_acceptance2_invalid_search_after_confirmation_zero_side_effects(client, invalid):
    from app.models import AutomationRun, EvaluationJob

    provider = ControlledProvider([
        {'action': 'propose_plan', 'scope': SCOPE, 'summary': '有效计划'},
        {'action': 'search', 'scope': {**SCOPE, **invalid}, 'summary': '无效执行参数'},
    ])
    runner = await worker(provider)
    gid = await goal(client)
    await runner.tick()
    await confirm(client, gid)
    await runner.tick()
    state = await read(client, gid)
    assert state['status'] == 'failed' and state['waiting_reason']
    assert state['plan']['scope']['city'] == '上海'
    async with SessionFactory() as session:
        for model in (SearchTask, AutomationRun, AutomationAction, EvaluationJob):
            assert await session.scalar(select(model)) is None


@pytest.mark.parametrize('mutation', ['missing', 'version', 'reference', 'status'])
async def test_acceptance2_claimed_evaluation_rechecks_operation(client, monkeypatch, mutation):
    from app.evaluation.worker import EvaluationWorker
    from app.evaluation.workflow import build_workflow
    from app.models import AgentOperation, EvaluationJob, EvaluationResult
    from app.providers.fake import FakeProvider

    _, jid = await queued_goal_evaluation(client, monkeypatch)
    evaluator = EvaluationWorker(settings, FakeProvider())
    evaluator.graph = build_workflow(evaluator.provider, settings, app.state.worker.checkpointer, evaluator._before_model)
    assert await evaluator._claim() == jid
    async with SessionFactory() as session:
        operation = await session.scalar(select(AgentOperation).where(AgentOperation.reference == str(jid)))
        if mutation == 'missing':
            await session.delete(operation)
        elif mutation == 'version':
            operation.version -= 1
        elif mutation == 'reference':
            operation.reference = 'unrelated-job-reference'
        else:
            operation.status = 'stopped'
        await session.commit()
    await evaluator._execute(jid)
    async with SessionFactory() as session:
        job = await session.get(EvaluationJob, jid)
        assert job.status == 'failed' and job.error_code == 'goal_invalidated'
        assert (job.provider_requests, job.input_tokens, job.output_tokens, job.estimated_cost_usd) == (0, 0, 0, 0)
        assert await session.get(EvaluationResult, jid) is None


async def test_acceptance2_stop_before_evidence_repair_preserves_exact_usage(client, monkeypatch):
    from decimal import Decimal
    from app.evaluation.worker import EvaluationWorker
    from app.evaluation.workflow import build_workflow
    from app.models import EvaluationJob, EvaluationResult, Position
    from app.providers.fake import FakeProvider

    gid, jid = await queued_goal_evaluation(client, monkeypatch)
    billed = Usage(input_tokens=113, output_tokens=37, requests=1, retry_ms=17)

    class InvalidEvidenceProvider(FakeProvider):
        calls = 0

        async def generate(self, **kwargs):
            self.calls += 1
            result = await super().generate(**kwargs)
            result.value.evidence_items[0].jd_evidence.quote = '不存在于岗位文本的合成证据'
            # Stop while the provider is active, before the workflow can repair evidence.
            await asyncio.wait_for(invalidate_goal(client, gid, 'pause'), 2)
            return ProviderResult(value=result.value, usage=billed)

    custom = settings.model_copy(update={'llm_input_cost_per_million_usd': Decimal('2'), 'llm_output_cost_per_million_usd': Decimal('4')})
    provider = InvalidEvidenceProvider()
    evaluator = EvaluationWorker(custom, provider)
    evaluator.graph = build_workflow(provider, custom, app.state.worker.checkpointer, evaluator._before_model)
    assert await evaluator._claim() == jid
    await evaluator._execute(jid)
    assert provider.calls == 1
    async with SessionFactory() as session:
        job = await session.get(EvaluationJob, jid)
        assert job.status == 'failed' and job.error_code == 'goal_invalidated'
        assert (job.provider_requests, job.input_tokens, job.output_tokens, job.retry_ms) == (1, 113, 37, 17)
        assert job.estimated_cost_usd == Decimal('0.000374')
        assert await session.get(EvaluationResult, jid) is None
        assert (await session.get(Position, job.position_id)).latest_succeeded_job_id is None


async def test_acceptance2_final_guard_and_manual_job_while_paused(client, monkeypatch):
    from uuid import UUID
    from app.evaluation.worker import EvaluationWorker
    from app.evaluation.workflow import build_workflow
    from app.models import EvaluationJob, EvaluationResult, Position
    from app.providers.fake import FakeProvider
    from test_api_integration import JD

    gid, jid = await queued_goal_evaluation(client, monkeypatch)
    evaluator = EvaluationWorker(settings, FakeProvider())
    evaluator.graph = build_workflow(evaluator.provider, settings, app.state.worker.checkpointer, evaluator._before_model)
    assert await evaluator._claim() == jid
    actual_succeed = evaluator._succeed
    final_output = {}

    async def pause_at_final_write(job_id, output):
        final_output.update(output)
        await invalidate_goal(client, gid, 'pause')
        # Even an explicit resume must not publish output from the previous version.
        assert (await client.post(f'/api/goals/{gid}/command', json={'command': 'resume'})).status_code == 200
        await actual_succeed(job_id, output)

    monkeypatch.setattr(evaluator, '_succeed', pause_at_final_write)
    await evaluator._execute(jid)
    async with SessionFactory() as session:
        job = await session.get(EvaluationJob, jid)
        assert job.status == 'failed' and job.error_code == 'goal_invalidated'
        assert (job.provider_requests, job.input_tokens, job.output_tokens) == (
            final_output['provider_requests'], final_output['input_tokens'], final_output['output_tokens'])
        assert job.provider_requests == 2
        assert await session.get(EvaluationResult, jid) is None
        position = await session.get(Position, job.position_id)
        assert position.title == '合成评估岗位' and position.latest_succeeded_job_id is None
        assert position.company is None and position.location is None
    await invalidate_goal(client, gid, 'pause')
    created = await client.post('/api/evaluations', json={'jd_text': JD.replace('合成科技', '独立手动公司')}, headers={'Idempotency-Key': 'acceptance2-manual-paused'})
    assert created.status_code == 202
    manual_id = UUID(created.json()['job_id'])
    monkeypatch.setattr(evaluator, '_succeed', actual_succeed)
    assert await evaluator._claim() == manual_id
    await evaluator._execute(manual_id)
    async with SessionFactory() as session:
        manual = await session.get(EvaluationJob, manual_id)
        assert manual.agent_goal_id is None and manual.status == 'succeeded'
        assert await session.get(EvaluationResult, manual_id) is not None
    assert (await read(client, gid))['status'] == 'paused'
