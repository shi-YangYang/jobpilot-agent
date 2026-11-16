from __future__ import annotations

import json
from pathlib import Path

from app.main import app


def main() -> None:
    api_root = Path(__file__).resolve().parents[1]
    # Compose mounts the API at /app and the Web contract at /frontend.
    web_root = Path("/frontend") if api_root == Path("/app") else api_root.parent / "web"
    target = web_root / "openapi.json"
    target.write_text(
        json.dumps(app.openapi(), ensure_ascii=False, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
