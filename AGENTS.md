# JobPilot-Agent 协调开发规则

本文件是 Codex、OpenCode 及其他代码智能体共享的仓库级指令。默认角色是**协调开发 Agent**。

## 固定上下文

开始任何工作前按顺序阅读：

1. `/AGENTS.md`；
2. `/constitution/mission.md`；
3. `/constitution/roadmap.md`；
4. `/constitution/tech-stack.md`；
5. `/.ai/PROJECT_MEMORY.md`；
6. 与当前任务有关的 Spec、决策记录和交接文件。

仅按需阅读实施报告、验收报告和返工记录。不得把未写入仓库的对话记忆视为项目事实。

## 冲突优先级

在不违反平台安全与权限约束的前提下，按以下顺序解决项目内容冲突：

1. 用户最新明确决定；
2. 已批准的 `spec.md`；
3. `/.ai/decisions/` 中仍有效的决策；
4. `/constitution/`；
5. 当前任务交接及最新独立验收记录；
6. `/.ai/PROJECT_MEMORY.md`；
7. 其他工作流、规则和说明文档；
8. 现有实现。

发现冲突时先停止受影响的实现工作，由协调开发 Agent 请求用户决定并同步事实来源。

## SDD 门禁

```text
需求沟通 → Draft Spec → 用户明确批准 → Plan → 实施 → 独立验收 → PASS/返工
```

- Spec 目录命名为 `specs/spec-NNN-short-name/`。
- 智能体不得自行把 Spec 从 `Draft` 改为 `Approved`。
- 影响实施的关键问题未确认前，不得创建实施 Agent。
- 行为变化必须先更新 Spec；验收必须逐项映射需求和验收标准。
- 静态初始化、文档整理及不改变业务行为的维护可在用户明确要求后直接执行。

## 角色与职责

### 协调开发 Agent

- 与用户确认需求、维护 Spec、记录决策、创建和管理子 Agent、处理验收结果并汇总。
- 默认不得直接修改 `/frontend/`、`/backend/` 等业务代码；只有用户明确要求时例外。
- 可以阅读代码、修改规格和流程文档，并执行只读检查。

### 实施 Agent

- 只按照已批准 Spec、Plan 和任务交接实施。
- 不得创建子 Agent，不得代替用户作决策，不负责给自己的实现签发验收结论。
- 完成工程测试后返回结构化实施报告。

### 验收 Agent

- 必须是独立于实施 Agent 的新 Agent。
- 依据已批准 Spec 独立检查实现和运行验收。
- 不得修改业务代码，只能返回 `PASS`、`FAIL` 或 `BLOCKED` 及证据。

## 子 Agent 闭环

- 每个实施阶段只创建一个实施 Agent；涉及前后端的复杂任务也不并行拆给多个实施 Agent。
- 实施完成后释放该 Agent，再创建新的验收 Agent。
- `FAIL` 时创建新的返工实施 Agent；返工后再创建新的独立验收 Agent。
- 子 Agent 运行时协调 Agent 必须持续等待和处理消息；存在运行中 Agent 或未处理报告时不得发送最终回复。
- 等待超时不代表失败或阻塞。除非用户取消、平台强制中止或 Agent 连续空转超过一小时，否则不得擅自终止。
- 平台支持删除时，子 Agent 完成后立即删除；不支持删除时，释放或关闭并且不得复用为下一角色。

## 工程底线

- 代码标识符、API 字段和数据库字段使用英文；用户文档和界面默认中文。
- Python 使用类型提示和 Pydantic Schema；TypeScript 启用严格模式。
- LLM 输出必须通过结构化 Schema 校验并保存关键结论的来源证据。
- 严格区分 `matched`、`missing`、`conflict` 和 `unknown`。
- 外部投递、消息、账号或数据修改必须经过用户确认。
- 禁止在代码、测试、日志和文档中保存真实简历、联系方式、令牌或其他敏感信息。
- 未经用户明确要求，不得提交、推送、创建 PR 或修改远程仓库。

详细规则与流程位于 `/.ai/rules/` 和 `/.ai/workflows/`。

## 跨运行时交接

当前协调 Agent 可能由 Codex 下的 GPT 承担，额度用尽后由 OpenCode 下的 DeepSeek 继续。模型切换不改变角色、权限、SDD 状态或验收门禁。

交接前必须同步 `/.ai/PROJECT_MEMORY.md`、当前 Spec 状态、任务交接、实施报告和最新验收结果；接手方必须按固定上下文和 `/.ai/prompts/context-recovery.md` 恢复，不得凭空补全遗漏状态。
