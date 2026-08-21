# Spec 001 第 2 轮返工

## 状态

- 轮次：2
- 状态：`Completed`
- 触发：第 3 轮独立验收 `FAIL`
- 验收证据：`/specs/spec-001-job-evaluation-mvp/acceptance.md` 的“Spec 001 第 3 轮独立验收报告”
- Agent 角色：新的返工实施 Agent，不得复用任何既有实施或验收 Agent

## 权限与必读

- 必读：根 `AGENTS.md`、`constitution/mission.md`、`constitution/tech-stack.md`、已批准 Spec、Plan、最新 `acceptance.md`、本文件、`/.ai/rules/code-change.md`、`/.ai/rules/testing.md`、`/.ai/rules/git.md`、`/.ai/rules/execution-efficiency.md`、`/.ai/workflows/rework.md` 和相关代码/测试；
- 允许编辑：`/backend/`、`/frontend/`、`/tests/` 及本文件的“返工结果”部分；如测试闭环确有必要，可修改 Compose、Playwright 和相关 README；
- 禁止编辑：`spec.md`、`plan.md`、`acceptance.md`、`constitution/`、`.ai/decisions/`、`.ai/rules/`、`.ai/PROJECT_MEMORY.md`、既有实施/返工报告；
- 禁止创建子 Agent、commit、push、PR 或修改远程；
- 保留当前全部未提交修改，只修复下列不符合项及必要关联回归。

## 必须修复的不符合项

### RW2-001：创建修正时验证真实证据项索引

- 来源：`F3-001`，关联 `RW-001 / FR-009`；
- 保存 `evidence_items.<index>.status` 修正时，必须依据 `source_job_id` 对应的成功结果确认该索引真实存在，不能只检查固定上限；
- 对不存在的索引返回 `422 correction_path_invalid`，且不得持久化修正；
- 保留有效标题和有效证据状态修正、新任务关联、旧结果不变的既有行为；
- 新增真实 PostgreSQL API 回归，至少覆盖有效索引、不存在索引、不持久化非法修正和有效修正进入新结果。

### RW2-002：跟踪时间进行正确的本地/UTC 往返并避免静默改写

- 来源：`F3-002`，对应 `RW-005 / FR-007 / AC-010`；
- API 的 UTC ISO 时间必须按浏览器本地时区正确显示为 `datetime-local`，用户编辑后再转换为 UTC ISO；空值必须保持为空；
- 用户只更新其他跟踪字段时，不得提交或改写未变化的 `last_contact_at`；同样修复使用相同错误转换模式的 `follow_up_at`；
- 新增 `Asia/Shanghai` 时区回归，覆盖保存后正确回显、UTC 往返不偏移、只更新其他字段不改变已保存时间以及空值；
- 保持后端 `exclude_unset` 的独立字段更新语义，不得通过放宽 API 验证绕过问题。

## 证据失效边界与最小门禁

本轮只使以下证据失效：修正创建 API/持久化及相关重新评估路径；岗位详情跟踪表单的时间显示、提交和局部更新；相关 Backend/Frontend 类型、组件测试与一条端到端闭环。

以下第 3 轮独立验收证据仍有效，不得机械重跑：OpenAPI 双轮哈希、容器 Pyright 运行库、CI 单 Worker 编排、Provider 失败元数据、证据有限修复、100 次 API 性能基准、真实 Provider SHOULD 风险披露。

返工 Agent按顺序执行：

1. G0：确认 Docker/Compose、独立 project/端口与相关规范命令；先运行两项最小失败复现；
2. Backend：针对修正 API 的真实 PostgreSQL 测试；随后 Ruff format/check 与 Pyright。没有其他 Backend 改动时不要求全量 pytest；
3. Frontend：`Asia/Shanghai` 针对性 Vitest，再运行 Prettier、ESLint、`vue-tsc` 和 production build；
4. 契约未变化时不得重跑 OpenAPI 导出/类型哈希；
5. 使用独立 Compose project、缓存镜像运行一次受影响的 production Playwright 闭环，覆盖有效/非法修正与上海时区跟踪时间；只清理自己创建的资源；
6. `git diff --check` 与合成数据/敏感信息检查。

## 完成条件

- `RW2-001`、`RW2-002` 均修复，且不降低 Spec、Plan 或验收标准；
- 本文件末尾追加“返工结果”，按 `/.ai/prompts/result-report.md` 记录修改、映射、G0、验证账本、环境所有权、风险和未运行项；
- 状态由 `In Progress` 改为 `Completed`；
- 返回协调 Agent，等待新的独立验收 Agent，不得自签 `PASS`。

---

# 返工结果

## 结论

- 角色：第 2 轮返工实施 Agent；
- 状态：完成；
- 一句话结果：已完成 `RW2-001` 与 `RW2-002` 的定向修复及必要回归，等待新的独立验收 Agent 签发结论，本报告不自签 `PASS`。

