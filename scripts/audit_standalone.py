"""Fail closed on embedded build outputs, external dylibs or private files."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import shutil

root=Path(sys.argv[1]).resolve()
failures=[]
binaries=[]
asar_path=root/'Contents/Resources/app.asar'
asar_module=Path(__file__).resolve().parents[1]/'apps/desktop/node_modules/@electron/asar'
# Read the archive directory through the build's existing ASAR implementation.
# Files hidden inside app.asar are invisible to the filesystem walk below.
asar_probe=r'''
const asar = require(process.argv[1]);
const archive = process.argv[2];
const entries = asar.listPackage(archive).map((name) => name.replace(/^\//, ""));
const generated = entries.filter((name) =>
  name === "out" || name.startsWith("out/") ||
  name.split("/").some((part) => /\.(app|dmg)$/i.test(part)));
const privateFiles = entries.filter((name) => {
  const basename = name.split("/").at(-1);
  return [".env", "standalone.json", "companion-refresh.bin"].includes(basename) ||
    /\.(sqlite|db)$/i.test(basename);
});
const required = ["package.json", "dist/src/main.js", "src/bootstrap.html",
  "dist/src/bootstrap.js", "src/control.html", "dist/src/control.js", "dist/src/preload.js",
  "dist/src/headless-search.js", "dist/src/connectors/boss/headless-browser.js",
  "node_modules/playwright-core/package.json"];
const missing = required.filter((name) => !entries.includes(name));
const forbidden = ["dist/src/connectors/boss/protocol-search.js"];
const forbiddenPresent = forbidden.filter((name) => entries.includes(name));
let payloadBytes = 0;
for (const name of entries) {
  const entry = asar.statFile(archive, name, false);
  if (typeof entry.size === "number") payloadBytes += entry.size;
}
console.log(JSON.stringify({entries: entries.length, payload_bytes: payloadBytes,
  generated_count: generated.length, generated_examples: generated.slice(0, 5),
  private_count: privateFiles.length, missing_required: missing,
  forbidden_present: forbiddenPresent}));
'''
asar_result=subprocess.run(['node','-e',asar_probe,str(asar_module),str(asar_path)],
    capture_output=True,text=True)
asar_summary={}
if asar_result.returncode:
    failures.append('app.asar: archive_unreadable')
else:
    asar_summary=json.loads(asar_result.stdout)
    if asar_summary['generated_count']:
        failures.append('app.asar: embedded_build_outputs')
    if asar_summary['private_count']:
        failures.append('app.asar: private_files')
    if asar_summary['missing_required']:
        failures.append('app.asar: missing_required_resources')
    if asar_summary['forbidden_present']:
        failures.append('app.asar: forbidden_protocol_connector')
for file in root.rglob('*'):
    if file.is_symlink() and not file.resolve().is_relative_to(root): failures.append(str(file))
    if not file.is_file(): continue
    if file.name in ('.env','standalone.json','companion-refresh.bin') or file.suffix in ('.sqlite','.db'):
        failures.append(str(file))
    with file.open('rb') as stream: magic=stream.read(4)
    if magic not in (b'\xcf\xfa\xed\xfe',b'\xfe\xed\xfa\xcf',b'\xca\xfe\xba\xbe'): continue
    # Apple's otool parses a trailing '(name)' as an archive member.
    if '(' in file.name:
        with tempfile.NamedTemporaryFile(suffix='.macho') as temporary:
            shutil.copyfile(file,temporary.name)
            deps=subprocess.check_output(['/usr/bin/otool','-L',temporary.name],text=True)
    else:
        deps=subprocess.check_output(['/usr/bin/otool','-L',str(file)],text=True)
    for line in deps.splitlines()[1:]:
        dep=line.strip().split(' (')[0]
        if dep.startswith('/') and not dep.startswith(('/usr/lib/','/System/Library/')):
            failures.append(str(file)+': '+dep)
    binaries.append({'path':str(file.relative_to(root)),'sha256':hashlib.sha256(file.read_bytes()).hexdigest()})
print(json.dumps({'asar':asar_summary,'binaries':binaries,'failures':failures},indent=2))
raise SystemExit(bool(failures))
