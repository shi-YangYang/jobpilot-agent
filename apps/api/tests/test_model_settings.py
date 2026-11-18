import json
import stat
import pytest
from app.main import app
from app.standalone.model_settings import Probe
from app.providers.base import ProviderResult, Usage
pytestmark=pytest.mark.anyio

async def test_configuration_probe_write_and_privacy(client,tmp_path,monkeypatch):
    path=tmp_path/'standalone.json'
    original={"schema":1,"AUTOMATION_MASTER_KEY":"synthetic-kept","LLM_PROVIDER":"fake","other":42}
    path.write_text(json.dumps(original))
    monkeypatch.setattr(app.state,'standalone_config_path',path,raising=False)
    payload={"provider":"openai-compatible","model":"deepseek-flash","base_url":"https://api.deepseek.com","api_key":"synthetic-key"}
    async def generated(self,**kwargs):
        assert self.api_key=='synthetic-key' and kwargs['remaining_requests']==3
        return ProviderResult(value=Probe(ok=True),usage=Usage(requests=1))
    monkeypatch.setattr('app.standalone.model_settings.OpenAICompatibleProvider.generate',generated)
    assert (await client.post('/api/model-settings/test',json=payload)).json()['success']
    assert json.loads(path.read_text())==original
    response=await client.put('/api/model-settings',json=payload)
    assert response.status_code==200 and response.json()['restart_required']
    assert 'synthetic-key' not in response.text
    assert json.loads(path.read_text())['AUTOMATION_MASTER_KEY']=='synthetic-kept'
    assert stat.S_IMODE(path.stat().st_mode)==0o600
    payload['api_key']='';await client.put('/api/model-settings',json=payload)
    assert json.loads(path.read_text())['LLM_API_KEY']=='synthetic-key'
    assert 'api_key' not in (await client.get('/api/model-settings')).text
    await client.put('/api/model-settings',json={**payload,'clear_key':True})
    assert 'LLM_API_KEY' not in json.loads(path.read_text())

async def test_non_desktop_and_invalid_url(client):
    assert (await client.put('/api/model-settings',json={"provider":"fake"})).status_code==403
    assert (await client.post('/api/model-settings/test',json={"provider":"fake","base_url":"http://remote.invalid"})).status_code==422

async def test_probe_uses_adapter_compatibility_fallback(client,tmp_path,monkeypatch):
    import httpx
    path=tmp_path/'standalone.json';path.write_text(json.dumps({"schema":1,"LLM_API_KEY":"synthetic","LLM_PROVIDER":"fake","LLM_BASE_URL":"https://synthetic.invalid"}))
    monkeypatch.setattr(app.state,'standalone_config_path',path,raising=False)
    calls=[]
    original=httpx.AsyncClient.post
    async def post(self,url,**kwargs):
        if url!='https://synthetic.invalid/chat/completions':return await original(self,url,**kwargs)
        calls.append(kwargs['json'])
        if len(calls)==1:return httpx.Response(400,json={"error":{"message":"response_format json_schema not supported"}},request=httpx.Request('POST',url))
        return httpx.Response(200,json={"choices":[{"message":{"content":'{"ok":true}'}}],"usage":{"prompt_tokens":20,"completion_tokens":4}},request=httpx.Request('POST',url))
    monkeypatch.setattr(httpx.AsyncClient,'post',post)
    response=await client.post('/api/model-settings/test',json={"provider":"openai-compatible","base_url":"https://synthetic.invalid","model":"synthetic"})
    assert response.json()['success'] and len(calls)==2,response.text

async def test_fresh_runtime_does_not_require_restart(client,tmp_path,monkeypatch):
    path=tmp_path/'standalone.json'
    path.write_text(json.dumps({'schema':1,'LLM_PROVIDER':'fake'}))
    monkeypatch.setattr(app.state,'standalone_config_path',path,raising=False)
    state=(await client.get('/api/model-settings')).json()
    assert state['restart_required'] is False
    assert state['model']=='deepseek-flash'