## 需求与验收映射

| ID | 处理结果 | 证据 |
| --- | --- | --- |
| RW2-001 / FR-009 | 创建证据状态修正时，使用 `source_job_id` 的真实 `evaluation_results.evidence_items` 长度验证索引；越界返回 `422 correction_path_invalid`，提交前即拒绝且不持久化 | 真实 PostgreSQL 针对性测试覆盖有效索引、首个不存在索引、非法修正不落库、有效状态修正进入新结果及旧结果不变；production Playwright 另覆盖非法索引与有效标题修正闭环 |
| RW2-002 / FR-007 / AC-010 | UTC ISO 先按浏览器时区转换为 `datetime-local`；编辑值再转回 UTC ISO；只组装相对加载基线发生变化的 PATCH 字段，空值显式清空为 `null` | `TZ=Asia/Shanghai` 的 4 条 PositionView Vitest 覆盖 02:30Z→10:30、03:45Z→11:45、12:15 本地→04:15Z、只改行动不提交两个时间字段及清空时间；production Playwright 验证上海回显与只改行动后数据库时间不变 |

## 修改范围

- `backend/app/position/router.py`：依据来源成功结果验证 `evidence_items.<index>.status` 的真实索引；
- `backend/tests/test_api_integration.py`：新增真实 PostgreSQL 修正索引与持久化/重新评估回归；
- `frontend/src/views/PositionView.vue`：新增 UTC↔本地时间转换、加载基线及按变化字段构造 Tracking PATCH，同时统一时间显示格式；
- `frontend/tests/position-polling.spec.ts`：新增/强化 `Asia/Shanghai` 回显、UTC 往返、局部更新和空值回归；
- `tests/e2e/job-evaluation.spec.ts`：production 闭环固定 `Asia/Shanghai`，覆盖非法修正不持久化、有效修正、时间回显和局部更新；
- `specs/spec-001-job-evaluation-mvp/rework-2.md`：状态改为 `Completed` 并追加本报告；
- 明确未触及：`spec.md`、`plan.md`、`acceptance.md`、`constitution/`、`.ai/decisions/`、`.ai/rules/`、`.ai/PROJECT_MEMORY.md`、既有实施/返工报告、OpenAPI 快照与生成类型、Compose、锁文件和远程仓库。

## 最小复现与修复依据

| 失败项 | 修复前最小复现 | 根因假设与实际变化 | 修复后结果 |
| --- | --- | --- | --- |
| F3-001 / RW2-001 | 隔离 Backend 容器运行新增 PostgreSQL 用例；来源结果不存在的首个索引实际返回 `201`，断言期望 `422` 失败 | Router 只验证路径正则和固定上限；改为读取来源 Job 的 `EvaluationResult` 并在持久化前检查真实列表长度 | 同一用例在相关 Router 代码变化后重跑，PASS |
| F3-002 / RW2-002 | `TZ=Asia/Shanghai` 运行 PositionView 针对性 Vitest；保存的 `2026-08-21T02:30:00Z` 实际回显 `2026-08-21T02:30`，期望本地 `10:30` 失败 | 读取端直接截断 UTC 字符串，提交端无差别发送全部字段；改为显式 UTC→本地格式化，并只发送相对加载基线变化的字段 | 同一文件在 View 逻辑变化后重跑，4/4 PASS |

## G0 与环境所有权

- Docker Desktop Server/Client `29.6.1`，Docker Compose `v5.3.0`，20 CPU，约 7.63 GiB 内存；
- 唯一 project：`jobpilot-spec001-r2`；隔离端口配置为 PostgreSQL `55435`、Backend `58003`、Frontend dev `55176`、production Nginx `58082`，预检均无监听冲突；
- 基础 Compose 与 dev 叠加 Compose 的 `config --quiet` 均通过；Backend/Frontend `.dockerignore`、Bind Mount、版本文件、锁文件和规范命令已核对；基础镜像元数据解析/缓存构建成功；
- 针对性 Backend 测试仅常驻该 project 的 PostgreSQL，测试 Worker 使用一次性 Backend 容器；production G4 使用正常单 Worker；
- 完成后已对精确 project 执行 `down -v --remove-orphans`；复查无 `jobpilot-spec001-r2` 容器、网络或 Volume；
- `littlebluebook-dev-postgres-1` 与 `littlebluebook-dev-redis-1` 在清理前后均保持 `Paused`，未启动、停止、删除或改写。

## 验证账本

