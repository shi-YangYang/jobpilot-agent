# Spec 001 独立验收报告

## 结论

- 角色：独立验收 Agent
- 日期：2026-08-21
- 最终结论：**FAIL**
- 原因：主要成功、失败、恢复和删除流程可以运行，但 `FR-009 / AC-011` 的人工修正在默认 Fake Provider 路径中没有实际进入新结果；同时仓库声明的容器化质量、OpenAPI 与 CI 门禁存在可复现失败。另有结构化画像和跟踪表单未覆盖 Spec 明确字段。

本结论不修改实现，不以实施报告中的自测声明替代独立验证。

## 验收环境与范围

- 宿主：Windows / PowerShell，Docker Desktop Server `29.6.1`，Docker Compose `v5.3.0`；Docker 可用资源为 20 CPU、约 8 GiB 内存。
- 运行形态：生产 Compose 仅公开 `127.0.0.1:8080`；验收结束时 `db`、`backend`、`frontend` 均为 `healthy`。
- Provider：普通自动化与产品闭环使用 `fake / jobpilot-fake-v0.1`；未配置真实 API Key。
- 数据：只使用合成画像与合成 JD；性能和删除验证产生的岗位已通过产品删除 API 清理。
- 审阅范围：当前工作区 diff、后端模型/Schema/API/Worker/Workflow/Provider/迁移、前端三个页面、Compose、CI、OpenAPI、现有后端/前端/E2E 测试。
- 未执行：`deepseek-v4-flash` 真实模型 30 样本 Smoke/P95。该检查需要用户密钥和付费外部调用，Plan 将 60 秒目标定义为 SHOULD；未用 Fake 延迟冒充真实模型结果。

## 独立运行证据

| 检查 | 结果 | 证据摘要 |
| --- | --- | --- |
| `docker compose config --quiet` | PASS | Compose 配置可解析。 |
| `docker compose up -d --build --wait` | PASS | 生产镜像构建成功，三个服务 healthy，readiness 返回 `{"status":"ok"}`。 |
| 后端 `uv run ruff format --check .`、`uv run ruff check .` | PASS | 32 个文件格式正确，Ruff 无问题。 |
| CI 同款 dev 容器内 `uv run pyright` | **FAIL** | Pyright 下载的 Node 启动时报 `libatomic.so.1: cannot open shared object file`。 |
| 停止常驻 Backend 后，以一次性 dev 容器运行 `uv run pytest -q` | PASS | 16/16 通过，使用真实 PostgreSQL。 |
| CI 同款“常驻 Backend + `exec pytest`” | **FAIL（竞态）** | `test_failed_attempt_retries_as_new_linked_job` 的新重试再次进入 `failed`；常驻服务 Worker 与测试 lifespan Worker 同时领取同一数据库队列。 |
| 前端 `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build` | PASS | 4/4 Vitest 通过；生产构建成功，存在非阻塞的 532 kB chunk 警告。 |
| 前端 `pnpm format` | **FAIL** | Prettier 报 `openapi.json` 格式不符合。 |
| CI 同款 Backend 容器内 `uv run python -m scripts.export_openapi` | **FAIL** | 脚本写入 `/frontend/openapi.json`，但 Backend 容器没有该挂载，抛出 `FileNotFoundError`。 |
| `docker compose --profile test run --rm e2e` | PASS | Playwright Chromium 2/2：完整闭环与失败后新任务重试均通过。 |
| API 性能独立样本 | PASS（MUST 部分） | 887 字符合 Plan 常规长度的合成 JD；预热就绪栈中 100 次创建 P95 `15.57 ms`，100 次查询 P95 `10.38 ms`，分别低于 1 秒和 500 ms。 |
| 删除与 Checkpointer 实查 | PASS | 成功任务删除前 `checkpoints` 有 5 行，删除后为 0；岗位 API 为 404，画像仍为 200。 |
| 敏感模式与容器日志抽查 | PASS | 未发现真实密钥、手机号或求职资料；日志只显示方法、路径、状态和内部 ID，未输出合成 JD/画像原文。 |
| `git diff --check` | PASS | 无空白错误；验收 Agent 未修改业务实现。 |

## FR 与 NFR 映射

| ID | 结论 | 独立证据 |
| --- | --- | --- |
| FR-001 | **FAIL** | Profile API/数据库支持结构化字段、空值、来源和历史快照；但结构化表单把 `role_preferences` 固定为 `null`，没有“岗位偏好”录入入口，未完整覆盖 MUST 字段。 |
| FR-002 | PASS | 空、过短、过长和非 JD 输入均返回中文 422，独立后端测试验证不创建 Job。 |
| FR-003 | PASS | `ParsedJob` 固定包含 10 类字段；Fake 完整路径为每项保存 JD 引用或 `unknown`。 |
| FR-004 | PASS | 领域规则区分四种证据状态，未知使用中性维度分并降低覆盖率/置信度；硬性地点冲突覆盖技能高分。 |
| FR-005 | PASS | 结果包含三态建议、理由、冲突、差距和待补信息；界面同时展示版本、覆盖率、置信度并声明不是录用概率。 |
| FR-006 | PASS | 原文、历史任务、结构化结果、时间和 `match-v0.1` 均持久化；画像更新不改写旧结果。 |
| FR-007 | **FAIL** | API 有独立 `last_contact_at` 字段，但产品跟踪表单与提交 payload 没有“最近联系时间”入口；终端用户不能在 Web 闭环中维护该 Spec 字段。 |
| FR-008 | PASS | 面试题关联岗位要求；无画像证据时 Fake 路径明确要求补充真实经历或准备计划。 |
| FR-009 | **FAIL** | 修正记录与原结果分开且带时间；但默认 Fake Provider 完全不读取 `corrections`，实测重新评估仍输出修正前标题，见 `F-001`。 |
| FR-010 | PASS | 202、持久化状态、成功后结果、失败摘要、新任务重试和启动恢复均有实现及自动化证据；CI 测试编排竞态另见 `F-004`。 |
| FR-011 | PASS | 前端二次确认；实查删除业务记录和 Checkpointer，保留画像，普通 API 不再返回岗位。 |
| NFR-001 | PASS | `.env`/日志/产物忽略规则、配置接口、日志与仓库抽查符合隐私边界。 |
| NFR-002 | PASS（有 Plan 偏差） | OpenAI-compatible Adapter 对 Pydantic Schema 最多三次尝试，最终失败不写成功结果；但证据引用定位失败未进入 Plan 要求的修复循环，见 `F-007`。 |
| NFR-003 | PASS | 成功任务保存 Prompt/评分版本、Provider、模型、Token、生成时间和结果证据，普通日志不含密钥或输入正文。 |
| NFR-004 | **FAIL** | 两项 API P95 MUST 达标；但真实 Provider 在有限网络重试耗尽时，`ProviderFailure` 不携带用量/等待元数据，Worker 失败路径也不写 `retry_ms`/请求次数，失败任务会显示为 0，未满足“分别记录重试耗时”的 MUST。真实模型 60 秒 SHOULD 未测。 |
| NFR-005 | PASS | Workflow 只依赖项目 `LLMProvider` Protocol；Fake 与 OpenAI-compatible Adapter 可替换，领域层未依赖厂商 SDK 类型。 |

