# Technical Plan：岗位评估 MVP

> 对应 Spec 001 已于 2026-08-21 获用户批准。本 Plan 只落实已批准行为，不扩展产品范围。实施与返工已完成，最终结果见 [实施报告](implementation-report.md) 和 [验收记录](acceptance.md)。后续 Provider 能力降级与真实 Smoke 以实施报告为准；下文保留原技术计划。

## 规格映射

- Spec：`/specs/spec-001-job-evaluation-mvp/spec.md`
- 功能需求：`FR-001` 至 `FR-011`
- 非功能需求：`NFR-001` 至 `NFR-005`
- 验收标准：`AC-001` 至 `AC-014`
- 相关决策：`DEC-001` 至 `DEC-005`、`DEC-007` 至 `DEC-011`

## 方案摘要

首版交付为 Docker Compose 管理的本地单用户 Web 应用：Vue 3 SPA 通过 Nginx 访问 FastAPI 模块化单体，PostgreSQL 同时保存业务数据、异步任务状态和 LangGraph Checkpointer 数据。前端轮询持久化任务；后端进程内单 Worker 从数据库领取任务；岗位解析、匹配、面试准备和持久化由一个 LangGraph Workflow 编排。

实现采用以下边界：

- Profile、Position、Evaluation、Provider 四个后端业务模块，不拆微服务；
- Pydantic API Schema 和 LLM 输出 Schema 是数据边界，SQLAlchemy 模型不直接暴露；
- LLM 负责结构化提取和受约束的证据分类，分数、覆盖率、置信度和最终建议由确定性规则计算；
- 只有通过 Schema、证据引用和预算校验的结果才能保存为成功；
- Fake Provider 是自动化测试与默认演示路径，真实 Provider 只在用户配置 API Key 并显式选择时调用；
- OpenAPI 快照及生成的 TypeScript 类型提交到仓库，前端不手写重复 DTO。

## 参考 Provider、模型与预算

Spec 保持供应商中立。首个 Plan 的可复现参考配置为：

| 项目 | 参考值 |
| --- | --- |
| Provider | DeepSeek 官方 OpenAI-compatible API |
| Base URL | `https://api.deepseek.com` |
| 模型 | `deepseek-v4-flash`，非思考模式 |
| 选择理由 | 当前官方模型名、支持 JSON Output、成本低，且适配既有 OpenAI-compatible 边界 |
| 逻辑调用 | 最多 2 个：岗位解析与证据分类、面试准备 |
| 总输入预算 | 每次分析最多 30,000 tokens |
| 总输出预算 | 每次分析最多 10,000 tokens |
| Provider 请求预算 | 包含网络重试和 Schema 修复在内最多 9 次请求 |
| 参考成本 | 按 2026-08-21 官方 cache-miss 价格估算不超过约 0.01 美元/分析；价格只作快照，不作为永久常量 |

运行时以实际 Token 使用量执行总预算；下一次请求预计会超过剩余预算时终止并将任务置为 `failed`。单次请求完成后才返回的用量可能造成至多一个响应范围的估算偏差，必须记录实际用量。美元成本只根据可配置价格快照计算和展示，不以易变的厂商价格硬编码业务逻辑。

`.env.example` 提供 `LLM_PROVIDER`、`LLM_BASE_URL`、`LLM_MODEL`、`LLM_API_KEY`、超时、Token 预算和 `JOB_WORKER_CONCURRENCY`。真实 `.env` 被 Git 忽略；未配置密钥时 Provider 状态明确显示未配置，普通 CI 不调用真实模型。

