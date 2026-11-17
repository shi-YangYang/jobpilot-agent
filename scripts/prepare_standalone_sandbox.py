"""Prepare the product-only macOS sandbox; Playwright remains outside it."""
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys

repo=Path(__file__).resolve().parents[1]
candidate=Path(sys.argv[1]).resolve()
evidence=Path(sys.argv[2]).resolve()
profile=evidence/'product.sb'
loader=evidence/'playwright-electron-loader.cjs'
shutil.copyfile(repo/'apps/desktop/node_modules/playwright-core/lib/server/electron/loader.js',loader)
home=Path.home()
denied=[repo,home/'.docker',home/'Library/Containers/com.docker.docker',home/'Library/Application Support/JobPilot Companion',Path('/opt/homebrew'),Path('/usr/local'),Path('/Library/Frameworks/Python.framework')]
sockets=[str(home/'.docker/run/docker.sock'),'/var/run/docker.sock','/private/var/run/docker.sock']
body=['(version 1)','(allow default)']
body += ['(deny file-read* (subpath '+json.dumps(str(item))+'))' for item in denied]
body += ['(deny file-read* (literal '+json.dumps(item)+'))' for item in sockets]
body += ['(deny network-outbound (literal '+json.dumps(item)+'))' for item in sockets]
body += ['(deny process-exec (regex #".*/(python[0-9.]*|pip[0-9.]*|uv|docker|node|pnpm)$"))',
         '(deny network-outbound (remote ip))','(allow network-outbound (remote ip "localhost:*"))']
# Seatbelt profiles cannot be nested. Only the exact packaged Chromium helper
# executables leave the harness profile so Chromium can install its own sandbox.
# Electron's main process and the Python backend keep the harness restrictions;
# no --no-sandbox flag or application security preference is changed.
helpers=sorted((candidate/'Contents/Frameworks').glob('JobPilotCompanion Helper*.app/Contents/MacOS/JobPilotCompanion Helper*'))
if not helpers or any(not helper.is_file() for helper in helpers):
    raise SystemExit('packaged_chromium_helpers_missing')
for helper in helpers:
    body.append('(allow process-exec (literal '+json.dumps(str(helper))+') (with no-sandbox))')
profile.write_text('\n'.join(body)+'\n')
launcher=evidence/'launch-sandboxed'
executable=candidate/'Contents/MacOS/JobPilotCompanion'
launcher.write_text('#!/bin/sh\nset -eu\ncd '+shlex.quote(str(evidence))+'\n'+
    'if [ "${1-}" = "-r" ]; then\n  shift 2\n  set -- -r '+shlex.quote(str(loader))+' "$@"\nfi\n'+
    'exec /usr/bin/sandbox-exec -f '+shlex.quote(str(profile))+' '+shlex.quote(str(executable))+' "$@"\n')
launcher.chmod(0o700)
prefix=['/usr/bin/sandbox-exec','-f',str(profile)]
env={'PATH':'/usr/bin:/bin','HOME':str(home)}
probes=[('source-denied',['/bin/cat',str(repo/'README.md')],False),
        ('system-python-denied',['/usr/bin/python3','--version'],False),
        ('docker-socket-denied',['/usr/bin/curl','--max-time','2','--unix-socket',str(home/'.docker/run/docker.sock'),'http://localhost/_ping'],False),
        ('bundled-runtime-allowed',[str(candidate/'Contents/Resources/runtime/backend/jobpilot-backend'),'--runtime-info'],True)]
results=[]
baseline=subprocess.run(['/usr/bin/curl','--silent','--show-error','--max-time','2','--unix-socket',str(home/'.docker/run/docker.sock'),'http://localhost/_ping'],env=env,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
results.append({'probe':'docker-socket-outside-sandbox','exit':baseline.returncode,'available':baseline.stdout.strip()=='OK'})
for name,command,success in probes:
    result=subprocess.run(prefix+command,env=env,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    if (result.returncode==0)!=success: raise SystemExit('sandbox_probe_failed: '+name)
    results.append({'probe':name,'exit':result.returncode,'stderr':result.stderr[:500]})
(evidence/'sandbox-probes.json').write_text(json.dumps(results,indent=2))
(evidence/'sandbox-boundary.json').write_text(json.dumps({
    'outer_profile': ['electron_main', 'bundled_backend'],
    'chromium_own_sandbox_helpers': [str(helper) for helper in helpers],
    'chromium_sandbox_disabled': False,
},indent=2))
print('main/backend sandbox denies source, system Python, Docker socket; packaged Chromium helpers retain their own sandbox')