## AC 映射

| ID | 结论 | 证据 |
| --- | --- | --- |
| AC-001 | PASS | 后端真实 PostgreSQL集成测试与 Playwright 完整路径返回解析、证据、分项/总分、置信度和建议。 |
| AC-002 | PASS | 未填写 Docker 被标记 `unknown`，覆盖率和置信度降低，界面显示补充提示。 |
| AC-003 | PASS | 上海硬偏好与北京线下 JD 产生 `conflict`，最终为 `skip`，不是无条件推荐。 |
| AC-004 | PASS | 非 unknown 引用需能在合成 JD/画像/修正输入中定位；详情页显示 JD 和画像短引用。 |
| AC-005 | PASS | 四类无效输入返回 422，数据库 Job 数保持 0。 |
| AC-006 | PASS | 历史成功结果保留 `match-v0.1`，画像更新和新尝试不覆盖旧结果。 |
| AC-007 | PASS | 无画像证据的面试指导提示补充或准备，未生成声称用户做过的项目。 |
| AC-008 | PASS | `recommend/skip` 等建议完成后岗位仍为 `saved`，没有自动投递副作用。 |
| AC-009 | PASS（受 FR-001 范围缺口影响） | 已暴露字段可创建/更新，空字段保持未知，旧岗位不自动重算；缺失岗位偏好表单入口单列为 FR-001 失败。 |
| AC-010 | PASS（受 FR-007 UI 缺口影响） | API `PATCH` 使用 `exclude_unset`，独立测试只改 `next_action` 时其他字段不变；最近联系时间缺少 Web 入口单列为 FR-007 失败。 |
| AC-011 | **FAIL** | 修正和新任务都创建成功、旧结果也保留，但修正值未反映到默认 Provider 的新分析结果。 |
| AC-012 | PASS | 202 + Job ID、queued/running/succeeded、终态后停止轮询及成功后结果读取已由集成和组件/E2E 验证。 |
| AC-013 | PASS（CI 稳定性失败） | 生产 Compose 的失败任务保持无结果，点击重试创建关联新 Job 并成功；启动恢复单测通过。CI 同款执行存在双 Worker 竞态，见 `F-004`。 |
| AC-014 | PASS | 删除前后直接查询 Checkpointer 和产品 API，确认岗位、任务/结果/修正/线程清除，画像保留。 |

## 不符合项与复现

### F-001（高）：人工修正没有进入默认产品结果

- 对应：`FR-009`、`AC-011`。
- 位置：`backend/app/evaluation/workflow.py` 将修正传给 Provider；`backend/app/providers/fake.py::_analyze` 只读取 `jd_text` 和 `profile`，不读取 `corrections`。
- 复现：创建标题为“高级后端工程师”的合成 JD并等待成功；保存 `parsed_job.title = 后端平台工程师` 修正；点击重新评估并等待新任务成功。
- 期望：新尝试以人工修正为新输入，标题或对应确定性覆盖结果为“后端平台工程师”；原尝试保持不变。
- 实际：原任务和新任务标题均为“高级后端工程师”；新任务虽带 `previous_job_id`，但用户修正没有影响结果。

### F-002（高）：容器化 OpenAPI/格式门禁必然失败

- 对应：Technical Plan 契约门禁、DEC-003、DEC-005。
- 复现 A：在已启动的 dev Compose 中执行 CI 原命令 `docker compose -f compose.yaml -f compose.dev.yaml exec -T backend uv run python -m scripts.export_openapi`。
- 实际 A：`FileNotFoundError: /frontend/openapi.json`；Backend 容器没有前端目录挂载。
- 复现 B：执行 CI 原命令 `... exec -T frontend pnpm format`。
- 实际 B：Prettier 对 `openapi.json` 报格式失败。
- 期望：OpenAPI 可在容器工具链中确定性导出、生成类型并通过无漂移和格式检查。

### F-003（高）：容器化 Pyright 门禁失败

- 对应：DEC-005、Technical Plan 后端额外门禁。
- 复现：dev Compose 启动后执行 `.github/workflows/ci.yml` 中的 `exec -T backend uv run pyright`。
- 期望：严格类型检查 0 error。
- 实际：Pyright 的 Node 进程因 Backend dev 镜像缺少 `libatomic.so.1` 无法启动。实施报告中的“Pyright 通过”无法由规定容器路径复现。

### F-004（高）：CI 的 PostgreSQL 测试编排存在双 Worker 竞态

- 对应：DEC-005、`AC-013` 的可重复验收。
- 复现：按 CI 先 `up -d` 启动带 Worker 的 Backend，再在同一服务容器 `exec -T backend uv run pytest -q`。
- 期望：测试稳定 16/16。
- 实际：一次独立运行中，失败重试用例的新 Job 被另一 Fake Provider 实例领取并再次触发 `[FAKE_FAIL_ONCE]`，断言由预期 `succeeded` 变为 `failed`。停止常驻 Backend 后用一次性容器运行相同测试则 16/16 通过，证明问题来自 CI 编排而非该轮测试数据。

