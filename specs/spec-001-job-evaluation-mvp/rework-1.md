# Spec 001 第 1 轮返工

## 状态

- 轮次：1
- 状态：`Completed`
- 触发：首轮独立验收 `FAIL`
- 验收证据：`/specs/spec-001-job-evaluation-mvp/acceptance.md`
- Agent 角色：新的返工实施 Agent，不得复用初始实施或验收 Agent

## 权限与必读

- 必读：根 `AGENTS.md`、宪章、已批准 Spec、Plan、`acceptance.md`、初始 `implementation-report.md`、相关 DEC、`/.ai/workflows/rework.md`、代码/测试/Git 规则；
- 允许编辑：`/backend/`、`/frontend/`、`/tests/`、`/.github/workflows/ci.yml`、Compose/Docker/必要 README，以及本文件的“返工结果”部分；
- 禁止编辑：`spec.md`、`plan.md`、`acceptance.md`、`constitution/`、`.ai/decisions/`、`.ai/rules/`、`.ai/PROJECT_MEMORY.md`、初始实施报告；
- 禁止创建子 Agent、commit、push、PR 或修改远程；
- 保留当前全部未提交修改，只修复验收不符合项及必要回归。

## 必须修复的不符合项

### RW-001：人工修正必须影响新结果

- 来源：`F-001`，对应 `FR-009 / AC-011`；
- 不得只把修正存入 Job 输入；必须让重新评估的最终结构化结果实际反映有效修正，同时保留原结果；
- 优先在 Provider 输出后、证据/评分前按受控路径确定性应用修正，并继续把修正传入真实 Provider；禁止任意 JSON 路径越权修改元数据；
- 新增后端集成与 E2E/组件回归，验证标题等修正进入新任务而不覆盖旧任务。

### RW-002：容器化 OpenAPI 与格式门禁可复现

- 来源：`F-002`；
- 修复 Backend 容器无法写入 `frontend/openapi.json`、生成后 Prettier 漂移和类型生成/快照漂移检查；
- CI 必须在容器化工具链中确定性导出 OpenAPI、生成前端类型并验证无漂移；
- 独立执行验收报告中的原失败命令或更新后的等价 CI 命令必须通过。

### RW-003：容器化 Pyright 通过

- 来源：`F-003`；
- Backend 开发/CI 镜像补齐 Pyright 所需运行库，CI 同款容器中 `uv run pyright` 必须 0 error/0 warning。

### RW-004：消除 CI 双 Worker 竞态

- 来源：`F-004`，关联 `AC-013`；
- 后端测试阶段必须与常驻应用 Worker 隔离，不能让两个 Worker 竞争同一测试数据库队列；
- 调整 CI/Compose 测试编排或显式 Worker 开关，保持生产 E2E 仍有正常 Worker；
- CI 同款后端测试重复运行必须稳定 16/16 或更新后测试总数全部通过。

### RW-005：补齐结构化表单字段

- 来源：`F-005`，对应 `FR-001 / FR-007`；
- Profile Web 表单必须允许维护岗位偏好 `role_preferences`；岗位跟踪表单必须允许独立维护 `last_contact_at`；
- 类型、中文标签、保存/回显和针对性前端测试必须覆盖。

### RW-006：失败任务记录真实重试元数据

- 来源：`F-006`，对应 `NFR-004`；
- Provider 最终失败必须把已经发生的请求次数、Token（若 Provider 返回）、退避/重试耗时传递给 Worker；
- Worker 写入失败 Job 的 `provider_requests`、`retry_ms` 与可用 Token 元数据，不得保留误导性的全零默认值；
- 新增网络/429/5xx 耗尽后的持久化测试。

### RW-007：证据定位失败进入有限修复

- 来源：`F-007`，关联 `NFR-002 / AC-004`；
- 非 `unknown` 证据无法定位时，把具体校验反馈送回 Provider 进行受预算和总请求上限约束的有限修复；
- 修复耗尽后任务才以明确错误失败，不能第一次定位失败即终止；
- 新增修复成功、修复耗尽和预算不超限测试。

