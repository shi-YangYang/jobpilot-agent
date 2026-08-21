# Tests

跨前后端测试、端到端验收脚本和共享合成测试数据统一存放于本目录。

模块内部单元测试可以与源码共置，但必须在对应 Technical Plan 中说明。所有测试和验收数据必须为合成数据，不得包含真实求职者信息。

已确认的测试基线：

- 后端：pytest + AnyIO + HTTPX，集成测试使用真实 PostgreSQL；
- 前端：Vitest + Vue Test Utils + MSW；
- 端到端：Playwright + 完整容器栈 + Fake `LLMProvider`；
- 首版 CI 浏览器目标：Chromium；
- 真实模型调用不进入普通 CI，只能作为手动启用的 Smoke Test。

测试工具链通过 Docker 构建目标或 Docker Compose 运行。禁止使用 SQLite 代替 PostgreSQL 集成测试。具体测试目录、Fixture、命令和 Spec 验收映射由相应 Technical Plan 确定。

完整约束见 [`/constitution/tech-stack.md`](../constitution/tech-stack.md) 和 [`DEC-005`](../.ai/decisions/DEC-005-quality-testing-and-release.md)。