### F-005（中）：结构化表单和跟踪表单缺少 Spec 字段

- 对应：`FR-001`、`FR-007`。
- 复现：打开 `/profile` 与岗位详情页。
- 期望：可通过结构化表单维护岗位偏好；可在跟踪表单维护独立的最近联系时间。
- 实际：Profile payload 将 `role_preferences` 固定为 `null`；Position 表单只提交状态、面试阶段、下一步和跟进时间，不提供 `last_contact_at`。

### F-006（中）：失败任务丢失真实重试耗时与请求次数

- 对应：`NFR-004`。
- 位置：`OpenAICompatibleProvider` 在网络/限流重试耗尽时只抛出不含 `Usage` 的 `ProviderFailure`；`EvaluationWorker._fail` 只写错误、完成时间和执行耗时。
- 期望：无论最终成功或失败，排队、执行和实际重试耗时分别记录，模型请求次数可追溯。
- 实际：有限重试后失败的任务保留默认 `retry_ms = 0`、`provider_requests = 0` 和 Token 0，掩盖已经发生的等待与请求。

### F-007（中）：证据定位失败没有按 Plan 进入有限修复

- 对应：Technical Plan“证据引用”规则，关联 `AC-004`、`NFR-002`。
- 位置：`workflow.analyze` 在 Provider 已返回后调用 `validate_evidence`；`EvaluationWorker` 捕获 `ValueError` 后立即把任务置为 `evidence_validation_failed`。
- 期望：无法定位的非 unknown 引用进入有限 Schema/证据修复，耗尽后才失败。
- 实际：第一次证据定位失败即终止任务，没有把错误反馈给 Provider 修复。

## 风险与未执行项

- 真实 DeepSeek 模型名称、JSON Output 兼容性、付费预算、延迟和 30 样本 P95 均未验证；这是已披露的外部 SHOULD 风险，不是本次 FAIL 的唯一原因。
- GitHub 托管 Actions 未实际触发；但本地按工作流中的原命令已经复现 Pyright、格式、OpenAPI 和 pytest 编排问题，因此当前工作流不能视为可发布门禁。
- 前端生产主 chunk 约 532 kB，为当前非阻塞风险。

## 最终签发

**FAIL**

必须先返工上述高严重度问题，并由新的独立验收 Agent重新执行失败命令及 `FR-001`、`FR-007`、`FR-009`、`NFR-004`、`AC-011` 的针对性验证；不得把现有成功的 E2E 或 Fake Provider 结果替代真实模型 SHOULD 风险披露。

---

# Spec 001 第 3 轮独立验收报告

## 结论

- 角色：第 3 个、全新的独立验收 Agent；
- 日期：2026-08-21；
- 最终结论：**FAIL**；
- 原因：`RW-002`、`RW-003`、`RW-004`、`RW-006`、`RW-007` 以及有效的标题/匹配状态修正路径已通过独立复验，容器化 G0–G4 门禁也全部通过；但 `RW-001` 仍会接受不存在的匹配项修正路径，`RW-005 / FR-007 / AC-010` 的最近联系时间在中国时区保存回显时会发生 8 小时偏移，并可在用户只想更新其他跟踪字段时静默改写已保存时间。两项均为可返工的不符合项。

本轮没有修改业务代码、配置、Spec、Plan、Decision、宪章、Project Memory、实施/返工报告，也没有 commit、push 或 PR。唯一写入是把本报告追加到本文件。

## 验收环境、所有权与 G0

- 宿主：Windows / PowerShell；Docker Desktop Server `29.6.1`，Docker Compose `v5.3.0`，20 CPU，`8,192,692,224` bytes 内存（约 7.63 GiB）；
- 唯一 Compose project：`jobpilot-spec001-a3`；使用 `--env-file .env.example`，工作区不存在 `.env`，未创建或写入真实密钥；
- 隔离端口：`POSTGRES_PORT=55434`、`BACKEND_PORT=58002`、`FRONTEND_PORT=55175`、`JOBPILOT_PORT=58081`；预检时均无监听冲突；
- 基础 Compose 和 dev 叠加 Compose 的 `config --quiet` 均通过；`backend/.dockerignore` 排除虚拟环境/缓存/覆盖率，`frontend/.dockerignore` 排除依赖/构建/测试产物；
- CI 审阅确认质量阶段只常驻 PostgreSQL，Backend 检查与 pytest 使用 `run --rm --no-deps backend`，没有常驻应用 Worker 与测试 lifespan Worker 竞争同一队列；生产 E2E 仍启动正常 Worker；
- 预检发现旧 `jobpilot` project 只有退出容器；无状态竞争。无关 `littlebluebook-dev` 的 PostgreSQL/Redis 全程保持 `Paused`，未触碰；
- 构建复用 BuildKit 缓存，没有使用 `--no-cache`。

## 风险矩阵

