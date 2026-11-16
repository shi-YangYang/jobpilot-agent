# Backend

API 应用位于 `apps/api/`。已经确认的基础技术栈包括：

- Python 3.13、uv、FastAPI、Pydantic 和 `pydantic-settings`；
- PostgreSQL、SQLAlchemy 2.0、Alembic、asyncpg 和端到端异步 I/O；
- 按业务能力组织的模块化单体；
- 单一 LangGraph Workflow、PostgreSQL Checkpointer 和项目自有 `LLMProvider` Protocol；
- PostgreSQL 持久化异步任务，默认单 Worker；
- Ruff、Pyright、pytest、AnyIO 和 HTTPX。

业务表由 `migrations/versions/0001_initial.py` 创建，LangGraph Checkpointer 在应用启动时通过官方 `setup()` 管理自己的表。容器入口先执行 `alembic upgrade head`，再启动 API 与数据库任务 Worker。

以下命令在仓库根目录运行，使用独立的 `jobpilot-api-check` project 和合成配置。质量门禁只常驻 PostgreSQL，并通过一次性
Backend 容器运行；不要在常驻应用 Worker 的容器内执行集成测试：

```sh
docker compose --project-name jobpilot-api-check --env-file .env.example -f compose.yaml -f compose.spec003.yaml build backend
docker compose --project-name jobpilot-api-check --env-file .env.example -f compose.yaml -f compose.spec003.yaml up -d --wait db
docker compose --project-name jobpilot-api-check --env-file .env.example -f compose.yaml -f compose.spec003.yaml run --rm --no-deps backend uv run ruff format --check .
docker compose --project-name jobpilot-api-check --env-file .env.example -f compose.yaml -f compose.spec003.yaml run --rm --no-deps backend uv run ruff check .
docker compose --project-name jobpilot-api-check --env-file .env.example -f compose.yaml -f compose.spec003.yaml run --rm --no-deps backend uv run pyright
docker compose --project-name jobpilot-api-check --env-file .env.example -f compose.yaml -f compose.spec003.yaml run --rm --no-deps backend uv run pytest
docker compose --project-name jobpilot-api-check --env-file .env.example -f compose.yaml -f compose.spec003.yaml run --rm --no-deps backend uv run python -m scripts.export_openapi
```

集成测试必须连接真实 PostgreSQL。默认演示与 CI 使用 Fake Provider；真实 Provider 只允许显式 Smoke Test。

完整约束见 [`/constitution/tech-stack.md`](../../constitution/tech-stack.md)、[`DEC-003`](../../.ai/decisions/DEC-003-api-and-job-architecture.md) 和 [`DEC-004`](../../.ai/decisions/DEC-004-llm-workflow-boundaries.md)。
