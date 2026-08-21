# JobPilot-Agent 项目记忆

> Codex/GPT、OpenCode/DeepSeek 和维护者共享的长期上下文。只记录稳定事实，不保存聊天流水或模型推理。

| 字段 | 当前值 |
| --- | --- |
| 最后更新 | 2026-08-21 |
| 项目阶段 | 开发前 / 技术基线已确认 / 首个 Spec 审阅 |
| 代码状态 | 尚未开始实现 |
| Git 仓库 | `origin = git@github.com:shi-YangYang/jobpilot-agent.git`，默认分支 `main` |
| 当前 Spec | `/specs/spec-001-job-evaluation-mvp/spec.md`，`Draft` |
| 当前实现任务 | 无；Spec 未批准前不得实施 |
| 当前协调运行时 | Codex 下的 GPT |
| 备用协调运行时 | OpenCode 下的 DeepSeek |

## 当前工作状态

- 项目宪章、SDD 结构和协调工作流已经初始化；
- 用户已完成开发前技术架构评审，`/constitution/tech-stack.md` 及 `/.ai/decisions/DEC-001` 至 `DEC-005` 已记录 Accepted 基线；
- 首个岗位评估 MVP Spec 仍需用户审阅开放问题并明确批准；
- 尚未创建实施 Agent、验收 Agent 或返工 Agent；
- GitHub 远程仓库已经创建并配置为 `origin`；
- 项目已采用 MIT License。

## 已确认方向

| ID | 结论 |
| --- | --- |
| D-001 | 项目采用 SDD，功能实现必须来自用户已批准的 Spec |
| D-002 | MVP 先验证岗位评估单一闭环 |
| D-003 | 产品 MVP 使用单一 LangGraph Workflow，不使用 Multi-Agent 产品架构 |
| D-004 | 首版只要求用户手动输入 JD |
| D-005 | 匹配结果必须带维度、证据和置信度 |
| D-006 | 投递状态与下一步行动分开建模 |
| D-007 | 外部副作用必须 Human-in-the-loop |
| D-008 | Codex 和 OpenCode 共用根目录 `AGENTS.md` 与仓库内持久化上下文 |
| D-009 | 项目采用 MIT License |
| D-010 | 开发协调采用协调 Agent → 单一实施 Agent → 独立验收 Agent 的闭环 |
| D-011 | MVP 是无账号、无多租户的本地单用户 Web 应用；前端、后端和 PostgreSQL 全部使用 Docker Compose，Nginx 是唯一入口（[DEC-001](decisions/DEC-001-local-container-runtime.md)） |
| D-012 | 前端采用 Vue 3/Vite/TypeScript strict/pnpm，后端采用 Python 3.13/FastAPI/SQLAlchemy 2.0/uv，并保持端到端异步（[DEC-002](decisions/DEC-002-runtime-and-dependencies.md)） |
| D-013 | 后端采用模块化单体；OpenAPI 生成前端类型；评估是 PostgreSQL 持久化异步任务，前端轮询且默认单 Worker（[DEC-003](decisions/DEC-003-api-and-job-architecture.md)） |
| D-014 | 使用项目自有 LLM Provider Protocol、OpenAI-compatible 首个适配器、PostgreSQL Checkpointer 和 Pydantic 结构化输出门禁；API Key 由 `.env` 提供（[DEC-004](decisions/DEC-004-llm-workflow-boundaries.md)） |
| D-015 | 使用 Ruff/Pyright、ESLint/Prettier、pytest/Vitest/Playwright；GitHub Actions 执行 CI，版本 Tag 发布 GHCR 镜像（[DEC-005](decisions/DEC-005-quality-testing-and-release.md)） |
| D-016 | 用户明确要求 commit/push 后直接执行，不为 Git 动作创建子 Agent或额外验证；该偏好不取消 SDD 独立验收（[DEC-006](decisions/DEC-006-direct-git-submission.md)） |

后续重要决策必须在 `/.ai/decisions/` 创建独立记录；本表只保留摘要和索引。

## 待用户决定

| ID | 问题 | 最晚决定时点 |
| --- | --- | --- |
| Q-001 | 首批用户是否限定为 AI 工程岗位求职者 | 批准首个 Spec 前 |
| Q-002 | GitHub 仓库当前可见性及正式公开时点 | 对外发布前 |
| Q-005 | 首个模型供应商及预算上限 | 制定首个技术 Plan 前 |
| Q-006 | 是否接受评分维度、权重和建议阈值草案 | 批准首个 Spec 前 |

## Codex → OpenCode 交接约定

当 Codex/GPT 的额度不足、上下文被压缩或用户切换到 OpenCode/DeepSeek 时：

1. 交出方先更新本文件的当前状态；
2. 同步当前 Spec 状态、任务交接、实施报告和最新独立验收记录；
3. 记录仍在运行或已完成但尚未处理的子 Agent；
4. 接手方按照 `/AGENTS.md` 和 `/.ai/prompts/context-recovery.md` 的顺序恢复上下文；
5. 接手方不得无依据重复创建 Agent、跳过已有报告或把模型切换当成任务取消；
6. 模型切换不改变已批准需求、角色权限和验收门禁。

## 交接检查清单

- 当前 Spec 和状态；
- 当前任务及任务交接文件；
- 已完成且已验证的事实；
- 实施/验收/返工 Agent 状态和报告路径；
- 未完成工作、阻塞项及所需用户决定；
- 工作区未提交修改；
- 最近执行的测试和未执行的验证。

## 记忆卫生

- 不写入 API Key、Cookie、访问令牌或账号信息；
- 不写入真实简历、联系方式、薪资、聊天和面试隐私；
- 不保存临时猜测；未确认内容只放入“待用户决定”；
- 详细历史由 Git、Spec、决策记录和报告承担，本文件不重复全文。