| 范围 | 风险 | 结论 | 独立证据 |
| --- | --- | --- | --- |
| 人工修正边界 | 高 | **FAIL** | 有效标题与匹配状态修正影响新任务且旧结果不变；但 `evidence_items.99.status` 在来源结果仅 2 项时仍返回 `201`。 |
| Profile/Position Web 表单 | 高 | **FAIL** | 岗位偏好保存/回显通过；最近联系时间使用 UTC 字符串直接 `slice(0, 16)`，Asia/Shanghai 下回显和再次保存发生 8 小时偏移。 |
| Provider 失败元数据 | 高 | PASS | 网络、429、5xx 耗尽测试与真实 PostgreSQL 持久化测试通过；Worker 保存请求数、Token、重试耗时和费用快照。 |
| 证据定位与预算 | 高 | PASS | 首次修复成功、修复耗尽、总请求预算 2 的三条测试通过；代码审阅确认所有证据修复共享请求/Token 预算。 |
| CI / 容器工具链 | 高 | PASS | dev 镜像 Pyright 0 错误；CI 只常驻 DB；真实 PostgreSQL 全量测试一次 23/23。 |
| OpenAPI / 生成类型 | 高 | PASS | 操作前、连续两轮后的 OpenAPI 与类型 SHA-256 完全一致，生成后无内容漂移。 |
| 生产全栈 | 高 | PASS | production 三服务 healthy，readiness `ok`，Playwright Chromium 2/2。 |
| 删除、隐私与日志 | 中 | PASS | E2E 和两次针对性合成岗位均通过产品 API 删除；删除代码显式清 Checkpointer；日志只含方法、路径、状态和内部 ID。 |
| API 性能 | 中 | PASS（保留证据） | 首轮独立 100 次样本的创建 P95 `15.57 ms`、查询 P95 `10.38 ms` 未被返工涉及的创建/查询路径变化失效；本轮按失效边界未机械重跑。 |
| 真实 Provider | 外部 SHOULD 风险 | 未执行 | 无用户 API Key，未执行 `deepseek-v4-flash` 30 样本付费 Smoke/P95，也未用 Fake 冒充。 |

## G0–G4 验证账本

| Gate | 规范动作 | 输入范围 | 本轮结果与证据 | 失效条件 |
| --- | --- | --- | --- | --- |
| G0 | `docker info`；基础/dev `docker compose config --quiet`；端口、挂载、`.dockerignore`、CI Worker 所有权审阅 | Docker、Compose、端口、挂载、CI | PASS；Server `29.6.1`、Compose `v5.3.0`；四个隔离端口空闲；仅 DB 常驻测试编排 | Docker/Compose、挂载、端口或 CI 编排变化 |
| G2 Backend | dev Backend 容器依次运行 Ruff format/check、Pyright、真实 PostgreSQL 全量 pytest 一次 | `backend/`、dev Dockerfile、数据库、测试 Worker | PASS；Ruff 33 files / all checks passed；Pyright `0 errors, 0 warnings, 0 informations`；pytest `23/23` | Backend、依赖、Dockerfile、数据库或 Worker 生命周期变化 |
| G2 Frontend | dev Frontend 容器依次运行 Prettier、ESLint、`vue-tsc`、Vitest、build 一次 | `frontend/`、生成类型、表单 | PASS；格式/Lint/类型无错误；Vitest 3 files、6/6；build 成功。主 chunk `533.11 kB` 警告非阻塞 | Frontend、依赖、类型或 Dockerfile 变化 |
| G3 | 容器内 OpenAPI 导出与类型生成连续两轮，对比操作前/两轮后 SHA-256 | API Schema、生成脚本、dev 挂载 | PASS；OpenAPI 三次均 `2E027040DBF6BBC69B08A7DF960FA00CE5ADF4E22FE68F2EA9A29FE9CF0EB32E`；类型三次均 `49DE7A25792FBF0AF89EA1E1D491BA92704CC9D46BE9EEBBE9BB5482DB4D3CB9` | API/生成输入/挂载变化 |
| G4 | 缓存构建 production stack，`up -d --wait`、readiness、Playwright 一次 | 全栈镜像、迁移、配置、E2E | PASS；db/backend/frontend healthy；`GET /api/health/ready` 为 `{"status":"ok"}`；Chromium 2/2，15.4s | 任一下游运行输入或关键路径变化 |
| Targeted | 有效/非法修正、时区换算、代码和测试审阅 | RW-001..RW-007 | **FAIL**；有效状态修正通过，但非法索引返回 201；Asia/Shanghai 时间回显/重提交偏移 | 修正 API 或 Position 表单变化 |
| Privacy | `git diff --check`、敏感字面量、生产日志抽查 | 工作区与运行日志 | PASS；仅命中 README 占位值和明确的 `synthetic-key`；未见真实手机号、密钥、JD/Profile 原文日志 | 日志、Fixture、配置或数据变化 |

## RW-001 至 RW-007 映射

| ID | 结论 | 独立证据 |
| --- | --- | --- |
| RW-001 | **FAIL（边界）** | Playwright 验证标题修正后新结果为“后端平台工程师”、旧结果仍为“高级后端工程师”。针对性 API 又验证 `Docker` 状态由旧任务 `unknown` 变为新任务 `missing`，旧任务保持 `unknown` 且 `previous_job_id` 正确。但来源结果只有 2 个证据项时，保存 `evidence_items.99.status` 仍返回 `201`，没有拒绝不存在的单项匹配路径。 |
| RW-002 | PASS | Backend 可向 `/frontend/openapi.json` 导出；Frontend 生成/格式化连续两轮稳定，三组哈希一致。 |
| RW-003 | PASS | 包含 `libatomic1` 的 dev Backend 镜像内 Pyright 完整运行，0/0/0。 |
| RW-004 | PASS | CI 只启动 `db`；本轮按相同一次性 Backend 编排运行真实 PostgreSQL pytest 一次，23/23，无双 Worker 竞态。 |
| RW-005 | **FAIL** | Profile 岗位偏好组件测试覆盖保存和回显并通过；Position 最近联系时间字段存在且 payload 类型正确，但 UTC → 表单值直接截断导致非 UTC 浏览器时区回显错误，并会在再次保存时改写时间，详见 `F3-002`。 |
| RW-006 | PASS | `ProviderFailure.usage` 累计请求、Token、退避耗时；网络/429/5xx 耗尽测试及 PostgreSQL 失败 Job 持久化测试通过，断言 `provider_requests=3`、`retry_ms=250`、Token 和费用非零/可用。 |
| RW-007 | PASS | Workflow 最多证据修复 2 次；具体定位反馈只进入 Provider payload；修复成功、3 次耗尽、请求预算为 2 时不超限均由本轮全量测试独立执行并通过。 |

## FR 与 NFR 映射