| Gate | 规范命令或步骤 | 输入范围 | 结果与证据 | 后续失效条件 |
| --- | --- | --- | --- | --- |
| G0 | `docker info`、`docker compose version`、基础/dev `docker compose config --quiet`、端口/挂载/`.dockerignore`/版本与 project 资源检查 | Docker、Compose、端口、挂载、工具链、环境所有权 | PASS；见上方 G0 | Docker/Compose、端口、挂载、镜像/锁文件或环境所有权变化 |
| G1 Backend（修复前） | `docker compose ... run --rm --no-deps backend uv run pytest -q tests/test_api_integration.py::test_correction_rejects_evidence_index_missing_from_source_result` | 修正创建 API、真实 PostgreSQL | 预期失败；非法索引返回 `201` | Router/测试或数据库输入变化后可重跑 |
| G1 Backend（修复后） | 同一针对性命令 | 修正创建、持久化、重新评估、历史结果 | PASS；1/1 | 相关 Router、模型、Workflow、测试 Fixture 或数据库变化 |
| G2 Backend | 一次性 dev Backend 容器运行 `ruff format --check .`、`ruff check .`、`pyright` | `backend/` | PASS；33 files formatted，Ruff all checks passed，Pyright `0 errors, 0 warnings, 0 informations` | Backend 代码、依赖、Dockerfile 或类型配置变化 |
| G1 Frontend（修复前） | `TZ=Asia/Shanghai` 运行 `pnpm exec vitest run tests/position-polling.spec.ts -t ...` | PositionView 时间加载和 PATCH | 预期失败；02:30Z 被直接显示为 02:30 | View/测试或时区运行环境变化后可重跑 |
| G1/G2 Frontend（修复后） | `TZ=Asia/Shanghai pnpm exec vitest run tests/position-polling.spec.ts`，随后 `pnpm format`、`pnpm lint`、`pnpm typecheck`、`pnpm build` | PositionView、相关组件测试及前端组件门禁 | PASS；Vitest 4/4，Prettier/ESLint/`vue-tsc` 通过，production build 成功；保留约 533.68 kB 主 chunk 非阻塞警告 | Frontend 代码、依赖、生成类型或 Dockerfile 变化 |
| G3 | 未运行 OpenAPI 导出/类型哈希 | API Schema、生成输入 | 按失效边界保留第 3 轮验收证据；本轮未改变 API Schema、生成输入、锁文件或挂载 | API Schema、生成脚本、OpenAPI 输入或挂载变化 |
| G4 | 隔离 production Compose 缓存构建、三服务 health/readiness、`docker compose ... --profile test run --rm --build e2e` | 受影响全栈路径 | PASS；db/backend/frontend healthy，readiness `{"status":"ok"}`，Playwright Chromium 2/2；覆盖有效/非法修正与上海时区跟踪时间 | Backend/Frontend/E2E、镜像输入、迁移或运行配置变化 |
| Hygiene | `git diff --check`；任务文件密钥/私钥/手机号模式扫描；合成 Fixture 标识检查 | 工作区及本轮任务文件 | PASS；无空白错误，无敏感字面量命中，测试数据均有“合成”或 `synthetic` 标识，工作区无 `.env` | 任务文件、Fixture、日志或配置变化 |

## 未重复运行的检查及依据

- 未重跑 OpenAPI 双轮哈希：本轮 API Schema、导出脚本、生成输入和挂载未变化；
- 未重跑 100 次 API 性能基准：创建/查询性能路径及运行基线未变化；
- 未重跑 Provider 失败元数据、证据有限修复、请求预算与真实 Provider Smoke：本轮未修改 Provider、Workflow 证据修复或预算路径；真实 Provider 仍是无用户密钥的 SHOULD 外部风险；
- 未运行 Backend 全量 pytest：Backend 仅修改修正 Router 和直接 PostgreSQL 回归，交接明确要求在无其他 Backend 改动时无需全量；
- 未运行 Frontend 全量 Vitest：只修改 PositionView，本轮执行该文件全部 4 条目标测试及完整前端格式/Lint/类型/build；
- 所有失败命令都只在对应 Router/View 或测试发生相关变化后重跑，没有无变化重复执行。

## 风险与未完成项

- 未完成项：无本轮实现未完成项；仍需新的独立验收 Agent 复测两项失败边界、受影响回归及至少一条关键端到端流程；
- 风险：production 主 chunk 约 533.68 kB 的既有非阻塞警告仍存在；真实 `deepseek-v4-flash` 付费 Smoke/P95 仍未执行，且不以 Fake Provider 冒充；
- 需要协调 Agent/用户决定的问题：无；
- Git：未 commit、push、创建 PR 或修改远程。

## 下一步建议

- 释放本返工 Agent 后，创建新的独立验收 Agent；按 `rework-2.md` 复测真实来源结果索引、非法修正不持久化、有效修正新旧结果、`Asia/Shanghai` 的 UTC 往返/空值/局部更新，并运行一条关键 production Playwright 闭环。
