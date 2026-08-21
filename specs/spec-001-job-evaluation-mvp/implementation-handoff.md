# Spec 001 实施交接

## 基本信息

- Spec：`/specs/spec-001-job-evaluation-mvp/spec.md`
- Spec 状态：`Approved`（用户于 2026-08-21 明确要求开始实施）
- Plan：`/specs/spec-001-job-evaluation-mvp/plan.md`
- Agent 角色：实施
- 允许编辑范围：`/backend/`、`/frontend/`、`/tests/`、`/.github/`、根目录容器/配置/README，以及本目录 `implementation-report.md`
- 禁止编辑范围：已批准 Spec、`/constitution/`、`/.ai/decisions/`、`/.ai/rules/`、`/.ai/PROJECT_MEMORY.md`

## 必读文件

### 固定必读

1. `/AGENTS.md`
2. `/constitution/mission.md`
3. `/constitution/roadmap.md`
4. `/constitution/tech-stack.md`
5. `/.ai/PROJECT_MEMORY.md`
6. `/.ai/rules/code-change.md`
7. `/.ai/rules/testing.md`
8. `/.ai/rules/git.md`
9. `/.ai/prompts/implementer.md`
10. `/.ai/prompts/result-report.md`

### 当前任务必读

1. `/specs/spec-001-job-evaluation-mvp/spec.md`
2. `/specs/spec-001-job-evaluation-mvp/plan.md`
3. `/.ai/decisions/DEC-001-local-container-runtime.md` 至 `DEC-005-quality-testing-and-release.md`
4. `/.ai/decisions/DEC-007-initial-user-scope.md` 至 `DEC-011-provider-selection-deferred-to-plan.md`
5. 当前 `git status` 与既有 README

## 目标与范围

- 本轮目标：从空工程实现可通过 Docker Compose 运行的完整岗位评估 MVP；
- 覆盖需求：`FR-001` 至 `FR-011`、`NFR-001` 至 `NFR-005`；
- 覆盖验收：`AC-001` 至 `AC-014`；
- 明确非目标：账号、多租户、自动投递、浏览器插件、Redis/Celery、pgvector、SSE/WebSocket、产品内 Multi-Agent、公网部署、真实模型 CI。

## 已确认决策

- `DEC-001` 至 `DEC-005`：本地全容器、固定前后端技术栈、持久化异步任务、Provider/LangGraph 边界和质量门禁；
- `DEC-007`：支持软件工程与 AI 工程岗位；
- `DEC-008`：使用 `match-v0.1` 六维权重和 75/55 阈值；
- `DEC-009`：只做结构化画像表单；
- `DEC-010`：分层性能基线；
- `DEC-011`：Spec 供应商中立，Plan 选用 DeepSeek `deepseek-v4-flash` 作为可配置参考模型。

## 工作区状态

- 已有未提交修改：Spec 审阅、DEC-007 至 DEC-011、Project Memory、Roadmap、Plan 和本交接文件；全部属于协调 Agent 的文档修改，必须保留；
- 相关 Agent 状态：没有运行中的实施或验收 Agent；此前文档审阅 Agent 已完成，不得复用；
- 最近测试结果：尚无应用代码；只执行过 Markdown/diff 一致性检查；
- Git 权限：不得 commit、push、创建 PR 或修改远程。

## 完成条件

- 交付物：Plan 中列出的前后端、数据库迁移、Provider、Workflow、容器、OpenAPI、测试、CI、运行文档和合成数据；
- 必须执行：后端格式/Lint/类型/测试，前端格式/Lint/类型/测试，OpenAPI 漂移，Docker 构建/Compose，Playwright E2E；
- 如果本机环境阻止某项检查，必须记录具体命令、错误与替代证据，不得写成通过；
- 在 `/specs/spec-001-job-evaluation-mvp/implementation-report.md` 按 `/.ai/prompts/result-report.md` 写完整报告，并在最终消息返回结论。

## 遇到问题时

需要产品、范围、数据、安全、架构或付费外部资源决策时停止受影响工作并返回协调开发 Agent。不得自行扩大范围、降低 AC、创建子 Agent或用真实用户数据测试。