async def test_acceptance_config_path_rejection_and_active_provider_unchanged(client, tmp_path, monkeypatch, caplog):
    from app.main import settings
    from app.providers.base import ProviderFailure
    path = tmp_path / 'standalone.json'
    original = {'schema':1,'LLM_PROVIDER':'fake','AUTOMATION_MASTER_KEY':'synthetic-master-preserved','other':{'keep':True}}
    path.write_text(json.dumps(original))
    monkeypatch.setattr(app.state, 'standalone_config_path', path, raising=False)
    secret = 'synthetic-acceptance-secret'
    payload = {'provider':'openai-compatible','model':'acceptance-model','base_url':'https://acceptance.invalid','api_key':secret}
    bad = await client.put('/api/model-settings', json={**payload, 'path':str(tmp_path/'unauthorized.json')})
    assert bad.status_code == 422 and secret not in bad.text
    assert json.loads(path.read_text()) == original
    active = (settings.llm_provider, settings.llm_model, settings.llm_api_key, settings.llm_base_url)
    response = await client.put('/api/model-settings', json=payload)
    assert response.status_code == 200 and secret not in response.text
    assert (settings.llm_provider, settings.llm_model, settings.llm_api_key, settings.llm_base_url) == active
    await client.put('/api/model-settings', json={**payload,'api_key':''})
    saved = json.loads(path.read_text())
    assert saved['LLM_API_KEY'] == secret and saved['other'] == original['other']
    assert saved['AUTOMATION_MASTER_KEY'] == original['AUTOMATION_MASTER_KEY']
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    async def fail(self, **kwargs):
        assert kwargs['payload'] == {'test':'synthetic connection probe'}
        assert kwargs['remaining_requests'] == 3
        raise ProviderFailure('synthetic_failure', 'sensitive upstream ' + secret, usage=Usage(requests=1))
    monkeypatch.setattr('app.standalone.model_settings.OpenAICompatibleProvider.generate', fail)
    response = await client.post('/api/model-settings/test', json={**payload,'api_key':''})
    assert response.json()['success'] is False and secret not in response.text
    assert secret not in (await client.get('/api/model-settings')).text
    assert secret not in caplog.text
    assert json.loads(path.read_text()) == saved


async def test_models_all_ids_and_no_save(client, tmp_path, monkeypatch):
    import httpx
    from app.standalone import model_settings
    path = tmp_path / 'standalone.json'
    original = {'schema': 1, 'LLM_BASE_URL': 'https://models.invalid/v1', 'LLM_API_KEY': 'synthetic-list-key'}
    path.write_text(json.dumps(original))
    monkeypatch.setattr(app.state, 'standalone_config_path', path, raising=False)
    calls = []
    def handle(request):
        calls.append(request)
        assert str(request.url) == 'https://models.invalid/v1/models'
        assert request.headers['authorization'] == 'Bearer synthetic-list-key'
        return httpx.Response(200, json={'data': [{'id': 'vendor-a/chat'}, {'id': 'vendor-b/reason', 'other': 42}, {'id': 'vendor-a/chat'}]})
    cls = httpx.AsyncClient
    monkeypatch.setattr(model_settings.httpx, 'AsyncClient', lambda **kwargs: cls(transport=httpx.MockTransport(handle), **kwargs))
    response = await client.post('/api/model-settings/models', json={'base_url': original['LLM_BASE_URL']})
    assert response.json() == {'models': ['vendor-a/chat', 'vendor-b/reason']}
    assert len(calls) == 1 and json.loads(path.read_text()) == original


@pytest.mark.parametrize('operation', ['models', 'test', 'save'])
async def test_changed_address_does_not_reuse_key(client, tmp_path, monkeypatch, operation):
    path = tmp_path / 'standalone.json'
    original = {'schema': 1, 'LLM_BASE_URL': 'https://original.invalid', 'LLM_API_KEY': 'synthetic-original-key'}
    path.write_text(json.dumps(original))
    monkeypatch.setattr(app.state, 'standalone_config_path', path, raising=False)
    payload = {'base_url': 'https://changed.invalid'}
    if operation != 'models': payload['provider'] = 'openai-compatible'
    response = await (client.put('/api/model-settings', json=payload) if operation == 'save' else client.post('/api/model-settings/' + operation, json=payload))
    assert response.status_code == 422 and response.json()['code'] == 'model_address_changed'
    assert 'synthetic-original-key' not in response.text
    assert json.loads(path.read_text()) == original
    if operation == 'save':
        assert (await client.put('/api/model-settings', json={**payload, 'clear_key': True})).status_code == 200
        assert 'LLM_API_KEY' not in json.loads(path.read_text())


@pytest.mark.parametrize('status,body,expected', [(401, {}, 422), (404, {}, 422), (302, {}, 502), (200, {'wrong': []}, 502), (200, {'data':[{'id':''}]}, 502), (200, {'data':[]}, 200)])
async def test_model_list_errors_closed(client, tmp_path, monkeypatch, status, body, expected):
    import httpx
    from app.standalone import model_settings
    path = tmp_path / 'standalone.json'; path.write_text(json.dumps({'schema':1}))
    monkeypatch.setattr(app.state, 'standalone_config_path', path, raising=False)
    count = 0
    def handle(request):
        nonlocal count
        count += 1
        return httpx.Response(status, json=body, headers={'location':'https://untrusted.invalid'})
    cls = httpx.AsyncClient
    monkeypatch.setattr(model_settings.httpx, 'AsyncClient', lambda **kwargs: cls(transport=httpx.MockTransport(handle), **kwargs))
    response = await client.post('/api/model-settings/models', json={'base_url':'https://models.invalid', 'api_key':'synthetic-list-key'})
    assert response.status_code == expected
    assert count == 1 and 'synthetic-list-key' not in response.text


