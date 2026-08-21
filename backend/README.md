# Backend

后端业务代码目录。已经确认的基础技术栈包括：

- Python 3.13、uv、FastAPI、Pydantic 和 `pydantic-settings`；
- PostgreSQL、SQLAlchemy 2.0、Alembic、asyncpg 和端到端异步 I/O；
- 按业务能力组织的模块化单体；
- 单一 LangGraph Workflow、PostgreSQL Checkpointer 和项目自有 `LLMProvider` Protocol；
- PostgreSQL 持久化异步任务，默认单 Worker；
- Ruff、Pyright、pytest、AnyIO 和 HTTPX。

当前尚未初始化工程。只有相关 Spec 获得用户批准、Technical Plan 完成且协调开发 Agent 创建实施 Agent 后，才可以在本目录开始业务实现。

后端在开发和运行环境中均通过 Docker 启动。初始化后的运行、迁移、测试和开发命令应同步到根目录 `AGENTS.md` 或本目录的局部 `AGENTS.md`。

完整约束见 [`/constitution/tech-stack.md`](../constitution/tech-stack.md)、[`DEC-003`](../.ai/decisions/DEC-003-api-and-job-architecture.md) 和 [`DEC-004`](../.ai/decisions/DEC-004-llm-workflow-boundaries.md)。
