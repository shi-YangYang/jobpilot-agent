# Tests

跨前后端测试、端到端验收脚本和共享合成测试数据统一存放于本目录。

模块内部单元测试可以与源码共置，但必须在对应 Technical Plan 中说明。所有测试和验收数据必须为合成数据，不得包含真实求职者信息。

已确认的测试基线：

- 后端：pytest + AnyIO + HTTPX，集成测试使用真实 PostgreSQL；
- 前端：Vitest + Vue Test Utils + MSW；
- 端到端：Playwright + 完整容器栈 + Fake `LLMProvider`；
- 首版 CI 浏览器目标：Chromium；
- 真实模型调用不进入普通 CI，只能作为手动启用的 Smoke Test。

测试工具链通过 Docker 构建目标或 Docker Compose 运行。禁止使用 SQLite 代替 PostgreSQL 集成测试。后端测试位于 `apps/api/tests/`，前端组件测试位于 `apps/web/tests/`，端到端规格位于 `tests/e2e/`。

在仓库根目录运行以下独立容器栈（端口 18080 须空闲）。测试仅使用 Fake Provider 和合成密钥，不读取用户 `.env`：

```sh
(
set -e
export POSTGRES_DB=jobpilot POSTGRES_USER=jobpilot POSTGRES_PASSWORD=jobpilot_local_only
export DATABASE_URL=postgresql+asyncpg://jobpilot:jobpilot_local_only@db:5432/jobpilot
export CHECKPOINT_DATABASE_URL='postgresql://jobpilot:jobpilot_local_only@db:5432/jobpilot?sslmode=disable'
export LLM_PROVIDER=fake LLM_API_KEY= LLM_BASE_URL=https://provider.invalid
export AUTOMATION_MASTER_KEY=am9icGlsb3Qtc3BlYzAwMy10ZXN0LWtleS0wMDAwMDA=
export JOBPILOT_PORT=18080
# 退出时只清理本次测试 project；保留构建或测试的失败退出码。
trap 'docker compose --project-name jobpilot-web-e2e --env-file .env.example -f compose.yaml down --volumes' EXIT
# db 仅在容器网络中开放，保持一个应用 Worker。
docker compose --project-name jobpilot-web-e2e --env-file .env.example -f compose.yaml up -d --build --wait
docker compose --project-name jobpilot-web-e2e --env-file .env.example -f compose.yaml --profile test run --rm e2e
)
```

完整约束见 [`/constitution/tech-stack.md`](../constitution/tech-stack.md) 和 [`DEC-005`](../.ai/decisions/DEC-005-quality-testing-and-release.md)。