参考资料：[DeepSeek Models & Pricing](https://api-docs.deepseek.com/quick_start/pricing/)。如果实施时官方模型名或兼容行为已变化，实施 Agent必须停止真实适配器的受影响工作并返回协调 Agent，不得静默换模型。

## 架构与数据流

```mermaid
flowchart TD
    UI[Vue 3 SPA] -->|/api| API[FastAPI]
    API --> PROFILE[Profile Service]
    API --> POSITION[Position Service]
    API --> EVAL[Evaluation Service]
    PROFILE --> DB[(PostgreSQL)]
    POSITION --> DB
    EVAL -->|事务创建 Position + queued Job| DB
    WORKER[DB-backed Async Worker] -->|claim queued| DB
    WORKER --> GRAPH[Single LangGraph Workflow]
    GRAPH --> PROVIDER[LLMProvider Protocol]
    PROVIDER --> FAKE[Fake Provider]
    PROVIDER --> REAL[OpenAI-compatible Adapter]
    GRAPH --> CHECKPOINT[(PostgreSQL Checkpointer)]
    GRAPH -->|validated result| DB
    UI -->|Vue Query polling| API
```

### 正常评估流程

1. 前端保存结构化用户画像；所有空字段保持 `unknown` 语义。
2. 前端为一次提交生成 UUID `Idempotency-Key`，提交 JD 文本。
3. API 先执行长度和最小内容校验，再在同一事务内创建 Position、不可变 Profile Snapshot 与 `queued` Evaluation Job，返回 `202 Accepted` 和任务 ID。
4. Worker 使用 PostgreSQL 行锁领取任务，将状态转为 `running`，写入开始时间和工作流线程 ID。
5. LangGraph 执行：准备输入 → 岗位解析/证据分类 → Schema 与证据校验 → 确定性评分 → 面试准备 → 最终校验 → 保存结果。
6. 成功时事务写入结果、模型元数据和耗时并将任务置为 `succeeded`；失败时只保存错误分类和脱敏摘要并置为 `failed`。
7. 前端轮询终止状态；成功读取详情，失败显示可理解摘要与重试入口。

### 重试与重新评估

- 失败重试使用原任务的不可变 JD、画像快照和人工修正，创建带 `previous_job_id` 的新任务；原任务保持 `failed`。
- 用户保存修正或更新画像后，只有点击“重新评估”才创建使用当前输入的新任务；历史结果不覆盖。
- 后端启动时把遗留 `running` 任务原子更新为 `failed/interrupted`，保留错误摘要并允许重试。
- `Idempotency-Key` 在创建接口上唯一；重复请求返回同一任务，避免双击产生重复岗位。

### 删除流程

用户二次确认后删除 Position。数据库外键删除其 Evaluation Jobs、Results、Corrections 与业务调用元数据；同一事务或受控补偿步骤按工作流线程 ID 删除 Checkpointer 数据。任一步失败都不返回伪成功。删除不影响 Profile 和其他 Position。

## 确定性匹配规则

### 证据项

每个 JD 要求映射到六个 `match-v0.1` 维度之一，并携带：

- `requirement_type`：`required` 或 `preferred`；
- `importance`：`2` 或 `1`；
- `status`：`matched`、`missing`、`conflict`、`unknown`；
- JD 证据引用；
- Profile 或人工修正证据引用；
- `ambiguous` 标志；
- 是否属于用户明确的硬性偏好。

`matched` 必须同时有 JD 要求和 Profile 支持证据；`missing` 必须存在用户明确的否定信息或可直接比较的不足，例如确认年限低于明确要求；`conflict` 必须是 JD 条件与用户明确偏好相反；其余情况必须为 `unknown`。不得仅因技能未填写而生成 `missing`。

证据引用保存 `source_type`、`source_path` 和短引用。短引用经 Unicode 与空白规范化后必须能在原输入或人工修正中定位；无法定位的非 `unknown` 结论进入 Schema 修复，最终仍失败则整项任务失败。

### 分数、覆盖率与置信度

对每个维度：

1. `known_weight` 是非 `unknown` 要求的 importance 总和；
2. `matched_weight` 是 `matched` 要求的 importance 总和；
3. 当 `known_weight > 0`，维度比例为 `matched_weight / known_weight`；全部为未知时使用中性比例 `0.5`，避免把未知当作零分；
4. 维度分数为维度权重乘以上述比例；
5. 总分是六个维度分数之和，使用 Decimal 并按 round-half-up 保留一位小数。

证据覆盖率为 `全部非 unknown importance / 全部 requirement importance`。证据可靠度对经过双方直接证据验证的项记为 `1`，含歧义但仍可定位的项记为 `0.5`，`unknown` 记为 `0`；总体置信度为按 importance 加权后的可靠度，保留两位小数。

建议先按总分使用 75/55 阈值，再应用以下覆盖规则：

- 存在用户标记为不可妥协的硬性冲突时为 `skip`；
- 其他硬性冲突使结果最多为 `caution`；
- 证据覆盖率低于 `0.50` 时不得为 `recommend`；
- 证据覆盖率低于 `0.35` 时固定为 `caution` 并突出“信息不足”，不得因中性未知分生成能力不足式 `skip`。

模型不得直接覆盖最终总分或建议。每次结果保存 `match-v0.1`，未来规则版本不重算历史数据。

## 数据模型与迁移

所有主键使用 UUID，时间使用带时区 UTC，API 返回 ISO 8601。JSONB 只保存经过 Pydantic 验证的结构化快照；常用筛选和关联字段使用普通列。

### `user_profiles`

- `id`、`singleton_key` 唯一约束；
- `target_roles`、`skills`、`projects`、`education`、`preferences` JSONB；
- `total_years`；
- `created_at`、`updated_at`、`version`。

技能项支持 `possessed`、`not_possessed` 与未填写三种语义，并允许年限、熟练度和用户证据。偏好字段支持 `soft`、`hard` 强度，只有用户明确设置才可产生 `conflict`。

### `positions`

- `id`、`jd_text`；
- 可查询的 `title`、`company`、`location`；
- `application_status`；
- 独立的 `interview_stage`、`last_contact_at`、`follow_up_at`、`next_action`；
- `latest_succeeded_job_id`；
- `created_at`、`updated_at`。

### `evaluation_jobs`

- `id`、`position_id`、`previous_job_id`、`idempotency_key`；
- `status`：`queued`、`running`、`succeeded`、`failed`、`cancelled`；
- `profile_snapshot`、`input_corrections`；
- `workflow_thread_id`、`progress_stage`；
- `queued_at`、`started_at`、`finished_at`；
- `queue_ms`、`execution_ms`、`retry_ms`；
- `error_code`、`error_summary`；
- `prompt_version`、`scoring_version`、`provider`、`model`；
- `input_tokens`、`output_tokens`、`provider_requests`、`estimated_cost_usd`。

状态转换只允许：`queued → running → succeeded|failed|cancelled`。重试创建新行，不允许终态回退。

### `evaluation_results`

- `job_id` 一对一；
- `parsed_job`、`evidence_items`、`dimension_scores`；
- `total_score`、`evidence_coverage`、`confidence`、`recommendation`；
- `reasons`、`hard_conflicts`、`gaps`、`requested_information`；
- `interview_prep`；
- `generated_at`。

### `position_corrections`

- `id`、`position_id`、`source_job_id`；
- `target_path`、`original_value`、`corrected_value`；
- `created_at`。

### 迁移与回滚

- Alembic 首个迁移创建枚举、业务表、索引和级联外键；
- LangGraph Checkpointer 使用其官方 setup/migration 入口，业务迁移不得直接假设内部表结构；
- 升级顺序为 PostgreSQL 就绪 → Alembic upgrade → Checkpointer setup → API/Worker readiness；
- 回滚应用镜像前先执行兼容性检查；开发期可通过 Alembic downgrade 回滚业务 Schema；删除本地 Volume 属于破坏性重置，不作为普通回滚步骤。

## 接口与 Schema

API 使用 `/api` 前缀，首版不增加无需求支撑的 `/v1`。

| 方法与路径 | 行为 | 主要响应 |
| --- | --- | --- |
| `GET /api/health/live` | 进程存活 | `200` |
| `GET /api/health/ready` | PostgreSQL 与 Worker 就绪 | `200/503` |
| `GET /api/config/provider` | 只返回配置状态、Provider 和模型，不返回密钥 | `200` |
| `GET /api/profile` | 读取本地单用户画像 | `200/404` |
| `PUT /api/profile` | 创建或完整更新画像 | `200` |
| `POST /api/evaluations` | 校验输入并创建 Position + Job | `202` |
| `GET /api/evaluations/{job_id}` | 查询任务状态；成功时包含结果链接或结果 | `200/404` |
| `POST /api/evaluations/{job_id}/retry` | 使用相同不可变输入重试失败任务 | `202/409` |
| `GET /api/positions` | 分页列出保存岗位 | `200` |
| `GET /api/positions/{position_id}` | 岗位、最新结果与历史尝试 | `200/404` |
| `PATCH /api/positions/{position_id}/tracking` | 独立更新用户明确提交的跟踪字段 | `200/404/422` |
| `POST /api/positions/{position_id}/corrections` | 保存人工修正 | `201/404/422` |
| `POST /api/positions/{position_id}/evaluations` | 使用当前画像与修正重新评估 | `202/404` |
| `DELETE /api/positions/{position_id}` | 二次确认由前端完成，后端删除关联数据 | `204/404/409` |

错误响应统一为 `{code, message, field_errors?, retryable, request_id}`，message 使用中文且不回显敏感原文。OpenAPI 生成结果必须确定，前端使用 `openapi-typescript` 与 `openapi-fetch`。

LLM Schema 至少拆为：`JobAnalysisOutput` 与 `InterviewPreparationOutput`。Provider Protocol 只接收消息、目标 Schema、预算上下文和调用元数据，返回结构化候选值与用量；领域层不依赖 Provider SDK 类型。

## 前端交付

Vue Router 提供：

- `/`：岗位列表、状态筛选、创建分析入口；
- `/profile`：结构化画像创建与编辑；
- `/positions/:id`：任务进度、岗位解析、证据、评分、建议、差距、面试准备、跟踪字段、修正、重试、重新评估和删除。

TanStack Vue Query 管理 Profile、Position、Job 轮询与失效；Pinia 只保存导航级客户端状态。终态后立即停止轮询。提交期间禁用重复按钮，同时依赖后端 Idempotency-Key 兜底。

Element Plus 按需加载，界面和错误默认中文。结果页必须将 `matched`、`missing`、`conflict`、`unknown` 用文字与非颜色标识共同区分；分数旁同时展示规则版本、覆盖率和置信度，低覆盖率提示不能被视觉弱化。

## 容器与仓库结构

预期新增：

```text
backend/
  app/{core,profile,position,evaluation,providers}/
  migrations/
  tests/
  pyproject.toml
  uv.lock
frontend/
  src/{api,components,features,router,views}/
  tests/
  package.json
  pnpm-lock.yaml
  openapi.json
tests/e2e/
compose.yaml
compose.dev.yaml
Dockerfile / nginx config（按职责放置）
.env.example
.github/workflows/ci.yml
```

- 开发 Compose 使用 Bind Mount、Vite/FastAPI 热更新和仅绑定 `127.0.0.1` 的开发端口；
- 运行 Compose 只公开 Nginx，API 与 PostgreSQL 仅在内部网络；
- 前后端使用多阶段 Dockerfile；
- PostgreSQL 使用命名 Volume；备份与恢复脚本只操作显式文件路径并要求确认；
- 工具链通过容器执行，锁文件与 Python/Node 版本文件提交。

## 安全与隐私

- `.env`、备份、Playwright 产物和本地日志进入 `.gitignore`；仓库只保存合成数据；
- 日志使用 request/job/position ID，不输出 JD、Profile、Prompt、原始响应或 API Key；
- 数据库错误与 Provider 错误映射为稳定分类和脱敏中文摘要；
- 前端无法读取 API Key，配置接口只返回布尔状态；
- LLM 输入只包含本次分析需要的最少画像字段；
- 完整 Prompt 与原始模型响应默认不落库；
- 删除接口级联清理业务数据并删除 Checkpointer 线程；
- 没有自动投递、消息发送、外部账号修改或其他外部副作用。

## 实施范围

- 允许编辑目录：`/backend/`、`/frontend/`、`/tests/`、`/.github/`、根目录容器/配置/README 文件，以及当前 Spec 的 `implementation-report.md`；
- 允许新增：应用代码、迁移、OpenAPI 快照、生成类型、合成 Fixtures、Docker/Compose/CI/备份恢复材料；
- 禁止编辑：已批准 `spec.md`、`/constitution/`、`/.ai/decisions/`、`/.ai/rules/` 和 `/.ai/PROJECT_MEMORY.md`；
- 非目标：账号、多租户、浏览器插件、自动投递、Redis/Celery、pgvector、SSE/WebSocket、产品内 Multi-Agent、公网部署、真实模型 CI。

## 测试与验收策略

| AC | 验证方式 | 测试位置或命令 |
| --- | --- | --- |
| AC-001 | Fake Provider 完整成功路径，校验 Schema、证据、评分与建议 | 后端集成测试 + Playwright |
| AC-002 | 未填写技能必须为 `unknown`，覆盖率/置信度下降 | 后端领域单测 |
| AC-003 | 硬地点冲突覆盖高技能分数 | 后端领域单测 + 组件测试 |
| AC-004 | 所有非 unknown 证据可定位到合成输入 | 后端 Schema/证据校验测试 + E2E |
| AC-005 | 空白、过短、超长和非 JD 输入不创建任务且不调用 Provider | API 集成测试 |
| AC-006 | 修改规则常量后旧结果仍显示 `match-v0.1` | 数据库集成测试 |
| AC-007 | 无画像证据时不生成虚构经历答案 | Provider 输出校验测试 + E2E |
| AC-008 | `recommend` 完成后状态仍为 `saved` | API 集成测试 |
| AC-009 | Profile 创建、空字段和更新不重算历史 | API/前端组件测试 |
| AC-010 | Tracking PATCH 只改变提交字段 | API 集成测试 + 组件测试 |
| AC-011 | 修正与模型结果分离，重新评估保留历史 | 数据库集成测试 + E2E |
| AC-012 | `202`、合法状态转换、轮询终止与结果读取 | 集成测试 + Vue Query 测试 + E2E |
| AC-013 | 超时、429、5xx、Schema 失败、中断恢复和新任务重试 | Provider/Worker 单测 + PostgreSQL 集成测试 + E2E |
| AC-014 | 删除 Position 清理全部关联数据但保留 Profile/其他岗位 | PostgreSQL 集成测试 + E2E |

额外门禁：

- 后端：Ruff format/check、Pyright、pytest（单元与真实 PostgreSQL 集成）；
- 前端：Prettier、ESLint、`vue-tsc --noEmit`、Vitest；
- 契约：重新导出 OpenAPI 并生成类型后 Git 无漂移；
- 容器：生产镜像构建、Compose 健康检查；
- E2E：Playwright Chromium + 完整容器栈 + Fake Provider；
- 隐私：扫描提交内容与日志 Fixtures，不得包含真实数据或密钥。

### 性能基准条件

- 本地基线：4 vCPU、8 GiB 可用内存、SSD、Docker Desktop/WSL2，容器已启动并通过 readiness；
- 常规 JD：800–4,000 个中文字符，画像序列化后不超过 6,000 个中文字符；
- 样本：至少 30 份合成软件工程/AI 工程 JD；
- API P95：预热后至少 100 次创建与查询请求，分别验证 1 秒和 500 毫秒 MUST；
- 模型 P95：参考 `deepseek-v4-flash`、非思考模式、Worker 并发 1、无重试，至少 30 次显式真实 Smoke 样本；没有用户 API Key 时记录为未执行，不把 Fake Provider 延迟冒充真实 Provider 指标；
- 60 秒模型目标为 SHOULD，不阻塞不依赖外部服务的普通 CI；排队、执行和重试耗时分开记录。

## 实施顺序

1. 初始化 Python/Node 工具链、容器、迁移和健康检查；
2. 实现 Profile、Position、Evaluation 数据模型与 API；
3. 实现 Provider Protocol、Fake/OpenAI-compatible Adapter、预算与错误分类；
4. 实现 LangGraph Workflow、确定性评分、Worker 恢复和删除；
5. 导出 OpenAPI，生成前端类型并完成三个页面的用户闭环；
6. 完成单元、集成、组件、E2E、容器和 CI；
7. 同步运行文档并写 `implementation-report.md`。

整个阶段只使用一个实施 Agent，前后端不得拆给并行实施 Agent。

## 执行效率与验证失效边界

以下是当时返工与验收的计划记录，相关轮次已收口，不是待执行任务；后续修改的验证范围按当前 AGENTS.md 判断。

本 Plan 的后续返工与验收应用 [`DEC-012`](../../.ai/decisions/DEC-012-evidence-driven-execution-efficiency.md) 和 `/.ai/rules/execution-efficiency.md`，不设置时间上限，但禁止无变化重复全量门禁。

### 规范门禁

| Gate | 当前规范入口 | 主要输入 | 典型失效条件 |
| --- | --- | --- | --- |
| G0 | `docker info`、基础/dev `docker compose config --quiet` | Docker daemon、Compose、挂载、端口、project | Docker/Compose、挂载、端口或环境所有权变化 |
| G1 Backend | 隔离 Backend 容器运行直接相关 pytest | 修改的后端模块和对应测试 | 相关模块、Schema、测试 Fixture 变化 |
| G1 Frontend | Frontend 容器运行直接相关 Vitest | 修改的 View/API/组件和对应测试 | 相关前端文件、生成类型或 MSW Fixture 变化 |
| G2 Backend | Backend 容器 Ruff、Pyright、真实 PostgreSQL pytest | `backend/`、测试数据库和 Worker 编排 | Backend 代码、依赖、Dockerfile、数据库或 Worker 生命周期变化 |
| G2 Frontend | Frontend 容器 Prettier、ESLint、`vue-tsc`、Vitest、build | `frontend/` 与锁文件 | 前端代码、依赖、生成类型或 Dockerfile 变化 |
| G3 | Backend 导出 OpenAPI、Frontend 生成类型、受影响镜像 build | API Schema、生成脚本、Docker/锁文件 | API/生成输入、Dockerfile、锁文件或构建上下文变化 |
| G4 | 隔离 production Compose + Playwright 关键闭环 | 全栈镜像、迁移、配置、E2E | 任一下游运行输入或关键用户路径变化 |

### 当前恢复规则

- 第 1 轮返工报告中的通过结果是实施证据，不是最终独立验收结论；
- 新验收 Agent 必须独立复测 RW-001 至 RW-007、受影响的 `FR-001`、`FR-007`、`FR-009`、`NFR-002`、`NFR-004`、`AC-004`、`AC-011`、`AC-013`，并运行至少一个关键 Playwright 全栈流程；
- 未受返工影响的低风险范围通过代码审阅和代表性抽样验证，不再机械重跑初始实施、首轮验收和返工的全部命令；
- 验收使用新的隔离 Compose project、数据库和 Worker 生命周期，复用本地镜像层但不复用业务数据；
- 同一失败命令只有在相关代码、配置或环境变化后才可重跑，并在验收账本说明变化。

## 风险与回滚

- 风险：模型对证据状态分类不稳定。缓解：严格 Schema、引用定位、确定性评分、Fake Fixtures 和有限修复；回滚到最近可用 Prompt 版本。
- 风险：进程内 Worker 在重启时中断。缓解：数据库状态机、启动恢复、不可变尝试和显式重试；不宣称 exactly-once 外部调用。
- 风险：Checkpointer 与业务删除不同步。缓解：显式线程 ID、受控删除顺序、失败返回 409 与补偿测试。
- 风险：真实 Provider 延迟和价格变化。缓解：配置化模型、Token 硬预算、价格快照、Fake CI 和手动 Smoke。
- 风险：首轮交付范围较大。缓解：按实施顺序保持可运行纵切，禁止引入非目标依赖。
- 回滚：应用镜像/代码回退 + 兼容迁移 downgrade；任何包含用户数据的 Volume 不自动删除。

## 待决事项

- 无阻塞待决事项。GitHub 仓库正式公开时点仍按 `Q-002` 在对外发布前决定，不影响本地实施。
