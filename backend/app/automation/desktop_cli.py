from __future__ import annotations

import argparse
import asyncio
import re
import sys

from app.automation.auth import provision_companion_credential
from app.core.config import get_settings
from app.core.database import SessionFactory
from app.core.errors import AppError

DEVICE_PATTERN = re.compile(r"^[0-9A-Za-z._:-]{8,120}$")


async def _provision(device_id: str) -> int:
    if not DEVICE_PATTERN.fullmatch(device_id):
        print("desktop_device_id_invalid", file=sys.stderr)
        return 2
    try:
        async with SessionFactory() as session:
            token = await provision_companion_credential(
                session,
                get_settings(),
                device_id=device_id,
                device_label="JobPilot Windows Desktop",
            )
    except AppError as error:
        print(error.code, file=sys.stderr)
        return 1
    except Exception:
        print("desktop_credential_provision_failed", file=sys.stderr)
        return 1
    print(token.model_dump_json())
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("command", choices=("provision",))
    parser.add_argument("--device-id", required=True)
    arguments = parser.parse_args()
    return asyncio.run(_provision(arguments.device_id))


if __name__ == "__main__":
    raise SystemExit(main())