| ID | 结论 | 独立证据 |
| --- | --- | --- |
| FR-001 | PASS | Profile Schema/API 保留结构化字段、来源与空值；Web 岗位偏好保存/回显 2 条组件测试通过；PostgreSQL 集成测试确认画像更新不覆盖历史结果。 |
| FR-002 | PASS | 全量后端测试覆盖空、过短、非 JD、过长输入，均 422 且不创建 Job。 |
| FR-003 | PASS | `ParsedJob` 包含 10 类字段；Fake 全栈结果保存可见引用或 `unknown`。 |
| FR-004 | PASS | scoring/Fake 测试和 E2E 覆盖四态、未知中性分、低覆盖率、硬性地点冲突与非颜色文字标识。 |
| FR-005 | PASS | E2E 显示建议、分数/版本/覆盖率/置信度、差距、冲突与补充信息；硬冲突不输出无条件推荐。 |
| FR-006 | PASS | JD、结果、时间、任务历史与 `match-v0.1` 持久化；新任务和画像更新不改写旧结果。 |
| FR-007 | **FAIL** | 字段与 API 均存在，但最近联系时间在 Asia/Shanghai Web 保存/回显发生时区偏移，并可在保存其他跟踪字段时被静默改写。 |
| FR-008 | PASS | E2E 与 Fake Provider 代码显示问题关联岗位要求，无用户证据时提示补充真实经历/准备方向。 |
| FR-009 | **FAIL（输入完整性边界）** | 有效标题和匹配状态修正、新尝试与历史保留均通过；但不存在的 `evidence_items.99.status` 被持久化为合法修正，不能视为只允许修正真实的“单项匹配状态”。 |
| FR-010 | PASS | 202、持久化状态、成功读取、脱敏失败、新关联任务重试、启动恢复与独立 Worker 编排均通过。 |
| FR-011 | PASS | 二次确认 E2E、产品删除 API和删除代码审阅覆盖业务级联与 Checkpointer 线程删除，保留画像且岗位 API 不再返回。 |
| NFR-001 | PASS | 测试均为合成数据；配置接口不返回密钥；生产日志无 JD、Profile、Prompt、原始响应或密钥。 |
| NFR-002 | PASS | Pydantic Schema 与证据定位共用有限修复/总预算；最终失败持久化 failed，不生成结果。 |
| NFR-003 | PASS | Job 保存 Prompt/评分版本、Provider/模型、Token、请求、时间与费用；日志未输出敏感原文。 |
| NFR-004 | PASS（真实模型 SHOULD 未测） | 失败任务请求/Token/重试耗时持久化测试通过；首轮未失效的 API P95 两项 MUST 继续有效；真实 Provider 60 秒 SHOULD 未执行并明确披露。 |
| NFR-005 | PASS | Workflow 只依赖项目 `LLMProvider` Protocol；Fake/OpenAI-compatible Adapter 可替换。 |

## AC-001 至 AC-014 映射

| ID | 结论 | 独立证据 |
| --- | --- | --- |
| AC-001 | PASS | 真实 PostgreSQL集成测试与 Playwright 成功闭环包含结构化岗位、证据、分项/总分、置信度和建议。 |
| AC-002 | PASS | 未填写 Docker 为 `unknown`，覆盖率/置信度下降并显示补充提示。 |
| AC-003 | PASS | 上海硬偏好与北京线下 JD 产生 `conflict` 和 `skip`。 |
| AC-004 | PASS | 非 unknown 证据定位、有限修复成功/耗尽与详情展示均通过。 |
| AC-005 | PASS | 四类无效输入返回可理解 422，不创建成功分析或调用后续流程。 |
| AC-006 | PASS | 旧结果保持 `match-v0.1`，画像更新和重新评估不覆盖历史。 |
| AC-007 | PASS | 无画像证据时面试准备要求补充或学习，不虚构项目经历。 |
| AC-008 | PASS | 建议生成后岗位仍为 `saved`。 |
| AC-009 | PASS | 画像创建、空字段、来源、岗位偏好和历史不重算均通过。 |
| AC-010 | **FAIL** | API `exclude_unset` 本身可局部更新；但 Web 详情把已有 UTC 最近联系时间错误转成本地表单值，并在用户保存下一步行动等其他字段时把全部跟踪字段再次提交，导致最近联系时间静默变化。 |
| AC-011 | PASS（但 RW-001 非法路径失败） | 有效标题和匹配状态修正均进入新任务，旧结果/规则版本保留且新任务关联正确；非法索引输入另列阻塞不符合项。 |
| AC-012 | PASS | 202、queued/running/succeeded、终态停止轮询及成功后结果读取由 PostgreSQL测试和 E2E 覆盖。 |
| AC-013 | PASS | Fake 失败保持无结果；重试创建关联新 Job并成功；Provider 耗尽元数据、Schema/证据修复耗尽和启动中断恢复均通过。 |
| AC-014 | PASS | E2E 与针对性探针删除合成岗位，删除代码先按所有 workflow thread ID 清 Checkpointer，再级联业务记录；画像保留。 |

## 不符合项与复现

### F3-001（中）：不存在的单项匹配修正路径被 API 接受

- 对应：`RW-001`，关联 `FR-009`；
- 位置：`backend/app/position/router.py` 的 `create_correction` 只检查索引 `< 100`，没有根据 `source_job_id` 的成功结果确认该索引真实存在；
- 复现：创建合成岗位并等待成功，来源结果 `evidence_items` 数量为 2；向 `/api/positions/{id}/corrections` 提交 `target_path=evidence_items.99.status`、`corrected_value=matched`；
- 期望：返回 `422 correction_path_invalid`，不保存不可应用的修正；
- 实际：返回 `201` 并保存修正 ID；只有以后重新评估时才可能以 `correction_application_failed` 失败。本轮随后通过删除 API 清理该合成岗位。

### F3-002（高）：最近联系时间在非 UTC 浏览器中错误回显并可被静默改写

