# JobPilot-Agent

[![standard-readme compliant](https://img.shields.io/badge/readme%20style-standard-brightgreen.svg?style=flat-square)](https://github.com/RichardLitt/standard-readme)

An explainable AI career assistant for job analysis, matching, application tracking, and interview preparation.

JobPilot-Agent 面向中文技术岗位求职者，提供可解释的岗位分析、匹配判断、投递建议与求职过程记录。项目当前处于开发前的规格设计阶段，所有功能都将先形成可审阅、可验收的规格，再进入实现。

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

当前尚无可安装的应用、依赖或发布包。首个 MVP 规格批准并进入实现后，本节将补充开发环境、依赖安装和初始化命令。

## 使用

当前仓库的主要用途是审阅产品边界、首个 MVP 规格和协作约束。开始审阅前，请同步 `main` 分支：

```sh
git switch main
git pull --ff-only
```

建议依次阅读[项目使命](constitution/mission.md)、[首个 MVP 规格](specs/spec-001-job-evaluation-mvp/spec.md)和[协作规则](AGENTS.md)。目前没有可运行的 CLI、Web 应用或 API；实际使用示例将在实现后补充。

## 项目状态

- 尚未开始业务代码实现；
- 首个 MVP 规格仍为 `Draft`，等待批准；
- 开发前技术与架构基线已于 2026-08-21 确认，但该基线不等同于批准功能 Spec；
- MVP 计划采用单一 LangGraph Workflow，暂不引入 Multi-Agent、Redis 或向量数据库；
- 当前协调运行时为 Codex/GPT，后续可由 OpenCode/DeepSeek 依据仓库中的持久化上下文继续维护；
- 尚无正式版本、部署环境或兼容性承诺。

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
| 决策、代码、测试与 Git 规则 | [.ai/rules/decision-making.md](.ai/rules/decision-making.md)、[.ai/rules/code-change.md](.ai/rules/code-change.md)、[.ai/rules/testing.md](.ai/rules/testing.md)、[.ai/rules/git.md](.ai/rules/git.md) |

## 技术方向

- 前端：Node.js 24 LTS、pnpm、Vue 3、Vite、TypeScript strict、Pinia、TanStack Vue Query、Element Plus；
- 后端：Python 3.13、uv、FastAPI、Pydantic、SQLAlchemy 2.0、Alembic、asyncpg；
- 工作流：单一 LangGraph Workflow、PostgreSQL Checkpointer、项目自有 `LLMProvider` Protocol；
- 数据：PostgreSQL，持久化异步任务，前端轮询状态；
- 运行：前端、后端和数据库全部使用 Docker Compose，Nginx 提供唯一的本地入口；
- 质量：Ruff、Pyright、ESLint、Prettier、pytest、Vitest 和 Playwright；
- 发布：GitHub Actions 执行完整 CI，版本 Tag 发布容器镜像到 GHCR。

这些选型是已经确认的开发前技术基线，不代表已经完成实现或批准当前 Draft Spec。完整边界和故障处理见[技术栈与架构基线](constitution/tech-stack.md)。

## 维护者

- [shi-YangYang](https://github.com/shi-YangYang) — 项目维护者

一般问题请通过 [GitHub Issues](https://github.com/shi-YangYang/jobpilot-agent/issues) 联系。

## 贡献

欢迎提交问题、需求建议和文档修正。项目尚处于规格设计阶段，因此暂不接收功能代码 PR；首个 Spec 获批并补充 `CONTRIBUTING.md` 后，将开放对应功能的实现贡献。

提交前请：

1. 先搜索或创建对应的 [Issue](https://github.com/shi-YangYang/jobpilot-agent/issues)；
2. 阅读 [AGENTS.md](AGENTS.md) 和 [SDD 规则](specs/README.md)；
3. 确认变更有已批准的 Spec 或明确的文档维护范围；
4. 保持文档、实现、测试和验收标准可追踪且一致。

感谢你帮助 JobPilot-Agent 变得更清晰、更可靠。

## 许可证

[MIT](LICENSE) © 2026 JobPilot-Agent contributors
