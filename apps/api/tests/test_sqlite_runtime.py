import asyncio
from datetime import UTC, datetime
from decimal import Decimal
import sqlite3
from uuid import uuid4

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError, OperationalError
from langgraph.checkpoint.base import empty_checkpoint

from app.core.checkpoints import checkpoint_context
from app.core.config import get_settings
from app.core.database import SessionFactory
from app.core.sqlite_migrations import upgrade_database
from app.evaluation.worker import EvaluationWorker
from app.models import EvaluationJob, Position, UserProfile
from app.providers.factory import create_provider

pytestmark = pytest.mark.anyio

async def test_versioned_database_rejects_unknown(tmp_path):
    database = tmp_path / 'db.sqlite'
    upgrade_database(database)
    upgrade_database(database)
    with sqlite3.connect(database) as connection:
        assert connection.execute('SELECT version_num FROM alembic_version').fetchone() == ('sqlite_0004',)
        connection.execute("UPDATE alembic_version SET version_num='future'")
    with pytest.raises(RuntimeError, match='schema_unsupported'):
        upgrade_database(database)

async def test_types_claim_and_lock_rollback(running_app, clean_business_data):
    # Stop the background worker so only competing explicitly owned claims run.
    from app.main import app
    await app.state.worker.stop()
    now = datetime.now(UTC)
    async with SessionFactory() as session:
        profile = UserProfile(total_years=Decimal('3.2'), preferences={'中文':[None, True]})
        position = Position(jd_text='合成岗位', created_at=now)
        session.add_all([profile,position]); await session.flush()
        job = EvaluationJob(position_id=position.id,idempotency_key=uuid4().hex,
            profile_snapshot={},workflow_thread_id=uuid4().hex,prompt_version='test',scoring_version='test',provider='fake',model='test')
        session.add(job); await session.commit()
        identifier=job.id
    worker=EvaluationWorker(get_settings(),create_provider(get_settings()))
    results=await asyncio.gather(*(worker._claim() for _ in range(6)))
    assert results.count(identifier)==1
    async with SessionFactory() as session:
        loaded=await session.scalar(select(UserProfile))
        assert loaded.total_years==Decimal('3.2') and loaded.preferences=={'中文':[None,True]}
        loaded_position=await session.get(Position,position.id)
        assert loaded_position.created_at==now
        # Writer reservation held by first read, not by ignored FOR UPDATE.
        async with SessionFactory() as competing:
            with pytest.raises(OperationalError,match='locked'):
                await competing.execute(select(Position))
            await competing.rollback()
        await session.rollback()
    async with SessionFactory() as session:
        assert await session.get(Position,position.id)
    async with SessionFactory() as session:
        session.add(EvaluationJob(position_id=uuid4(),idempotency_key=uuid4().hex,
            profile_snapshot={},workflow_thread_id=uuid4().hex,prompt_version='test',scoring_version='test',provider='fake',model='test'))
        with pytest.raises(IntegrityError): await session.commit()
        await session.rollback()

async def test_checkpoint_reopen_parents_writes_delete(tmp_path):
    url='sqlite:///'+str(tmp_path/'checkpoints.sqlite')
    initial={'configurable':{'thread_id':'synthetic-one','checkpoint_ns':''}}
    async with checkpoint_context(url) as saver:
        await saver.setup()
        parent=await saver.aput(initial,empty_checkpoint(),{'source':'input','step':0,'parents':{}},{})
        child=await saver.aput(parent,empty_checkpoint(),{'source':'loop','step':1,'parents':{}},{})
        await saver.aput_writes(child,[('synthetic','durable')],'task')
        await saver.aput({'configurable':{'thread_id':'other','checkpoint_ns':''}},empty_checkpoint(),{'source':'input','step':0,'parents':{}},{})
    async with checkpoint_context(url) as saver:
        result=await saver.aget_tuple(child)
        assert result.parent_config==parent and result.pending_writes==[('task','synthetic','durable')]
        await saver.adelete_thread('synthetic-one')
        assert await saver.aget_tuple(child) is None
        assert await saver.aget_tuple({'configurable':{'thread_id':'other','checkpoint_ns':''}})

