#!/usr/bin/env python3
"""Spec006 isolated, reproducible gates. Installation never invokes this script."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import socket
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_PYTHON = "/tmp/jobpilot-spec006/implementation/venv/bin/python"


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["preflight", "test", "build", "accept"])
    parser.add_argument("--scope", choices=["targeted", "components"], default="targeted")
    parser.add_argument("--python", default=os.environ.get("JOBPILOT_BUILD_PYTHON", DEFAULT_PYTHON))
    parser.add_argument("--evidence", default="/tmp/jobpilot-spec006/implementation")
    parser.add_argument("--seed", default="implementation")
    parser.add_argument("--case", default="")
    parser.add_argument("--candidate")
    parser.add_argument("--grep", default="", help="Run only matching existing desktop scenarios")
    parser.add_argument("--stage", choices=["all","backend","electron","audit"], default="all")
    args = parser.parse_args()
    evidence = Path(args.evidence).resolve()
    if not evidence.is_relative_to(Path("/tmp/jobpilot-spec006").resolve()):
        parser.error("evidence must be isolated under /tmp/jobpilot-spec006/")
    evidence.mkdir(parents=True, exist_ok=True, mode=0o700)
    env = dict(os.environ, DATABASE_URL="sqlite+aiosqlite:///" + str(evidence / "test.sqlite"),
               CHECKPOINT_DATABASE_URL="sqlite:///" + str(evidence / "checkpoints.sqlite"),
               JOBPILOT_TEST_DATABASE_SCOPE="isolated_sqlite", JOBPILOT_TEST_SEED=args.seed)
    def run(cmd, cwd=ROOT, extra=None):
        started = time.monotonic()
        result = subprocess.run(cmd, cwd=cwd, env=env | (extra or {}), text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        name = f"{args.command}-{time.time_ns()}.log"
        (evidence / name).write_text(result.stdout)
        print(result.stdout, end="")
        with (evidence / "ledger.jsonl").open("a") as stream:
            stream.write(json.dumps({"command":cmd, "cwd":str(cwd), "exit":result.returncode,
                "seconds":round(time.monotonic()-started,3), "log":name, "seed":args.seed})+"\n")
        if result.returncode: raise SystemExit(result.returncode)
    if args.command == "preflight":
        run([args.python,"-c","import sys, sqlite3, platform, aiosqlite, PyInstaller; assert sys.version_info[:2]==(3,13); print(sys.version, platform.machine(), sqlite3.sqlite_version, PyInstaller.__version__)"])
        run(["node","--version"])
        run(["pnpm","--version"])
        for port in (18096,18097):
            with socket.socket() as sock: sock.bind(("127.0.0.1",port))
        print("isolated ports available; no Docker required")
    elif args.command == "test":
        cases = ["tests/test_sqlite_runtime.py"] if args.scope == "targeted" else ["tests/test_api_integration.py", "tests/test_companion_pairing.py", "tests/test_automation_invariants.py", "tests/test_product_simplification.py"]
        cases = [c for c in cases if (ROOT / "apps/api" / c).exists()]
        run([args.python,"-m","pytest",*cases,*(["-k",args.case] if args.case else [])], ROOT/"apps/api")
        if args.scope == "components":
            run([args.python,"-m","ruff","check","app"],ROOT/"apps/api")
            run([args.python,"-m","pyright","--pythonpath",args.python],ROOT/"apps/api")
            run(["pnpm","exec","vitest","run","tests/desktop-runtime.spec.ts","tests/runtime-manifest.spec.ts","tests/desktop-lifecycle.spec.ts","tests/desktop-security.spec.ts","tests/ipc-access.spec.ts","tests/resources.spec.ts","tests/standalone-runtime.spec.ts"],ROOT/"apps/desktop")
            run(["pnpm","typecheck"],ROOT/"apps/desktop")
    elif args.command == "build":
        resources=evidence/"resources"
        resources.mkdir(exist_ok=True)
        if args.stage == "all":
            run(["pnpm","build"], ROOT/"apps/web")
        if args.stage in ("all", "backend"):
            run([args.python,"-m","PyInstaller","--noconfirm","--clean","--onedir","--name","jobpilot-backend","--distpath",str(resources),"--workpath",str(evidence/"pyinstaller"),"--specpath",str(evidence),"--collect-all","langgraph","--collect-all","langchain_core","--collect-all","langgraph.checkpoint.sqlite","--collect-submodules","app","--hidden-import","sqlalchemy.dialects.sqlite.aiosqlite","--hidden-import","sqlalchemy.dialects.sqlite.pysqlite","--add-data",f"{ROOT/'apps/api/migrations_sqlite'}:migrations_sqlite","--add-data",f"{ROOT/'apps/web/dist'}:web","standalone_entry.py"], ROOT/"apps/api")
            target=resources/"backend"
            if target.exists(): shutil.rmtree(target)
            (resources/"jobpilot-backend").rename(target)
            run([str(target/"jobpilot-backend"),"--runtime-info"])
            run([args.python,str(ROOT/"scripts/probe_standalone_backend.py"),str(target/"jobpilot-backend"),str(evidence/("backend-probe-"+str(time.time_ns())))])
            (resources/"runtime-manifest.json").write_text(json.dumps({"schema_version":1,"app_version":"0.3.0","runtime_kind":"standalone","frontend_origin":"http://127.0.0.1:8080"}))
            run([args.python,str(ROOT/"scripts/standalone_licenses.py"),str(resources/"THIRD_PARTY_LICENSES.txt")])
        output=evidence/"electron-out"
        if args.stage != "audit":
            run(["pnpm","make","--arch=arm64"],ROOT/"apps/desktop",{"JOBPILOT_STANDALONE_RESOURCES":str(resources),"JOBPILOT_DESKTOP_OUT_DIR":str(output)})
        run([args.python,str(ROOT/"scripts/audit_standalone.py"),str(output/"JobPilotCompanion-darwin-arm64/JobPilotCompanion.app")])
        artifacts=[]
        checksums=[]
        for file in sorted((output/"make").rglob("*.dmg")):
            digest=sha256_file(file)
            artifacts.append({"path":str(file),"bytes":file.stat().st_size,"sha256":digest})
            checksums.append(f"{digest}  {file.name}")
        if not artifacts:
            raise SystemExit("standalone build produced no DMG")
        (evidence/"artifacts.json").write_text(json.dumps(artifacts,indent=2)+"\n")
        (evidence/"SHA256SUMS.txt").write_text("\n".join(checksums)+"\n")
        print(json.dumps(artifacts,indent=2))
    else:
        if not args.candidate or not Path(args.candidate).is_absolute(): parser.error("absolute candidate required")
        copy=evidence/"candidate"/Path(args.candidate).name
        if copy.exists(): parser.error("candidate copy already exists; choose fresh evidence directory")
        copy.parent.mkdir(exist_ok=True)
        shutil.copytree(args.candidate,copy,symlinks=True)
        run([args.python,str(ROOT/"scripts/prepare_standalone_sandbox.py"),str(copy),str(evidence)])
        run(["pnpm","exec","playwright","test","-c","playwright.config.ts","standalone.e2e.ts",*(["--grep",args.grep] if args.grep else [])],ROOT/"apps/desktop",{"JOBPILOT_STANDALONE_CANDIDATE":str(copy),"JOBPILOT_STANDALONE_EVIDENCE":str(evidence),"JOBPILOT_STANDALONE_LAUNCHER":str(evidence/"launch-sandboxed"),"JOBPILOT_TEST_SEED":args.seed})

if __name__ == "__main__": main()
