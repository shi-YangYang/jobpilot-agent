# JobPilot-Agent

[![standard-readme compliant](https://img.shields.io/badge/readme%20style-standard-brightgreen.svg?style=flat-square)](https://github.com/RichardLitt/standard-readme)

An explainable AI career assistant for job analysis, matching, application tracking, and interview preparation.

JobPilot-Agent 面向中文软件工程与 AI 工程岗位求职者，提供可解释的岗位分析、匹配判断、投递建议与求职过程记录。V0.1 是本地单用户 Web 应用，使用结构化画像、手动粘贴的 JD 和可追溯证据完成岗位评估闭环。

第一版聚焦“用户画像 → JD 分析 → 可解释匹配 → 投递建议 → 结果记录”闭环，不提供自动投递、自动联系 HR 或批量操作。

## 目录

- [背景](#背景)
- [安装](#安装)
- [使用](#使用)
- [项目状态](#项目状态)
- [开发流程](#开发流程)
- [文档](#文档)
- [技术方向](#技术方向)
- [维护者](#维护者)
- [贡献](#贡献)
- [许可证](#许可证)

## 背景

技术岗位求职中的关键信息通常分散在简历、职位描述、投递记录和面试反馈中。JobPilot-Agent 希望把这些信息组织成一个可追踪的决策过程，并明确展示岗位匹配依据、信息缺口和建议动作，而不是只给出一个缺乏解释的分数。

项目采用 SDD（Specification-Driven Development，规格驱动开发）。规格是需求、实现、测试与验收之间的共同依据；功能代码不得脱离已批准的规格独立演进。

## 安装

克隆仓库：

```sh
git clone git@github.com:shi-YangYang/jobpilot-agent.git
cd jobpilot-agent
```

需要 Docker Desktop（含 Docker Compose）。复制示例配置并启动生产式本地栈：

```sh
cp .env.example .env
docker compose up -d --build
```

Windows PowerShell 可将复制命令替换为：

```powershell
Copy-Item .env.example .env
```

就绪后访问 [http://127.0.0.1:8080](http://127.0.0.1:8080)。只有 Nginx 映射到宿主机；FastAPI 和 PostgreSQL 保持在内部容器网络。

默认 `LLM_PROVIDER=fake`，用于本地演示和自动化测试，不需要 API Key。使用真实 OpenAI-compatible 服务时，在未提交的 `.env` 中配置：

```dotenv
LLM_PROVIDER=openai-compatible
LLM_BASE_URL=https://api.deepseek.com
LLM_MODEL=deepseek-v4-flash
LLM_API_KEY=replace-with-your-key
```

请先确认所选模型名仍受 Provider 支持。密钥不会返回前端，也不得提交到 Git。

## 使用

首次使用时先打开“我的画像”，通过结构化表单填写可以确认的信息；空字段保持未知。随后在岗位页粘贴 JD，系统会异步生成岗位解析、证据状态、`match-v0.1` 分数、覆盖率、置信度、投递建议和面试准备。

分数表示当前规则下的岗位匹配程度，不是录用概率。`unknown` 表示信息不足，不等于用户缺少能力。系统不会自动投递或发送外部消息。

常用运维命令：

```sh
docker compose ps
docker compose logs -f backend
docker compose down
```

开发模式使用 Bind Mount 和热更新：

```sh
docker compose -f compose.yaml -f compose.dev.yaml up -d --build
```

备份和恢复必须使用 `backups/` 下的显式文件；恢复还要求输入二次确认：

```sh
sh scripts/backup.sh backups/jobpilot.dump
sh scripts/restore.sh backups/jobpilot.dump
```

## 项目状态

- Spec 001 已完成实施、返工与独立验收，第 5 轮独立验收结论为 `PASS`；
- MVP 采用单一 LangGraph Workflow，不引入产品内 Multi-Agent、Redis 或向量数据库；
- 自动化路径使用确定性 Fake Provider；真实模型 Smoke Test 需要用户显式配置并承担调用费用；
- 当前协调运行时为 Codex/GPT，后续可由 OpenCode/DeepSeek 依据仓库中的持久化上下文继续维护；
- 尚无正式稳定版本、公网部署或兼容性承诺。

## 开发流程

项目以已批准的 Spec 为开发入口，并采用实施与验收分离的协作闭环：

```text
需求 → Spec 草案 → 用户批准 → Technical Plan → 实施 Agent → 独立验收 Agent → 文档同步
                                                       │
                                                       └─ FAIL → 新返工 Agent → 新验收 Agent
```

- 协调 Agent 负责澄清需求、维护 Spec、记录决策、分派任务和汇总结果；
- 实施 Agent 只实现已批准的 Spec，不为自己的实现签发验收结论；
- 验收 Agent 独立检查需求、测试和边界，不修改业务代码；
- 验收失败后，由新的返工 Agent 修复，再交给新的验收 Agent；
- Codex/GPT 与 OpenCode/DeepSeek 通过仓库文档完成跨运行时交接。
- 执行不设置任意时间上限；通过环境预检、最小上下文、分层门禁、验证账本和证据失效边界避免重复构建与测试。
- 高风险行为和缺陷必须先定义不变量并覆盖语义边界、同类模式、持久化副作用和相关环境；阻塞性定向探针未通过时，不启动组件全量和完整栈门禁。

完整规则见 [AGENTS.md](AGENTS.md) 和 [SDD 生命周期](.ai/workflows/spec-lifecycle.md)。

## 文档

| 主题 | 文档 |
| --- | --- |
| 产品使命与边界 | [constitution/mission.md](constitution/mission.md) |
| 版本路线图 | [constitution/roadmap.md](constitution/roadmap.md) |
| 技术栈与约束 | [constitution/tech-stack.md](constitution/tech-stack.md) |
| 架构决策记录 | [.ai/decisions/README.md](.ai/decisions/README.md) |
| SDD 目录与状态规则 | [specs/README.md](specs/README.md) |
| Spec 模板 | [specs/_template/spec.md](specs/_template/spec.md) |
| 首个 MVP 规格 | [specs/spec-001-job-evaluation-mvp/spec.md](specs/spec-001-job-evaluation-mvp/spec.md) |
| Agent 协作约束 | [AGENTS.md](AGENTS.md) |
| 项目长期记忆与交接 | [.ai/PROJECT_MEMORY.md](.ai/PROJECT_MEMORY.md) |
| 实施与验收流程 | [.ai/workflows/implementation.md](.ai/workflows/implementation.md)、[.ai/workflows/acceptance.md](.ai/workflows/acceptance.md) |
| 返工流程 | [.ai/workflows/rework.md](.ai/workflows/rework.md) |
| 执行效率规则 | [.ai/rules/execution-efficiency.md](.ai/rules/execution-efficiency.md) |
| 缺陷不变量与门禁短路 | [.ai/rules/defect-closure.md](.ai/rules/defect-closure.md) |
| 决策、代码、测试与 Git 规则 | [.ai/rules/decision-making.md](.ai/rules/decision-making.md)、[.ai/rules/code-change.md](.ai/rules/code-change.md)、[.ai/rules/testing.md](.ai/rules/testing.md)、[.ai/rules/git.md](.ai/rules/git.md) |

## 技术方向

- 前端：Node.js 24 LTS、pnpm、Vue 3、Vite、TypeScript strict、Pinia、TanStack Vue Query、Element Plus；
- 后端：Python 3.13、uv、FastAPI、Pydantic、SQLAlchemy 2.0、Alembic、asyncpg；
- 工作流：单一 LangGraph Workflow、PostgreSQL Checkpointer、项目自有 `LLMProvider` Protocol；
- 数据：PostgreSQL，持久化异步任务，前端轮询状态；
- 运行：前端、后端和数据库全部使用 Docker Compose，Nginx 提供唯一的本地入口；
- 质量：Ruff、Pyright、ESLint、Prettier、pytest、Vitest 和 Playwright；
- 发布：GitHub Actions 执行完整 CI，版本 Tag 发布容器镜像到 GHCR。

完整边界和故障处理见[技术栈与架构基线](constitution/tech-stack.md)。后端质量命令为 `ruff format --check .`、`ruff check .`、`pyright` 和 `pytest`；前端质量命令为 `pnpm format`、`pnpm lint`、`pnpm typecheck`、`pnpm test` 和 `pnpm build`。CI 通过 Docker 执行相同工具链，并检查 OpenAPI 生成文件是否漂移。

## 维护者

- [shi-YangYang](https://github.com/shi-YangYang) — 项目维护者

一般问题请通过 [GitHub Issues](https://github.com/shi-YangYang/jobpilot-agent/issues) 联系。

## 贡献

欢迎提交问题、需求建议和文档修正。行为变更必须先有对应的已批准 Spec；修复和实现需要保留需求、测试与验收之间的映射。

提交前请：

1. 先搜索或创建对应的 [Issue](https://github.com/shi-YangYang/jobpilot-agent/issues)；
2. 阅读 [AGENTS.md](AGENTS.md) 和 [SDD 规则](specs/README.md)；
3. 确认变更有已批准的 Spec 或明确的文档维护范围；
4. 保持文档、实现、测试和验收标准可追踪且一致。

感谢你帮助 JobPilot-Agent 变得更清晰、更可靠。

## 许可证

[MIT](LICENSE) © 2026 JobPilot-Agent contributors
