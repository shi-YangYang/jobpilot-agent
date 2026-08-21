# Spec 001 独立验收交接

## 基本信息

- Spec：`/specs/spec-001-job-evaluation-mvp/spec.md`
- 当前状态：`In Acceptance`；批准记录位于 Spec 末尾
- Plan：`/specs/spec-001-job-evaluation-mvp/plan.md`
- 实施报告：`/specs/spec-001-job-evaluation-mvp/implementation-report.md`
- Agent 角色：独立验收
- 唯一允许写入：`/specs/spec-001-job-evaluation-mvp/acceptance.md`
- 禁止修改：全部业务代码、测试、配置、Spec、Plan、DEC、宪章、Project Memory 和实施报告

## 必读文件

1. `/AGENTS.md`
2. `/constitution/mission.md`
3. `/constitution/tech-stack.md`
4. `/.ai/workflows/acceptance.md`
5. `/.ai/rules/testing.md`
6. `/.ai/prompts/acceptor.md`
7. 已批准 Spec、Plan、DEC-001 至 DEC-005、DEC-007 至 DEC-011
8. 实施报告、当前 `git status`、业务代码和测试入口

## 验收目标

- 独立映射并验证 `FR-001` 至 `FR-011`；
- 独立映射并验证 `NFR-001` 至 `NFR-005`；
- 逐项签发 `AC-001` 至 `AC-014` 的证据；
- 检查成功、失败、重试、中断、修正、历史、删除、隐私、证据引用、评分与 Provider 隔离；
- 独立运行适当的后端、前端、OpenAPI、Compose 和 Playwright 检查，不得只复述实施报告。

## 环境与已知状态

- Docker Desktop daemon 已运行；生产 Compose 最近一次 `db/backend/frontend` 全部 healthy；
- 实施 Agent报告后端 16/16、前端 4/4、Playwright 2/2 通过；这些仅是待独立复核的声明；
- 真实 `deepseek-v4-flash` 30 样本 Smoke/P95 因没有用户 API Key 未运行，Plan 将其定义为付费、显式启用的 SHOULD 指标，不能用 Fake Provider 冒充；
- 当前工作区包含协调 Agent 的未提交 Spec/决策文档和实施 Agent 的完整代码，必须全部保留；
- 不得 commit、push、创建 PR 或修改远程。

## 结论规则

- `PASS`：所有阻塞性需求和 AC 满足，证据可复现；
- `FAIL`：存在可修复的不符合项，必须写明 ID、严重程度、复现步骤、期望与实际；
- `BLOCKED`：存在验收 Agent 无法解除的外部条件，必须明确说明；
- 真实模型 SHOULD 指标未执行本身不应覆盖其他独立证据或伪装成通过，但必须在风险中披露。

完成后在 `acceptance.md` 写入环境、映射、命令、结果、风险和最终单一结论，并向协调 Agent 返回 `PASS`、`FAIL` 或 `BLOCKED`。不得修复发现的问题，不得创建子 Agent。