async def test_portable_migration_atomic_and_reverse(tmp_path):
    import os
    import json
    from sqlalchemy.ext.asyncio import create_async_engine
    from app.standalone.migrate import export_bundle, import_bundle, restore_pg
    source_url=os.environ.get('JOBPILOT_MIGRATION_TEST_URL')
    if not source_url:
        pytest.skip('isolated PostgreSQL migration source not requested')
    from urllib.parse import urlsplit
    parsed=urlsplit(source_url)
    assert (parsed.hostname, parsed.username, parsed.path)==('127.0.0.1','migration','/migration') and parsed.port in (18097,18099), 'refusing nonisolated migration database'

    source=tmp_path/'source.env'
    checkpoint_url=source_url.replace('postgresql+asyncpg:','postgresql:')
    source.write_text(f'DATABASE_URL={source_url}\nCHECKPOINT_DATABASE_URL={checkpoint_url}\nLLM_PROVIDER=fake\n')
    engine=create_async_engine(source_url)
    from app.models import Conversation, ConversationMessage
    identifier=uuid4()
    conversation_id=uuid4(); message_id=uuid4(); latest_job_id=uuid4()
    async with engine.begin() as conn:
        await conn.execute(Position.__table__.insert().values(id=identifier,jd_text='migration synthetic',title='before switch'))
        await conn.execute(EvaluationJob.__table__.insert().values(id=latest_job_id,position_id=identifier,idempotency_key=uuid4().hex,profile_snapshot={},workflow_thread_id=uuid4().hex,prompt_version='migration',scoring_version='migration',provider='fake',model='test',status='succeeded'))
        await conn.execute(Position.__table__.update().where(Position.id==identifier).values(latest_succeeded_job_id=latest_job_id))
        await conn.execute(Conversation.__table__.insert().values(id=conversation_id,position_id=identifier,platform='boss',external_thread_digest=uuid4().hex,thread_id="synthetic-thread",recruiter_digest=uuid4().hex,recruiter_metadata={}))
        await conn.execute(ConversationMessage.__table__.insert().values(id=message_id,conversation_id=conversation_id,external_message_digest=uuid4().hex,sender='recruiter',direction='inbound',platform_time=datetime.now(UTC),body="合成迁移消息"))
    async with checkpoint_context(checkpoint_url) as saver:
        await saver.setup()
        initial={'configurable':{'thread_id':'migration-thread','checkpoint_ns':''}}
        parent=await saver.aput(initial,empty_checkpoint(),{'source':'input','step':0,'parents':{}},{})
        child=await saver.aput(parent,empty_checkpoint(),{'source':'loop','step':1,'parents':{}},{})
        await saver.aput_writes(child,[('migration','pending')],'task')
    backup=tmp_path/'backup.json'
    await export_bundle(source,backup)
    target=tmp_path/'runtime'
    await import_bundle(backup,target)
    with pytest.raises(ValueError,match='target_already_exists'): await import_bundle(backup,target)
    with sqlite3.connect(target/'jobpilot.sqlite') as conn:
        assert conn.execute('SELECT title FROM positions WHERE id=?',(identifier.hex,)).fetchone()==('before switch',)
        assert conn.execute('SELECT latest_succeeded_job_id FROM positions WHERE id=?',(identifier.hex,)).fetchone()==(latest_job_id.hex,)
        assert conn.execute('SELECT body FROM conversation_messages WHERE id=?',(message_id.hex,)).fetchone()[0] == '合成迁移消息'
        conn.execute("UPDATE positions SET title='after switch' WHERE id=?",(identifier.hex,))
    async with checkpoint_context('sqlite:///'+str(target/'checkpoints.sqlite')) as saver:
        item=await saver.aget_tuple(child)
        assert item.parent_config==parent and item.pending_writes==[('task','migration','pending')]
    reverse=tmp_path/'reverse.json'
    await export_bundle(target/'standalone.json',reverse)
    # Restore only to an explicitly empty target; source snapshot stays in backup.
    async with engine.begin() as conn:
        from app.core.database import Base
        await conn.execute(text('TRUNCATE '+','.join(Base.metadata.tables)+' CASCADE'))
        await conn.execute(text('TRUNCATE checkpoints, checkpoint_writes, checkpoint_blobs'))
    await restore_pg(reverse,source)
    async with engine.connect() as conn:
        assert await conn.scalar(select(Position.title).where(Position.id==identifier))=='after switch'
    corrupt=tmp_path/'bad.json'
    envelope=json.loads(backup.read_text());envelope['sha256']='0'*64;corrupt.write_text(json.dumps(envelope))
    with pytest.raises(ValueError,match='checksum'): await import_bundle(corrupt,tmp_path/'bad-target')
    assert not (tmp_path/'bad-target').exists()
    await engine.dispose()


def test_transport_does_not_interpret_business_json_markers():
    from app.standalone.migrate import pack, unpack
    value={"$type":"UUID","value":"this is ordinary business JSON","nested":[{"type":"bytes","data":"not base64"}],"none":None}
    assert unpack(pack(value))==value