- 对应：`RW-005`、`FR-007`、`AC-010`；
- 位置：`frontend/src/views/PositionView.vue` 读取时使用 `value.last_contact_at?.slice(0, 16)`，提交时使用 `new Date(tracking.last_contact_at).toISOString()`；同样模式也用于 `follow_up_at`；
- 复现：在 `Asia/Shanghai` 浏览器中，后端保存 `2026-08-21T02:30:00Z`（本地应为 10:30）。前端读取后得到表单值 `2026-08-21T02:30`；再次保存时 JavaScript 转为 `2026-08-20T18:30:00.000Z`；
- 独立确定性探针输出：`{"stored":"2026-08-21T02:30:00Z","formValue":"2026-08-21T02:30","resubmitted":"2026-08-20T18:30:00.000Z","browserTimezone":"Asia/Shanghai"}`；
- 期望：页面显示本地 10:30；只更新下一步行动等字段时不改变已有最近联系时间；
- 实际：页面显示 02:30，并且点击“保存进度”会把已有时间再向前移动 8 小时。现有 Vitest 在 UTC 环境只断言请求 payload，未覆盖保存后的非 UTC 回显。

## 风险、未执行项与清理

- 未执行真实 `deepseek-v4-flash` 30 样本付费 Smoke/P95：无用户 API Key；该项是 Plan 明确的 SHOULD 外部风险，不作为本轮 `FAIL` 的唯一原因；
- 未在 GitHub 托管 Runner 实际触发 Actions；本地已执行更新后的同款容器命令；
- 按失效边界未重跑首轮 100 次 API 性能基准；创建/查询路径未被返工改变，首轮独立证据继续有效；
- 前端 production 主 chunk `533.11 kB` 警告仍为非阻塞风险；
- 验收结束后已执行 `jobpilot-spec001-a3` 的 `down -v --remove-orphans`，并显式删除该 project 的 `backend_venv`、`frontend_node_modules` 两个 dev Volume；复查无该 project 容器、网络或 Volume；
- `littlebluebook-dev-postgres-1` 与 `littlebluebook-dev-redis-1` 清理后仍为 `Paused`，未被启动、停止、删除或改写。

## 最终签发

**FAIL**

下一轮返工至少应：在保存修正时依据来源成功结果验证 `evidence_items.<index>.status` 的真实索引；用明确的本地/UTC 转换处理跟踪时间，并新增 Asia/Shanghai 保存后回显及“只更新其他字段不改时间”的前端回归。返工后由新的独立验收 Agent复测这两项及受影响回归。

# Spec 001 第 5 轮独立验收报告

## 结论

- 角色：第 5 轮、全新的独立验收 Agent；
- 日期：2026-08-21；
- 最终结论：**PASS**；
- 一句话结果：`INV-CORRECTION` 与 `INV-TRACKING-TIME` 的独立对抗性 G1 全部通过；随后受影响 G2、未失效 G3 审阅及唯一一次 G4 均通过。第 3 轮验收的两个阻塞缺陷已闭环，未发现新的阻塞性不符合项。

本轮没有修改业务代码、配置、Spec、Plan、Decision、宪章、Project Memory 或既有报告，没有 commit、push、PR 或远程修改。唯一保留的仓库写入是把本报告追加到本文件。

## 检查范围与需求映射

| ID | 结论 | 独立证据 |
| --- | --- | --- |
| `INV-CORRECTION` / `RW2-001` / FR-009 / AC-011 | PASS | 外部只读挂载的真实 PostgreSQL 探针使用同岗位非最新成功来源：人为建立“历史来源 1 项、最新来源 4 项”的可区分边界；历史来源的 `98` 和 `1` 均返回 `422 correction_path_invalid` 且修正计数/详情保持 0；历史来源首项有效修正返回 `201`，进入第三个新任务，`previous_job_id` 指向第二个最新成功任务，两个旧任务结果不变。 |
| `INV-TRACKING-TIME` / `RW2-002` / FR-007 / AC-010 | PASS | `TZ=Asia/Shanghai` 独立组件探针以 `2026-12-31T16:05:00Z`、`20:40:00Z` 验证跨年回显为 `2027-01-01T00:05`、`04:40`；仅编辑最近联系时间保存为准确的 `2026-12-31T17:25:00.000Z`，未提交跟进时间；完全无变化为 0 次 PATCH，只改 `interview_stage` 不带两个时间，独立清空 `follow_up_at` 不带 `last_contact_at`。独立 Backend 探针进一步确认真实数据库中非时间 PATCH 保留两个 UTC 瞬间，单独清空跟进时间保留最近联系时间。 |
| FR-006 / AC-006（历史保持） | PASS | 有效修正只进入新任务；作为来源的历史成功任务及修正前最新成功任务均保持探针快照不变，规则版本和关联链由相关集成回归继续覆盖。 |
| FR-010 / AC-012（新任务） | PASS | 独立探针看到重新评估 `202` 并进入 `succeeded`；新任务正确关联修正前最新成功任务，常驻应用 Worker 未与测试 lifespan Worker 竞争。 |
| FR-001–FR-005、FR-008、FR-011；NFR-001–NFR-005；AC-001–AC-005、AC-007–AC-009、AC-013–AC-014 | PASS（保留未失效证据） | 本轮相关 Router、Position View 和测试变化不使第 3 轮已通过的画像、分析、证据、建议、失败重试、删除、隐私、结构化可靠性、追溯性和模型适配证据失效；本轮又运行一次关键全栈 2/2 作为代表性回归。真实 Provider 的 60 秒目标仍是明确披露、无密钥未执行的 SHOULD 风险，不伪装为 Fake 证据。 |

检查的直接实现范围包括 `backend/app/position/router.py`、`backend/app/evaluation/workflow.py`、`backend/app/models.py`、`backend/app/schemas.py`、`backend/tests/test_api_integration.py`、`frontend/src/views/PositionView.vue`、`frontend/src/api/client.ts`、`frontend/tests/position-polling.spec.ts`、`tests/e2e/job-evaluation.spec.ts`、Compose/Dockerfile/锁文件和 CI 编排。明确未触及其他业务实现和事实来源文件。

## 不变量与独立对抗性矩阵

### 核心不变量