## 必须执行的回归

1. Backend 容器：Ruff format/check、Pyright、真实 PostgreSQL 全量 pytest；
2. Frontend 容器：Prettier、ESLint、`vue-tsc`、Vitest、production build；
3. OpenAPI：容器内导出、类型生成和 Git 漂移检查；
4. CI 同款后端测试编排至少连续运行两次，证明无双 Worker 竞态；
5. 生产 Compose：build、up `--wait`、readiness；
6. Playwright：完整闭环、人工修正进入新结果、失败重试和删除；
7. `git diff --check` 与合成数据/敏感信息检查。

真实 `deepseek-v4-flash` 30 样本付费 Smoke/P95 仍是无 API Key 的已披露 SHOULD 风险，不得用 Fake 冒充，也不要求返工 Agent发起付费调用。

## 完成条件

- 修复 RW-001 至 RW-007，且不降低 Spec、Plan 或测试标准；
- 在本文件末尾追加“返工结果”，按 `/.ai/prompts/result-report.md` 映射修改、命令、结果、风险和未运行项；
- 状态从 `In Progress` 改为 `Completed`；
- 返回协调 Agent，等待新的独立验收 Agent，不得自签 `PASS`。

## 返工结果

### 结论

- 角色：第 1 轮返工实施 Agent
- 状态：完成
- 一句话结果：已修复 `RW-001` 至 `RW-007`，完成容器化后端、前端、OpenAPI、双轮真实 PostgreSQL 测试、生产 Compose 与 Playwright 回归；结果等待新的独立验收 Agent签发，不在本报告中自签 `PASS`。

### 需求与验收映射

| ID | 处理结果 | 证据 |
| --- | --- | --- |
| RW-001 / FR-009 / AC-011 | 完成 | `workflow.py` 在 Provider 输出后、证据校验与评分前通过固定 allowlist 确定性应用 `parsed_job.<field>` 与 `evidence_items.<index>.status` 修正；修正继续传入 Provider；非法深层路径由 API 拒绝。后端集成与 Playwright 均验证新任务标题变为“后端平台工程师”，旧任务仍为“高级后端工程师”。 |
| RW-002 / DEC-003 / DEC-005 | 完成 | Dev Compose 将前端契约目录挂载给 Backend 导出容器；`openapi:generate` 同时格式化快照与类型。连续两轮容器导出/生成哈希一致，之后 Prettier 通过；CI 使用同一容器命令并执行 Git 漂移检查。 |
| RW-003 / DEC-005 | 完成 | Backend dev 镜像安装 `libatomic1`；容器内 `uv run pyright` 返回 `0 errors, 0 warnings, 0 informations`。 |
| RW-004 / AC-013 | 完成 | CI 只常驻 PostgreSQL，Backend 质量与测试通过隔离的一次性容器运行，避免常驻应用 Worker 与测试 lifespan Worker 竞争队列；CI 同款全量 pytest 连续两次均为 23/23。 |
| RW-005 / FR-001 / FR-007 | 完成 | Profile 表单增加“具体岗位偏好”并保存/回显 `role_preferences`；岗位跟踪表单增加独立“最近联系时间”并提交/回显 `last_contact_at`；Vitest 针对性覆盖类型化 payload 与回显。 |
| RW-006 / NFR-004 | 完成 | `ProviderFailure` 携带累计 `Usage`；OpenAI-compatible Adapter 在网络、429、5xx、Schema 失败及预算失败时保留实际请求数、已返回 Token 与退避耗时；Worker 在失败 Job 中持久化请求、Token、重试耗时和费用快照。单元与 PostgreSQL 持久化测试覆盖。 |
| RW-007 / NFR-002 / AC-004 | 完成 | 证据定位错误生成具体但仅内部使用的校验反馈并回送 Provider；最多修复 2 次，且所有 Schema、网络和证据修复共享总请求/Token 预算。测试覆盖首次修复成功、修复耗尽和两次请求预算不超限。 |

