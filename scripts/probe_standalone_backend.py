"""G3 packaged backend dependency and pipe smoke, never a product G4."""
import json
import hmac
import hashlib
import os
from pathlib import Path
import secrets
import subprocess
import sys
import time
import urllib.request

executable=Path(sys.argv[1]).resolve()
root=Path(sys.argv[2]).resolve()
if not root.is_relative_to(Path('/tmp/jobpilot-spec006').resolve()) or root.exists():
    raise SystemExit('fresh isolated directory required')
root.mkdir(parents=True,mode=0o700)
secret=secrets.token_hex(32)
origin='http://127.0.0.1:18096'
opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
child=subprocess.Popen([str(executable)],cwd=root,env={'PATH':'/usr/bin:/bin','HOME':str(root),'LANG':'en_US.UTF-8'},stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
try:
    child.stdin.write(json.dumps({'data_dir':str(root/'runtime'),'origin':origin,'management':secret,'device_id':'synthetic-spec006-probe'})+'\n')
    child.stdin.flush()
    for _ in range(300):
        if child.poll() is not None:
            # Only exception type/trace paths are debug evidence; no application rows.
            print(child.stderr.read())
            raise SystemExit('bundled_backend_exited')
        try:
            challenge=secrets.token_hex(32)
            proof=hmac.new(secret.encode(),('request:'+challenge).encode(),hashlib.sha256).hexdigest()
            expected=hmac.new(secret.encode(),('response:'+challenge).encode(),hashlib.sha256).hexdigest()
            req=urllib.request.Request(origin+'/__desktop/identity',headers={'X-JobPilot-Challenge':challenge,'X-JobPilot-Proof':proof})
            with opener.open(req,timeout=1) as response: status=json.load(response)
            if status['proof']==expected and status['ready']: break
        except (OSError,ValueError) as error:
            last_error=type(error).__name__
        time.sleep(.1)
    else: raise SystemExit('bundled_backend_timeout: '+str(locals().get('last_error','identity_or_ready_mismatch')))
    with opener.open(origin+'/api/health/ready') as response: assert json.load(response)['status']=='ok'
    with opener.open(origin+'/') as response: assert b'<div id="app">' in response.read()
    child.stdin.close()
    assert child.wait(timeout=15)==0
    print('bundled_backend_ready_static_ok_pipe_shutdown_ok')
finally:
    if child.poll() is None:
        child.terminate()
        child.wait(timeout=15)