- `INV-CORRECTION`：修正只能引用当前岗位被引用成功来源中真实存在的证据项；拒绝必须发生在写入前，拒绝后修正计数和重新评估不受影响；有效修正只进入新任务并保留旧结果。
- `INV-TRACKING-TIME`：API UTC 瞬间与浏览器本地时间往返不偏移；两个时间字段使用一致规则、可独立清除，未变化或仅修改其他字段时不得提交或改写时间。

| 类别 | `INV-CORRECTION` 独立探针与结果 | `INV-TRACKING-TIME` 独立探针与结果 |
| --- | --- | --- |
| 原始复现 | 第 3 轮的 `evidence_items.99.status` 被接受是既有确定性失败证据；当前对真实成功来源提交仍语法合法的 `evidence_items.98.status`，返回 `422 correction_path_invalid` | 第 3 轮上海回显和重存偏移是既有确定性失败证据；当前上海跨年 UTC 瞬间均按本地日期/时间准确回显和回存 |
| 正常路径 | 对历史来源首项选择不同于原值的状态，返回 `201`，新任务成功应用，修正计数为 1 | 两个字段以不同 UTC 值加载；仅编辑一个本地时间后保存为精确 UTC，另一个字段完全不进入 PATCH |
| 语义边界 | 将历史来源持久化结果限定为 1 项、最新来源保持 4 项；引用历史来源索引 `1` 仍为 422，证明没有借用最新结果边界；远索引 `98` 同样拒绝 | `2026-12-31 UTC → 2027-01-01 Asia/Shanghai` 跨日期和年份正确；完全无变化时按钮禁用且网络 PATCH 为 0；独立清空 `follow_up_at` 只提交该字段的 `null` |
| 同类模式 | 审阅 Router 与 Workflow 的 `evidence_items.<index>.status`、`source_job_id`、允许状态和岗位字段路径；持久化前按来源结果校验，应用时仍有新结果边界保护 | 搜索并审阅全部 `datetime-local`/`toISOString`/`last_contact_at`/`follow_up_at`/Tracking PATCH；两个时间字段共享转换与差异组装，没有遗留字符串截断 |
| 持久化与副作用 | 两次拒绝后数据库计数和产品详情修正列表均保持 0；之后只有首项有效修正，第三任务成功；两个旧任务相对探针基线不变 | 真实 PostgreSQL 中只更新 `interview_stage` 后两个瞬间不变；清空 `follow_up_at` 后 `last_contact_at` 不变；组件探针只改非时间字段时请求体不含时间 |
| 运行环境 | `jobpilot-spec001-a5` 独立 PostgreSQL Volume，G1 只常驻 DB、只由测试 lifespan Worker 领取任务；时区/语言为 N/A，因为索引语义只依赖 UUID、任务状态及 JSONB 列表边界 | Node/JSDOM 使用 `TZ=Asia/Shanghai`；真实 PostgreSQL 用 UTC aware datetime 复核持久化；上海无 DST，模糊 DST 本地时间为本 Spec 外 N/A |
| 回归保持 | 历史来源非最新、有效首项状态、新任务关联和旧结果保持全部通过；相关实施集成测试 3/3 也通过 | 无变化、非时间局部更新、单字段清空、两个字段不同值及 production Chromium 路径通过；其他跟踪字段保持正常 |

### 独立性差异

- 实施矩阵使用最新来源的 `N-1/N/N+1` 和有效末项；本轮使用远索引 `98`，并在同岗位建立“历史来源 1 项、最新来源 4 项”的相反边界，额外证明校验依据 `source_job_id` 自身结果，而不是岗位最新结果。有效路径改用历史来源首项和不同状态值。
- 实施前端用例主要使用 2026-08-21/22、`next_action` 和两种清空参数化；本轮改用 2026-12-31/2027-01-01 跨年瞬间、只编辑最近联系时间、仅更新 `interview_stage`、单独清空跟进时间，并同时用外部组件网络探针与真实 PostgreSQL 副作用探针取证。
- 临时探针位于工作区外，分别以只读挂载执行；最终 SHA-256 为 Backend `8F90CC338712CDB206F7B87DC1A2C154BB77897904971D17474788A890192832`、Frontend `4263382835C5CDA6192014385F459A9AA42E53325E87115E2FF9310A2CEE251C`，验收结束已删除。

### 短路执行

- 阻塞性语义探针最终结果：Backend 外部探针 1/1、Frontend 外部探针 3/3，全部在任何实施测试、G2、G3 或 G4 前通过；因此允许继续升级门禁。
- 第一次 Backend 探针未进入收集阶段，根因为外部只读目录成为 pytest 根目录后 `/app` 不在模块路径；增加 `PYTHONPATH=/app` 并关闭只读目录 cache 后重新运行。第二次在画像写入处返回 422，根因为独立合成 Fixture 的 `work_mode`/`role_preferences` 未使用 `PreferenceValue` Schema；只修改工作区外探针数据后再次运行并通过。两次均未触达被验收不变量，不是产品阻塞失败，也没有在无变化时盲目重跑相同命令。
- 没有阻塞性 G1 失败，故无需触发“禁止 G2/G3/G4”的失败短路；层级顺序实际保持为独立 G1 → 受影响 G2 → G3 失效审阅 → 唯一一次 G4。

## G0 与环境所有权

- Docker Desktop Server `29.6.1`、Docker Compose `v5.3.0`，20 CPU，`8,192,692,224` bytes 内存；
- Compose project 固定为 `jobpilot-spec001-a5`；预检端口 PostgreSQL `55438`、Backend `58006`、Frontend dev `55179`、production Nginx `58085` 均无监听冲突；
- 基础 Compose 与 dev 叠加 Compose 的 `config --quiet` 均通过；工作区没有 `.env`，全程使用 `.env.example` 和 Fake Provider，没有真实密钥；
- G1/G2 仅常驻该 project 的 PostgreSQL；Backend 探针/测试由一次性容器的 lifespan Worker 执行，没有常驻 Backend Worker 竞争队列；
- BuildKit 复用缓存，未使用 `--no-cache`；外部探针以只读 Volume 挂载，G4 报告与 test-results 写到工作区外的本 Agent 专属目录。

