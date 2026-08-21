# Spec 001 恢复后的独立验收交接

## 基本信息

- Spec：`/specs/spec-001-job-evaluation-mvp/spec.md`，当前 `In Acceptance`；
- Plan：`/specs/spec-001-job-evaluation-mvp/plan.md`，重点执行“执行效率与验证失效边界”；
- 首轮验收：`acceptance.md`，结论 `FAIL`；
- 第 1 轮返工：`rework-1.md`，状态 `Completed`；
- 原第 2 轮验收：`acceptance-2-handoff.md`，已中断且无结论，不得复用其 Agent；
- 当前角色：新的独立验收 Agent；
- 唯一允许写入：在 `acceptance.md` 末尾追加完整的新一轮验收报告，保留首轮原文；
- 禁止修改业务代码、测试、配置、Spec、Plan、Decision、宪章、Project Memory、实施报告和返工报告；禁止 commit、push、PR；禁止创建子 Agent。

## 最小必读上下文

1. `/AGENTS.md`；
2. `/constitution/mission.md`、`/constitution/tech-stack.md`；
3. `/.ai/workflows/acceptance.md`；
4. `/.ai/rules/testing.md`、`/.ai/rules/execution-efficiency.md`；
5. `/.ai/prompts/acceptor.md`；
6. 当前 `spec.md`、Plan 的“执行效率与验证失效边界”；
7. 首轮 `acceptance.md`、`rework-1.md`；
8. `DEC-012`、当前业务 diff、相关实现与测试。

不需要复制或搜索聊天历史；仓库文件是事实来源。初始实施报告只在发现返工记录无法解释的范围时按需读取。

## G0 环境预检与所有权

- Docker Desktop 已就绪：Server `29.6.1`，20 CPU，约 8 GiB 内存；
- 当前没有 JobPilot Compose project 或容器运行；另有无关的 `littlebluebook-dev` paused project，禁止触碰；
- `.env` 不存在，使用 `--env-file .env.example`，不得创建或写入真实密钥；
- 本轮唯一 Compose project：`jobpilot-spec001-a3`；
- 建议隔离端口：`POSTGRES_PORT=55434`、`BACKEND_PORT=58002`、`FRONTEND_PORT=55175`、`JOBPILOT_PORT=58081`；
- 只允许清理 `jobpilot-spec001-a3` 自己创建的容器、网络和合成数据 Volume；
- 先运行 `docker info`、基础/dev Compose `config --quiet`，检查 `.dockerignore`、挂载和 CI 中只有 PostgreSQL 常驻的测试编排；
- 使用 BuildKit 缓存，不使用 `--no-cache`。

## 证据失效范围

第 1 轮返工修改了 Provider、Workflow、Worker、修正 API、Backend dev 镜像、Profile/Position 表单、OpenAPI 生成、CI 编排和相关测试，因此以下范围必须独立复验：

- RW-001 至 RW-007；
- `FR-001`、`FR-007`、`FR-009`；
- `NFR-002`、`NFR-004`；
- `AC-004`、`AC-011`、`AC-013`；
- 受影响的 OpenAPI、容器类型检查、真实 PostgreSQL、前端表单和关键全栈路径。

以下首轮独立证据没有被返工直接失效，可以代码审阅加代表性抽样，不机械重跑完整基准：无效 JD、历史规则版本、状态无副作用、删除 Checkpointer、API 创建/查询 P95、日志隐私。G4 关键流程仍必须覆盖成功、失败重试、人工修正和删除。

## 规范验证账本

| Gate | 本轮独立动作 | 输入范围 | 完成证据 | 失效条件 |
| --- | --- | --- | --- | --- |
| G0 | Docker/Compose/config/挂载/隔离预检 | 环境与 Compose | 记录版本、project、端口、Worker 所有权 | 环境或 Compose 变化 |
| G2 Backend | 隔离 dev Backend 容器执行 Ruff、Pyright、真实 PostgreSQL全量 pytest 一次 | Backend、Dockerfile、数据库与 Worker 编排 | 命令结果和测试数量 | Backend/依赖/Worker 变化 |
| G2 Frontend | 隔离 dev Frontend 容器执行 Prettier、ESLint、类型、Vitest、build 一次 | Frontend、生成类型与表单 | 命令结果和测试数量 | Frontend/依赖/类型变化 |
| G3 | OpenAPI 导出与类型生成连续两轮；比较操作前、两轮后的 SHA-256 | API Schema、生成脚本、挂载 | 三组哈希一致；不得留下内容变化 | API/生成输入/挂载变化 |
| G4 | 构建缓存下创建隔离 production stack，运行 Playwright 一次 | 全栈镜像、迁移、配置、E2E | healthy/readiness 和 Playwright 结果 | 任一下游运行输入变化 |

不得把 G2 Backend 连续运行两次：返工 Agent 已用两轮证明竞态修复；本轮独立运行一次并审阅 CI 只常驻 DB 即可。不得重新执行 100 次 API 性能基准，除非代码审阅发现相关路径被返工改变。

## 必须针对性确认

1. 人工标题或匹配状态修正影响新任务，旧结果不变，非法修正路径被拒绝；
2. 证据定位失败最多有限修复，成功、耗尽与总请求/Token 预算有测试和代码证据；
3. 最终 Provider 失败持久化非零请求数、实际重试耗时和可用 Token；
4. Profile 的岗位偏好和 Position 的最近联系时间可以通过 Web 保存并回显；
5. Backend dev 容器 Pyright 不再缺少 `libatomic.so.1`；
6. CI 后端测试只常驻 PostgreSQL，测试 Worker 不与应用 Worker 竞争；
7. OpenAPI/类型生成两轮稳定且格式门禁通过；
8. Playwright 覆盖成功闭环、修正、失败后独立重试和删除；
9. 日志与测试数据仍符合隐私要求。

## 结论与清理

- `PASS`：所有阻塞性需求、AC 和 RW 项满足；
- `FAIL`：写明 ID、严重程度、复现、期望与实际，不得修改实现；
- `BLOCKED`：只能用于验收 Agent 无法解除的真实外部条件；
- 真实 `deepseek-v4-flash` 30 样本付费 Smoke/P95 无 API Key，按 Plan 披露为未执行的 SHOULD 风险，不得使用 Fake 冒充；
- 完成后只清理 `jobpilot-spec001-a3`，记录清理结果，在 `acceptance.md` 追加本轮环境、风险矩阵、验证账本、完整 FR/NFR/AC 映射和最终单一结论；
- 最终只向协调 Agent 返回 `PASS`、`FAIL` 或 `BLOCKED`。
