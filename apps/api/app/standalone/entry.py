"""Private pipe launcher. Never accepts credentials via argv or environment."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import os
import secrets
import sys
import threading
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

from fastapi import Request
from fastapi.responses import FileResponse, JSONResponse
from starlette.responses import Response


def lock_directory(directory: Path) -> Any:
    handle = (directory / "backend.lock").open("a+b")
    if sys.platform == "win32":
        import msvcrt

        handle.write(b"0")
        handle.flush()
        handle.seek(0)
        msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
    else:
        import fcntl

        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    return handle


def configure(directory: Path) -> dict[str, Any]:
    config_path = directory / "standalone.json"
    if not config_path.exists():
        if (directory / ".env").exists() or (directory / "jobpilot.sqlite").exists():
            raise RuntimeError("legacy_migration_required")
        config = {
            "schema": 1,
            "AUTOMATION_MASTER_KEY": base64.b64encode(secrets.token_bytes(32)).decode(),
            "LLM_PROVIDER": "fake",
        }
        with config_path.open("x", encoding="utf8") as stream:
            json.dump(config, stream)
        config_path.chmod(0o600)
    config = json.loads(config_path.read_text())
    if (
        config.get("schema") != 1
        or len(base64.b64decode(config["AUTOMATION_MASTER_KEY"], validate=True)) != 32
    ):
        raise RuntimeError("runtime_config_invalid")
    for key, value in config.items():
        if key == "AUTOMATION_MASTER_KEY" or key.startswith("LLM_"):
            os.environ[key] = str(value)
    os.environ.update(
        DATABASE_URL="sqlite+aiosqlite:///" + str(directory / "jobpilot.sqlite"),
        CHECKPOINT_DATABASE_URL="sqlite:///" + str(directory / "checkpoints.sqlite"),
        DESKTOP_RUNTIME_MANAGED="true",
        MANUAL_PAIRING_ENABLED="false",
    )
    return config


async def serve(options: dict[str, Any], directory: Path) -> None:
    from urllib.parse import urlsplit

    import uvicorn

    from app.automation.auth import provision_companion_credential
    from app.automation.service import validate_desktop_encryption_key
    from app.core.config import get_settings
    from app.core.database import SessionFactory
    from app.main import app

    origin = str(options["origin"])
    url = urlsplit(origin)
    if url.scheme != "http" or url.hostname != "127.0.0.1" or not url.port:
        raise RuntimeError("runtime_origin_invalid")
    app.state.standalone_config_path = directory / "standalone.json"
    management = options["management"]
    static = await asyncio.to_thread(lambda: Path(__file__).resolve().parents[2] / "web")

    @app.middleware("http")
    async def local_only(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        if (
            request.headers.get("host") != url.netloc
            or request.headers.get("origin", origin) != origin
            or request.headers.get("sec-fetch-site") == "cross-site"
        ):
            return JSONResponse({"detail": "local_origin_required"}, status_code=403)
        return await call_next(request)

    @app.get("/__desktop/identity", include_in_schema=False)
    async def identity(request: Request) -> JSONResponse:
        challenge = request.headers.get("x-jobpilot-challenge", "")
        supplied = request.headers.get("x-jobpilot-proof", "")
        expected = hmac.new(
            management.encode(), ("request:" + challenge).encode(), hashlib.sha256
        ).hexdigest()
        if len(challenge) != 64 or not secrets.compare_digest(supplied, expected):
            return JSONResponse({"detail": "forbidden"}, status_code=403)
        worker = getattr(app.state, "worker", None)
        proof = hmac.new(
            management.encode(), ("response:" + challenge).encode(), hashlib.sha256
        ).hexdigest()
        return JSONResponse({"proof": proof, "ready": bool(worker and worker.ready)})

    @app.get("/{asset:path}", include_in_schema=False)
    def asset_file(asset: str) -> Response:
        if asset == "api" or asset.startswith(("api/", "__desktop/")):
            return JSONResponse({"detail": "Not Found"}, status_code=404)
        candidate = (static / asset).resolve()
        if not candidate.is_relative_to(static.resolve()) or any(
            part.startswith(".") for part in Path(asset).parts
        ):
            return JSONResponse({"detail": "Not Found"}, status_code=404)
        if not candidate.is_file():
            candidate = static / "index.html"
        return FileResponse(candidate)

    async with SessionFactory() as session:
        await validate_desktop_encryption_key(session, get_settings())
        token = await provision_companion_credential(
            session,
            get_settings(),
            device_id=options["device_id"],
            device_label="JobPilot Desktop",
        )
    print(token.model_dump_json(), flush=True)
    app.state.standalone_handlers = (local_only, identity, asset_file)
    server = uvicorn.Server(
        uvicorn.Config(app, host="127.0.0.1", port=url.port, log_level="warning", access_log=False)
    )

    # EOF also closes the backend when Electron crashes; no process-name killing.
    def watch_parent() -> None:
        sys.stdin.readline()
        server.should_exit = True

    threading.Thread(target=watch_parent, daemon=True).start()
    await server.serve()


def main() -> None:
    os.umask(0o077)
    options = json.loads(sys.stdin.readline())
    directory = Path(options["data_dir"]).resolve()
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    lock = lock_directory(directory)
    try:
        configure(directory)
        # CWD is private user data; Pydantic must never read a developer .env.
        os.chdir(directory)
        from app.core.sqlite_migrations import upgrade_database

        upgrade_database(directory / "jobpilot.sqlite")
        asyncio.run(serve(options, directory))
    finally:
        lock.close()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("standalone_start_failed", file=sys.stderr)
        raise SystemExit(1) from None