@pytest.mark.parametrize('mode', ['oversize', 'timeout'])
async def test_models_bounded(client, tmp_path, monkeypatch, mode):
    import httpx
    from app.standalone import model_settings
    path = tmp_path / 'standalone.json'; path.write_text(json.dumps({'schema':1}))
    monkeypatch.setattr(app.state, 'standalone_config_path', path, raising=False)
    def handle(request):
        if mode == 'timeout': raise httpx.ReadTimeout('synthetic secret', request=request)
        return httpx.Response(200, content=b' ' * (2 * 1024 * 1024 + 1))
    cls = httpx.AsyncClient
    monkeypatch.setattr(model_settings.httpx, 'AsyncClient', lambda **kwargs: cls(transport=httpx.MockTransport(handle), **kwargs))
    response = await client.post('/api/model-settings/models', json={'base_url':'https://models.invalid', 'api_key':'synthetic-list-key'})
    assert response.status_code == (504 if mode == 'timeout' else 502)
    assert 'synthetic' not in response.text


async def test_unsuccessful_probe_is_not_labeled_success(client, tmp_path, monkeypatch):
    path = tmp_path / 'standalone.json'; path.write_text(json.dumps({'schema': 1}))
    monkeypatch.setattr(app.state, 'standalone_config_path', path, raising=False)
    async def generated(self, **kwargs):
        return ProviderResult(value=Probe(ok=False), usage=Usage(requests=1))
    monkeypatch.setattr('app.standalone.model_settings.OpenAICompatibleProvider.generate', generated)
    response = await client.post('/api/model-settings/test', json={'provider':'openai-compatible', 'api_key':'synthetic-probe-key'})
    assert response.json()['success'] is False
    assert '连接成功' not in response.json()['message']


async def test_spec008_acceptance_new_credentials_target_and_full_catalog(client, tmp_path, monkeypatch, caplog):
    import httpx
    from app.standalone import model_settings
    path = tmp_path / 'standalone.json'
    original = {'schema': 1, 'LLM_BASE_URL': 'https://old-acceptance.invalid/v1', 'LLM_API_KEY': 'synthetic-old-acceptance-key', 'AUTOMATION_MASTER_KEY': 'synthetic-master'}
    path.write_text(json.dumps(original))
    monkeypatch.setattr(app.state, 'standalone_config_path', path, raising=False)
    ids = [f'acceptance-vendor-{i % 3}/model-{i}' for i in range(231)]
    calls = []
    def handle(request):
        calls.append(request)
        assert request.method == 'GET'
        assert str(request.url) == 'https://new-acceptance.invalid/api/v1/models'
        assert request.headers['authorization'] == 'Bearer synthetic-new-acceptance-key'
        return httpx.Response(200, json={'data': [{'id': value, 'vendor_metadata': {'ignored': True}} for value in ids + ids[:3]]})
    cls = httpx.AsyncClient
    monkeypatch.setattr(model_settings.httpx, 'AsyncClient', lambda **kwargs: cls(transport=httpx.MockTransport(handle), **kwargs))
    response = await client.post('/api/model-settings/models', json={'base_url': ' https://new-acceptance.invalid/api/v1/ ', 'api_key': 'synthetic-new-acceptance-key'})
    assert response.status_code == 200
    assert response.json()['models'] == ids
    assert len(calls) == 1 and json.loads(path.read_text()) == original
    assert 'synthetic-new-acceptance-key' not in caplog.text


@pytest.mark.parametrize('mode', ['upstream_echo', 'mixed_invalid'])
async def test_spec008_acceptance_untrusted_catalog_does_not_leak_or_partially_succeed(client, tmp_path, monkeypatch, caplog, mode):
    import httpx
    from app.standalone import model_settings
    path = tmp_path / 'standalone.json'
    original = {'schema': 1, 'LLM_BASE_URL': 'https://acceptance-models.invalid', 'LLM_API_KEY': 'synthetic-acceptance-catalog-secret'}
    path.write_text(json.dumps(original))
    monkeypatch.setattr(app.state, 'standalone_config_path', path, raising=False)
    cls = httpx.AsyncClient
    rows = [{'id': 'valid/model'}, {'id': original['LLM_API_KEY'] if mode == 'upstream_echo' else 123}]
    monkeypatch.setattr(model_settings.httpx, 'AsyncClient', lambda **kwargs: cls(transport=httpx.MockTransport(lambda request: httpx.Response(200, json={'data': rows})), **kwargs))
    response = await client.post('/api/model-settings/models', json={'base_url': original['LLM_BASE_URL']})
    assert response.status_code == 502
    assert 'models' not in response.json()
    assert original['LLM_API_KEY'] not in response.text + caplog.text
    assert json.loads(path.read_text()) == original
