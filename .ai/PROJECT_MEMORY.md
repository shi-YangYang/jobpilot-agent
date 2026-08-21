# JobPilot-Agent 项目记忆

> Codex/GPT、OpenCode/DeepSeek 和维护者共享的长期上下文。只记录稳定事实，不保存聊天流水或模型推理。

| 字段 | 当前值 |
| --- | --- |
| 最后更新 | 2026-08-21 |
| 项目阶段 | V0.1 / Spec 001 已实现 |
| 代码状态 | 真实 Provider 兼容返工已通过用户验收；Spec 001 为 Implemented，已获准提交并推送 |
| Git 仓库 | `origin = git@github.com:shi-YangYang/jobpilot-agent.git`，默认分支 `main` |
| 当前 Spec | `/specs/spec-001-job-evaluation-mvp/spec.md`，`Implemented` |
| 当前实现任务 | Spec 001 已完成，等待下一项任务 |
| 当前协调运行时 | Codex 下的 GPT |
| 备用协调运行时 | OpenCode 下的 DeepSeek |

## 当前工作状态

- 项目宪章、SDD 结构和协调工作流已经初始化；
- 用户已完成开发前技术架构评审，`/constitution/tech-stack.md` 及 `/.ai/decisions/DEC-001` 至 `DEC-005` 已记录 Accepted 基线；
- 用户已于 2026-08-21 批准 Spec 001，Technical Plan 与实施交接已经创建；
- 单一实施 Agent `/root/spec001_implementer` 已完成；首轮验收 Agent `/root/spec001_acceptor` 签发 `FAIL`；返工 Agent `/root/spec001_rework1` 已完成 RW-001 至 RW-007；原第 2 轮验收 Agent `/root/spec001_acceptor2` 被用户中断且未签发结论；第 3 轮独立验收 Agent `/root/spec001_acceptor3` 签发 `FAIL`；第 2 轮返工 Agent `/root/spec001_rework2` 已完成 `RW2-001` 与 `RW2-002`；第 4 轮验收 Agent `/root/spec001_acceptor4` 按用户要求中断且未签发结论；用户批准 `DEC-013` 后，第 3 轮实施 Agent `/root/spec001_rework3` 完成不变量矩阵和空 PATCH 修复；第 5 轮独立验收 Agent `/root/spec001_acceptor5` 已签发 `PASS`，完整证据见 `acceptance.md`；
- 用户真实接入基元律动后暴露通用 OpenAI-compatible 结构化输出缺陷；用户明确要求协调 Agent 直接修复且不创建子 Agent。第 4 轮返工已完成，Backend 34/34、真实 `deepseek-v4-flash` Smoke 成功，详见 `rework-4.md`；用户已确认结果并要求提交、推送，Spec 001 恢复为 `Implemented`；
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
| D-017 | Spec 001 的首批用户覆盖软件工程与 AI 工程岗位，不限定为仅 AI 工程岗位（[DEC-007](decisions/DEC-007-initial-user-scope.md)） |
| D-018 | 接受当前六个维度、权重和 75/55 建议阈值作为实验性的 `match-v0.1`；分数不是录用概率，未知信息单独影响覆盖率和置信度（[DEC-008](decisions/DEC-008-match-v0-1-baseline.md)） |
| D-019 | V0.1 仅通过结构化表单录入和修正用户画像，不支持 PDF/Word 上传解析或简历文本自动预填（[DEC-009](decisions/DEC-009-structured-profile-input.md)） |
| D-020 | Spec 001 采用分层性能目标：创建任务 P95 ≤ 1 秒，状态/结果查询 P95 ≤ 500 毫秒，无重试的常规评估执行 P95 目标 ≤ 60 秒（[DEC-010](decisions/DEC-010-performance-baseline.md)） |
| D-021 | Spec 001 保持模型供应商中立；参考 Provider、模型和单次分析预算必须在实施前由 Technical Plan 固定（[DEC-011](decisions/DEC-011-provider-selection-deferred-to-plan.md)） |
| D-022 | SDD 不设置任意时间上限；通过最小上下文、编码前预检、规范命令、验证账本、证据失效边界、容器隔离和风险驱动验收消除重复工作（[DEC-012](decisions/DEC-012-evidence-driven-execution-efficiency.md)） |
| D-023 | 高风险行为和缺陷必须先定义不变量与对抗性矩阵；阻塞性 G1 未通过时短路后续门禁（[DEC-013](decisions/DEC-013-invariant-driven-defect-closure.md)） |
| D-024 | DEC-013 执行修订：小型返工由实施 Agent运行 G1/受影响 G2，验收 Agent复用有效 G2/G3、以不同数据/断言运行独立 G1，并作为唯一 G4 所有者；不重建脚手架、不重复历史和中间外部文档同步；优化结论必须由实际分段墙钟和重复次数证明（[DEC-013](decisions/DEC-013-invariant-driven-defect-closure.md)） |
| D-025 | OpenAI-compatible 结构化输出必须能力感知：完整发送 Pydantic Schema，只有校验成功才缓存 `json_schema/json_object/prompt` 能力，思考控制不受支持时安全降级，修复输出只在内存中回传且不记录原文（[DEC-004](decisions/DEC-004-llm-workflow-boundaries.md)） |

后续重要决策必须在 `/.ai/decisions/` 创建独立记录；本表只保留摘要和索引。

## 待用户决定

| ID | 问题 | 最晚决定时点 |
| --- | --- | --- |
| Q-002 | GitHub 仓库当前可见性及正式公开时点 | 对外发布前 |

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