## G0–G4 验证账本

| Gate | 规范命令或步骤 | 输入范围 | 结果与证据 | 后续失效条件 |
| --- | --- | --- | --- | --- |
| G0 | `docker info`、`docker compose version`、基础/dev `config --quiet`、端口、`.env`、project 资源、挂载和哈希预检 | Docker、Compose、端口、构建上下文、环境所有权 | PASS；四端口空闲；初始本 project 容器/网络/Volume 均为 0；无真实 `.env` | Docker/Compose、端口、挂载、锁文件、Dockerfile 或环境所有权变化 |
| G1 Backend 独立 | 外部只读挂载 `correction_and_persistence_probe.py`，一次性 dev Backend 运行 pytest | 历史来源边界、远索引、零写入、有效首项、新旧任务、Tracking 数据库副作用 | PASS，1/1，2.01s；输出历史来源 1 项、最新来源 4 项，两个非法请求均 422，新任务 succeeded、旧任务不变 | Router/Workflow/Schema/模型、数据库、Worker 或修正/Tracking 语义变化 |
| G1 Frontend 独立 | 外部只读挂载 `tracking_timezone_probe.spec.ts`，`TZ=Asia/Shanghai` 运行 Vitest | 跨年显示/回存、无请求、非时间 PATCH、独立清空 | PASS，1 file、3/3，5.09s | PositionView、API client、Element Plus 值格式、运行时或时区变化 |
| G2 Backend 相关测试 | 一次性 dev Backend 运行 `test_full_evaluation_tracking_correction_retry_and_delete`、修正来源索引矩阵、Tracking 持久化三条真实 PostgreSQL测试 | 受影响 API/Workflow/数据库路径 | PASS，3/3；仅 DB 常驻 | 相关 Backend、Fixture、数据库或 Worker 生命周期变化 |
| G2 Backend 质量 | Ruff format check、Ruff check、Pyright | `backend/` | PASS；33 files already formatted；Ruff all checks passed；Pyright 0 errors/0 warnings/0 informations | Backend 代码、依赖、Dockerfile 或类型配置变化 |
| G2 Frontend 相关测试 | `TZ=Asia/Shanghai` 的 `vitest run tests/position-polling.spec.ts` | PositionView 轮询、时间与差异 PATCH | PASS，1 file、6/6 | PositionView、API client、Fixture、运行时或时区变化 |
| G2 Frontend 质量/构建 | Prettier、ESLint、`vue-tsc --noEmit`、Vite production build（输出到容器 `/tmp/jobpilot-a5-dist`） | `frontend/` | PASS；格式/Lint/类型无错误；1723 modules，build 成功；主 chunk `533.81 kB` 为非阻塞警告 | Frontend 代码、依赖、生成类型、Dockerfile 或构建配置变化 |
| G3 失效审阅 | 审阅 Schema、生成输入、Dockerfile、锁文件及前后 SHA-256 | OpenAPI、生成类型、Backend/Frontend Dockerfile 与锁文件、Compose | 未运行生成双轮：这些输入未变化；OpenAPI `2E0270...B32E` 与类型 `49DE7A...CB9` 和第 3 轮稳定证据一致；本轮所有八项 G0/G3 输入前后哈希完全一致 | 任一 API Schema、导出/生成输入、Dockerfile、锁文件或 Compose 变化 |
| G4（唯一一次） | 缓存构建并启动 production stack、health/readiness；随后一次 `--profile test run --rm --build e2e`，输出重定向到外部专属目录 | 稳定候选、迁移、Nginx/API、Chromium 关键闭环 | PASS；db/backend/frontend 全部 healthy；readiness `{"status":"ok"}`；Playwright Chromium 2/2，14.7s。未因报告或重试再次运行 G4 | Backend/Frontend/E2E、镜像输入、迁移、运行配置或关键路径变化 |
| Hygiene | `git diff --check`、敏感模式扫描、production 日志计数、合成 Fixture 标记、输入哈希与探针残留检查 | 工作区、任务文件、日志、外部目录 | PASS；空白错误 0；业务/测试敏感模式 0；日志中的合成 JD/Profile、数据库密码、私钥、API Key、手机号均 0；相关测试目录有 9 个文件带合成/Fake 标记；仓库探针残留 0 | 报告外的任务文件、Fixture、日志或配置变化 |

## 保留证据、未运行项与风险

- 按交接和证据失效边界，没有重跑 Backend 全量 23/23、无关 Frontend 测试、OpenAPI 双轮生成、CI Worker 专项、Provider 失败元数据、证据有限修复、首轮 100 次 API 性能基准或真实 Provider Smoke；对应业务输入没有变化，第 3 轮已通过证据继续有效。
- 没有在 GitHub 托管 Runner 实际触发 Actions；本轮在隔离 Compose project 使用相同容器工具链入口验证受影响范围。
- 真实 `deepseek-v4-flash` 的付费 Smoke/P95 因无用户密钥仍未执行；其 60 秒执行目标是 SHOULD，不影响全部 MUST 已满足的本轮 PASS，也没有用 Fake 结果冒充。
- Frontend production 主 chunk `533.81 kB` 警告仍是非阻塞性能风险。
- 未完成项：无阻塞性未完成项；无需协调 Agent 或用户作新决定。

## 环境清理

- 已对精确 project `jobpilot-spec001-a5` 执行 `down -v --remove-orphans`；复查该 project 容器、网络和 Volume 均为 0；
- 工作区外专属目录 `E:\gitTools\JobPilot-Spec001-A5-Probes-7f4c2a` 在删除前完成绝对路径与所有权校验；其中两个只读探针和 G4 报告/结果共 4 个文件已删除，复查目录不存在；
- 仓库内没有探针文件、A5 test-results、生成漂移或临时残留；
- 无关 `littlebluebook-dev-postgres-1`（ID `1fcdc2155781`）和 `littlebluebook-dev-redis-1`（ID `90534b2001e4`）在预检、运行后及最终清理后均保持 `Paused`，未被启动、停止、删除或改写。

## 最终签发

**PASS**