async def test_desktop_authorization_stays_in_source_database(tmp_path):
    import base64
    import hashlib
    import json
    from datetime import timedelta
    from sqlalchemy.ext.asyncio import create_async_engine
    from app.models import CompanionAccessToken, CompanionCredential, PairingCode
    from app.standalone.migrate import export_bundle, import_bundle, pack

    source = tmp_path / "source"
    db = source / "jobpilot.sqlite"
    upgrade_database(db)
    config = source / "standalone.json"
    config.write_text(json.dumps({"schema": 1, "LLM_PROVIDER": "fake"}))
    engine = create_async_engine("sqlite+aiosqlite:///" + str(db))
    auth_rows = {}
    expires = datetime.now(UTC) + timedelta(minutes=15)
    credential_id = uuid4()
    async with engine.begin() as conn:
        for cls, values in (
            (CompanionCredential, {"id": credential_id, "credential_hash": "fixture-refresh",
                                   "device_id": "fixture-id", "device_label": "fixture"}),
            (CompanionAccessToken, {"token_hash": "fixture-access", "credential_id": credential_id}),
            (PairingCode, {"code_hash": "fixture-pairing"}),
        ):
            table = cls.__table__
            await conn.execute(table.insert().values(expires_at=expires, **values))
            row = (await conn.execute(select(table))).mappings().one()
            auth_rows[table.name] = [pack(dict(row))]
    await engine.dispose()

    backup = tmp_path / "backup.json"
    await export_bundle(config, backup)
    payload = json.loads(base64.b64decode(json.loads(backup.read_bytes())["payload"]))
    assert all(payload["tables"][name] == [] for name in auth_rows)

    # A backup written before this fix can contain active local credentials.
    payload["tables"].update(auth_rows)
    body = json.dumps(payload).encode()
    backup.write_text(json.dumps({
        "sha256": hashlib.sha256(body).hexdigest(),
        "payload": base64.b64encode(body).decode(),
    }))
    destination = tmp_path / "restored"
    await import_bundle(backup, destination)
    with sqlite3.connect(destination / "jobpilot.sqlite") as conn:
        for name in auth_rows:
            assert conn.execute(f"SELECT COUNT(*) FROM {name}").fetchone() == (0,)


async def test_acceptance_interrupted_import_preserves_source_and_recovers(tmp_path, monkeypatch):
    import json
    from contextlib import asynccontextmanager
    from sqlalchemy.ext.asyncio import create_async_engine
    from app.standalone import migrate

    source = tmp_path / 'independent-source'
    source.mkdir(mode=0o700)
    upgrade_database(source / 'jobpilot.sqlite')
    config = source / 'standalone.json'
    config.write_text(json.dumps({'schema': 1, 'LLM_PROVIDER': 'fake'}))
    identifier = uuid4()
    engine = create_async_engine('sqlite+aiosqlite:///' + str(source / 'jobpilot.sqlite'))
    async with engine.begin() as conn:
        await conn.execute(Position.__table__.insert().values(
            id=identifier, jd_text='独立验收合成岗位', title='切换前仍可读取'))
    await engine.dispose()
    checkpoint_url = 'sqlite:///' + str(source / 'checkpoints.sqlite')
    async with checkpoint_context(checkpoint_url) as saver:
        await saver.setup()
        initial = {'configurable': {'thread_id': 'independent-interrupted', 'checkpoint_ns': 'nested'}}
        parent = await saver.aput(initial, empty_checkpoint(), {'source': 'input', 'step': 0, 'parents': {}}, {})
        child = await saver.aput(parent, empty_checkpoint(), {'source': 'loop', 'step': 1, 'parents': {}}, {})
        await saver.aput_writes(child, [('independent', {'$type': 'bytes', 'value': '普通 JSON'})], 'task-two')
    backup = tmp_path / 'independent-backup.json'
    await migrate.export_bundle(config, backup)
    destination = tmp_path / 'independent-target'

    @asynccontextmanager
    async def interrupted_checkpoint(_url):
        raise RuntimeError('independent_checkpoint_interruption')
        yield

    with monkeypatch.context() as patch:
        patch.setattr(migrate, 'checkpoint_context', interrupted_checkpoint)
        with pytest.raises(RuntimeError, match='independent_checkpoint_interruption'):
            await migrate.import_bundle(backup, destination)
    assert not destination.exists()
    assert not list(tmp_path.glob('independent-target.importing-*'))
    with sqlite3.connect(source / 'jobpilot.sqlite') as conn:
        assert conn.execute('SELECT title FROM positions WHERE id=?', (identifier.hex,)).fetchone() == ('切换前仍可读取',)
    await migrate.import_bundle(backup, destination)
    with sqlite3.connect(destination / 'jobpilot.sqlite') as conn:
        assert conn.execute('SELECT enabled,emergency_stopped FROM automation_settings').fetchone() == (0, 1)
    async with checkpoint_context('sqlite:///' + str(destination / 'checkpoints.sqlite')) as saver:
        recovered = await saver.aget_tuple(child)
        assert recovered.parent_config == parent
        assert recovered.pending_writes == [('task-two', 'independent', {'$type': 'bytes', 'value': '普通 JSON'})]
    with pytest.raises(ValueError, match='target_already_exists'):
        await migrate.import_bundle(backup, destination)


