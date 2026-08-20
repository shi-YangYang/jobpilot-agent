# JobPilot-Agent

JobPilot-Agent 是一个面向中文技术岗位求职者的可解释岗位评估与求职流程管理助手。

项目当前处于开发前的规格设计阶段。第一版将专注于“用户画像 → JD 分析 → 可解释匹配 → 投递建议 → 结果记录”这一闭环，不提供自动投递、自动联系 HR 或批量操作。

## 当前状态

- 尚未开始代码实现；
- 使用 SDD（Specification-Driven Development）推进；
- 首个 MVP 规格处于 Draft，等待确认；
- MVP 采用单一 LangGraph Workflow，暂不使用 Multi-Agent、Redis 或向量数据库。
- 开发协调采用“协调 Agent → 实施 Agent → 独立验收 Agent”闭环；当前协调运行时为 Codex/GPT，可由 OpenCode/DeepSeek 按仓库上下文接续。

## 文档导航

- [项目使命](constitution/mission.md)
- [路线图](constitution/roadmap.md)
- [技术栈与约束](constitution/tech-stack.md)
- [规格驱动开发说明](specs/README.md)
- [首个 MVP 规格草案](specs/spec-001-job-evaluation-mvp/spec.md)
- [项目长期记忆与交接](.ai/PROJECT_MEMORY.md)
- [智能体协作规则](AGENTS.md)

## SDD 流程

```text
规格草案 → 用户审批 → 技术计划 → 实施 Agent → 独立验收 Agent → 文档同步
```

功能代码必须来自已批准的规格，并通过可追踪的需求编号、验收标准和测试保持一致。

## 协调开发模式

- 协调 Agent 负责需求、Spec、决策、Agent 调度和最终汇总；
- 实施 Agent 只实现已批准 Spec，不创建子 Agent，也不为自己签发验收结论；
- 验收 Agent 独立检查且不修改业务代码；
- 验收失败后使用新的返工 Agent 和新的验收 Agent，直到 `PASS` 或真实 `BLOCKED`；
- Codex/GPT 与 OpenCode/DeepSeek 通过 `AGENTS.md`、`.ai/PROJECT_MEMORY.md`、Spec 和报告进行持久化交接。

## 技术方向

- 前端：Vue 3、TypeScript、Pinia；
- 后端：Python、FastAPI、Pydantic；
- 工作流：LangGraph；
- 数据库：PostgreSQL；
- 模型：通过 Provider Adapter 接入，暂不绑定单一供应商。

技术选型会在首个规格批准后的 Technical Plan 中进一步确认。

## 开源状态

项目计划在 GitHub 开源，并采用 [MIT License](LICENSE)。贡献规范和首个公开版本范围尚未最终确定；正式接收外部贡献前将补充 `CONTRIBUTING.md`。
