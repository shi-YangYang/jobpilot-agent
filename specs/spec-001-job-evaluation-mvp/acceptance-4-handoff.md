# Spec 001 第 4 轮独立验收交接

> 状态：`Interrupted`。该 Agent 已按用户要求中断，未签发任何结论；不得把本文件视为有效验收结果或复用原 Agent。

## 角色、权限与唯一输出

- 你是新的独立验收 Agent，不得复用任何实施或既有验收 Agent；
- 不得创建子 Agent，不得修改业务代码、配置、Spec、Plan、Decision、宪章、Project Memory 或既有报告；
- 唯一允许写入：在 `/specs/spec-001-job-evaluation-mvp/acceptance.md` 末尾追加完整“Spec 001 第 4 轮独立验收报告”；
- 禁止 commit、push、PR 或修改远程；
- 最终只能签发 `PASS`、`FAIL` 或真实的 `BLOCKED`。

## 最小必读上下文

1. 根 `AGENTS.md`；
2. `constitution/mission.md`、`constitution/tech-stack.md`；
3. `.ai/workflows/acceptance.md`、`.ai/rules/testing.md`、`.ai/rules/execution-efficiency.md`、`.ai/prompts/acceptor.md`；
4. `specs/spec-001-job-evaluation-mvp/spec.md`；
5. `specs/spec-001-job-evaluation-mvp/acceptance.md` 中最新“第 3 轮独立验收报告”；
6. `specs/spec-001-job-evaluation-mvp/rework-2.md`；
7. 与 `RW2-001`、`RW2-002` 直接相关的代码、测试和 Git diff。

仅在证据冲突或无法理解行为时按需读取 Plan、`rework-1.md` 或初始实施报告，不从头恢复整个 MVP 历史。

## 本轮失效边界

必须独立复测：

- `RW2-001 / F3-001 / FR-009`：来源成功结果的真实证据项索引；非法索引返回 `422 correction_path_invalid` 且不落库；有效索引修正进入新结果，旧结果保持不变；
- `RW2-002 / F3-002 / FR-007 / AC-010`：`Asia/Shanghai` 下 UTC→本地显示、本地→UTC 保存、空值、只更新其他字段不改变 `last_contact_at` 和 `follow_up_at`；
- 相关 Backend Router/PostgreSQL、Frontend PositionView 与一条 production E2E 闭环。

下列第 3 轮验收证据未失效，不得机械重跑：Backend 全量 23/23、OpenAPI 双轮哈希、容器 Pyright 运行库、CI Worker 隔离、Provider 失败元数据、证据有限修复、100 次 API 性能、真实 Provider SHOULD 风险。只审阅改动是否越界；若发现相关输入实际变化，再说明失效原因并扩大验证。

## G0 与环境所有权

- 使用 Compose project `jobpilot-spec001-a4`；建议端口：PostgreSQL `55436`、Backend `58004`、Frontend dev `55177`、production Nginx `58083`；
- 工作区无 `.env` 时使用 `--env-file .env.example`，不得创建真实密钥；
- 构建复用 BuildKit 缓存，不使用 `--no-cache`；
- 不得触碰无关的 `littlebluebook-dev` 容器；清理时只清理本 project 的精确容器、网络和 Volume；
- 先检查 Docker、Compose、端口、挂载、`.dockerignore` 和本 project 资源所有权。

## 最小独立验收账本

1. Backend：使用真实 PostgreSQL 独立运行修正索引的针对性测试；另外用产品 API 或数据库探针确认非法修正不落库。随后运行 Ruff format/check 与 Pyright；不运行 Backend 全量 pytest；
2. Frontend：以 `TZ=Asia/Shanghai` 运行 PositionView 全部针对性 Vitest，再运行 Prettier、ESLint、`vue-tsc` 和 production build；
3. 契约：确认本轮没有 Schema/生成输入变化，不运行 OpenAPI 导出/哈希；
4. G4：使用缓存镜像启动隔离 production stack，确认 health/readiness，并独立运行 Playwright 一次；用例必须覆盖非法/有效修正以及上海时区的时间回显和只改其他字段不改时间；
5. Hygiene：`git diff --check`、合成数据/敏感信息/日志抽查；
6. 完成后只清理 `jobpilot-spec001-a4`，记录验证账本、环境所有权、保留证据与未执行项。

## 签发标准

- 两项不符合及受影响闭环全部通过，且没有发现新的阻塞性 Spec 不符合：签发 `PASS`；
- 任一项可复现失败：签发 `FAIL`，记录位置、复现、期望、实际和失效范围；
- 只有无法通过安全替代方案解决的真实外部条件才可签发 `BLOCKED`；等待、镜像瞬断或单次命令失败不构成阻塞。