async def test_acceptance_provider_crash_retains_budget_and_releases_writer(client):
    from test_automation_invariants import configure, seed_evaluation
    from app.automation.service import analyze_inbound_content
    from app.models import AutomationLLMUsage

    await configure(client)
    position_id, _ = await seed_evaluation()
    calls = 0

    class InterruptedProvider:
        async def generate(self, **_kwargs):
            nonlocal calls
            calls += 1
            # The model call must not hold the database writer reservation.
            async with SessionFactory() as competing:
                assert await competing.get(Position, position_id)
            raise RuntimeError('independent_provider_interrupted')

    arguments = dict(position_id=position_id, body='合成独立消息',
                     platform_time=datetime.now(UTC), source_ref='independent-crash-budget')
    async with SessionFactory() as session:
        with pytest.raises(RuntimeError, match='independent_provider_interrupted'):
            await analyze_inbound_content(session, get_settings(), InterruptedProvider(), **arguments)
    async with SessionFactory() as session:
        debit = await session.scalar(select(AutomationLLMUsage).where(
            AutomationLLMUsage.source_ref == 'independent-crash-budget'))
        assert debit.status == 'reserved' and debit.provider_requests > 0
        assert debit.input_tokens + debit.output_tokens > 0
        await session.rollback()
        intent, candidate = await analyze_inbound_content(session, get_settings(), InterruptedProvider(), **arguments)
        assert intent.intent == 'unknown' and candidate is None
    assert calls == 1


def test_acceptance_legacy_source_requires_import_but_current_config_needs_no_key(tmp_path):
    import json
    from app.standalone.entry import configure
    (tmp_path / '.env').write_text('SYNTHETIC_LEGACY=1\n')
    with pytest.raises(RuntimeError, match='legacy_migration_required'):
        configure(tmp_path)
    assert not (tmp_path / 'standalone.json').exists()
    (tmp_path / 'standalone.json').write_text(json.dumps({'schema': 1}))
    from unittest.mock import patch
    import os
    with patch.dict(os.environ):
        assert configure(tmp_path)['schema'] == 1
    assert not (tmp_path / 'jobpilot.sqlite').exists()


@pytest.mark.parametrize('preferences', [
    {}, {'locations': None}, {'locations': {}},
    {'locations': {'value': None}}, {'locations': {'value': []}},
])
async def test_acceptance_default_profile_location_message_remains_unknown(preferences):
    from app.automation.schemas import InboundIntent
    from app.providers.fake import FakeProvider

    result = await FakeProvider().generate(
        schema=InboundIntent,
        system_prompt='synthetic independent acceptance',
        payload={'body': '你好，方便了解一下工作地点偏好吗？',
                 'profile': {'preferences': preferences}},
        remaining_input_tokens=10000,
        remaining_output_tokens=10000,
        remaining_requests=1,
    )
    assert result.value.intent == 'location'
    assert result.value.proposed_reply is None
    assert result.value.claims == []


async def test_acceptance_default_profile_known_location_retains_evidence():
    from app.automation.schemas import InboundIntent
    from app.providers.fake import FakeProvider

    result = await FakeProvider().generate(
        schema=InboundIntent,
        system_prompt='synthetic independent acceptance',
        payload={'body': '你好，方便了解一下工作地点偏好吗？',
                 'profile': {'preferences': {'locations': {'value': ['合成城市']}}}},
        remaining_input_tokens=10000,
        remaining_output_tokens=10000,
        remaining_requests=1,
    )
    assert result.value.intent == 'location'
    assert result.value.proposed_reply == '我的地点偏好是合成城市。'
    assert [claim.model_dump() for claim in result.value.claims] == [
        {'text': '合成城市', 'source_path': 'preferences.locations.value'},
    ]