### 修改范围

- 后端：Provider 基础类型、Fake/OpenAI-compatible Adapter、证据校验、Workflow、Worker、修正 API、Docker dev 镜像、相关单元/集成测试与 Backend README；
- 前端：画像和岗位详情表单、组件测试、OpenAPI 生成/格式脚本、快照与生成类型；
- 全栈：`compose.dev.yaml`、`.github/workflows/ci.yml`、Playwright 用例和根 README；
- 本文件：状态和本“返工结果”；
- 未触及：已批准 `spec.md`、`plan.md`、首轮 `acceptance.md`、宪章、DEC、规则、Project Memory、初始实施报告、数据库迁移和远程 Git 状态。

### 验证

| 命令或步骤 | 结果 | 备注 |
| --- | --- | --- |
| Backend 容器 `uv run ruff format --check .` | 通过 | 33 个 Python 文件格式正确。 |
| Backend 容器 `uv run ruff check .` | 通过 | 无 Ruff 问题。 |
| Backend 容器 `uv run pyright` | 通过 | 0 error、0 warning、0 information；已在包含 `libatomic1` 的重建 dev 镜像中复现。 |
| 针对性 pytest：Workflow、OpenAI-compatible、API integration | 通过 | 18/18，覆盖七项返工的主要后端路径。 |
| CI 同款隔离 Backend 容器全量 `uv run pytest -q`，连续两次 | 通过 | 两轮均 23/23，连接真实 PostgreSQL，无常驻应用 Worker。 |
| Frontend 容器 `pnpm format`、`pnpm lint`、`pnpm typecheck` | 通过 | Prettier、ESLint 与 `vue-tsc --noEmit` 均无错误。 |
| Frontend 容器 `pnpm test` | 通过 | 3 个文件、6/6 Vitest；新增岗位偏好和最近联系时间保存/回显测试。 |
| Frontend 容器 `pnpm build` | 通过 | 生产构建成功；保留约 533 kB 主 chunk 的非阻塞警告。 |
| Backend 容器导出 OpenAPI + Frontend 容器生成类型，连续两轮 | 通过 | 两轮 SHA-256 一致：OpenAPI `2E027040…0EB32E`，类型 `49DE7A25…4D3CB9`；生成后 Prettier 通过。 |
| `docker compose build backend frontend`、`docker compose up -d --wait` | 通过 | 生产 `db`、`backend`、`frontend` 全部 healthy；readiness 为 `ok`。 |
| `docker compose --profile test run --rm e2e` | 通过 | Chromium 2/2；覆盖完整闭环、修正影响新结果且旧结果保留、失败重试元数据和删除。 |
| `docker compose config --quiet`（基础与 dev 叠加） | 通过 | Compose 配置有效。 |
| `git diff --check` | 通过 | 无空白错误。 |
| 合成数据/敏感模式与 Backend 日志抽查 | 通过 | 命中仅为明确标注的 `synthetic-key` 测试值；未发现真实密钥、个人资料或输入原文日志。 |

### 风险与未执行项

- 未执行真实 `deepseek-v4-flash` 30 样本付费 Smoke/P95：工作区没有用户提供的 API Key，未用 Fake Provider 冒充；该项仍是 Plan 已披露的外部 SHOULD 风险；
- 未在 GitHub 托管 Runner 实际触发 Actions；本地已逐项执行更新后的同款容器命令，工作流仍需在后续提交后由 GitHub 运行；
- 前端生产主 chunk 约 533 kB，仍有非阻塞体积警告；
- 无未完成返工项，无需协调 Agent或用户新增产品决策。

### 下一步建议

- 释放本返工 Agent，由协调 Agent创建新的独立验收 Agent，复测 `RW-001` 至 `RW-007`、受影响回归和全部 Spec 验收映射；
- 新验收 Agent应更新 `acceptance.md` 并独立签发 `PASS`、`FAIL` 或 `BLOCKED`。
