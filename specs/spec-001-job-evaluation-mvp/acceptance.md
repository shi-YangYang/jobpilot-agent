# Spec 001 最终验收记录

> 状态：`Implemented`。2026-08-21 第 5 轮独立验收签发 `PASS`；其后的通用 Provider 修复由用户检查真实结果后确认。
>
> 本文合并早期验收与交接的有效结论。中断轮次、早期 FAIL 和首轮自测不再作为当前状态；原始过程文档可从 Git 历史追溯。本次整理没有重新运行产品验收。

## 第 5 轮独立验收

### 结论

- 角色：第 5 轮、全新的独立验收 Agent；
- 日期：2026-08-21；
- 最终结论：**PASS**；
- 一句话结果：`INV-CORRECTION` 与 `INV-TRACKING-TIME` 的独立对抗性 G1 全部通过；随后受影响 G2、未失效 G3 审阅及唯一一次 G4 均通过。第 3 轮验收的两个阻塞缺陷已闭环，未发现新的阻塞性不符合项。

以下为 2026-08-21 第 5 轮独立验收的历史证据。后续 Provider 修复的用户确认单独记录在下方，不归入本轮独立 PASS。

### 检查范围与需求映射

| ID | 结论 | 独立证据 |
| --- | --- | --- |
| `INV-CORRECTION` / `RW2-001` / FR-009 / AC-011 | PASS | 外部只读挂载的真实 PostgreSQL 探针使用同岗位非最新成功来源：人为建立“历史来源 1 项、最新来源 4 项”的可区分边界；历史来源的 `98` 和 `1` 均返回 `422 correction_path_invalid` 且修正计数/详情保持 0；历史来源首项有效修正返回 `201`，进入第三个新任务，`previous_job_id` 指向第二个最新成功任务，两个旧任务结果不变。 |
| `INV-TRACKING-TIME` / `RW2-002` / FR-007 / AC-010 | PASS | `TZ=Asia/Shanghai` 独立组件探针以 `2026-12-31T16:05:00Z`、`20:40:00Z` 验证跨年回显为 `2027-01-01T00:05`、`04:40`；仅编辑最近联系时间保存为准确的 `2026-12-31T17:25:00.000Z`，未提交跟进时间；完全无变化为 0 次 PATCH，只改 `interview_stage` 不带两个时间，独立清空 `follow_up_at` 不带 `last_contact_at`。独立 Backend 探针进一步确认真实数据库中非时间 PATCH 保留两个 UTC 瞬间，单独清空跟进时间保留最近联系时间。 |
| FR-006 / AC-006（历史保持） | PASS | 有效修正只进入新任务；作为来源的历史成功任务及修正前最新成功任务均保持探针快照不变，规则版本和关联链由相关集成回归继续覆盖。 |
| FR-010 / AC-012（新任务） | PASS | 独立探针看到重新评估 `202` 并进入 `succeeded`；新任务正确关联修正前最新成功任务，常驻应用 Worker 未与测试 lifespan Worker 竞争。 |
| FR-001–FR-005、FR-008、FR-011；NFR-001–NFR-005；AC-001–AC-005、AC-007–AC-009、AC-013–AC-014 | PASS（保留未失效证据） | 本轮相关 Router、Position View 和测试变化不使第 3 轮已通过的画像、分析、证据、建议、失败重试、删除、隐私、结构化可靠性、追溯性和模型适配证据失效；本轮又运行一次关键全栈 2/2 作为代表性回归。真实 Provider 的 60 秒目标仍是明确披露、无密钥未执行的 SHOULD 风险，不伪装为 Fake 证据。 |

检查的直接实现范围包括 `backend/app/position/router.py`、`backend/app/evaluation/workflow.py`、`backend/app/models.py`、`backend/app/schemas.py`、`backend/tests/test_api_integration.py`、`frontend/src/views/PositionView.vue`、`frontend/src/api/client.ts`、`frontend/tests/position-polling.spec.ts`、`tests/e2e/job-evaluation.spec.ts`、Compose/Dockerfile/锁文件和 CI 编排。明确未触及其他业务实现和事实来源文件。

### 不变量与独立对抗性矩阵

#### 核心不变量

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

#### 独立性差异

- 实施矩阵使用最新来源的 `N-1/N/N+1` 和有效末项；本轮使用远索引 `98`，并在同岗位建立“历史来源 1 项、最新来源 4 项”的相反边界，额外证明校验依据 `source_job_id` 自身结果，而不是岗位最新结果。有效路径改用历史来源首项和不同状态值。
- 实施前端用例主要使用 2026-08-21/22、`next_action` 和两种清空参数化；本轮改用 2026-12-31/2027-01-01 跨年瞬间、只编辑最近联系时间、仅更新 `interview_stage`、单独清空跟进时间，并同时用外部组件网络探针与真实 PostgreSQL 副作用探针取证。
- 临时探针位于工作区外，分别以只读挂载执行；最终 SHA-256 为 Backend `8F90CC338712CDB206F7B87DC1A2C154BB77897904971D17474788A890192832`、Frontend `4263382835C5CDA6192014385F459A9AA42E53325E87115E2FF9310A2CEE251C`，验收结束已删除。

#### 短路执行

- 阻塞性语义探针最终结果：Backend 外部探针 1/1、Frontend 外部探针 3/3，全部在任何实施测试、G2、G3 或 G4 前通过；因此允许继续升级门禁。
- 第一次 Backend 探针未进入收集阶段，根因为外部只读目录成为 pytest 根目录后 `/app` 不在模块路径；增加 `PYTHONPATH=/app` 并关闭只读目录 cache 后重新运行。第二次在画像写入处返回 422，根因为独立合成 Fixture 的 `work_mode`/`role_preferences` 未使用 `PreferenceValue` Schema；只修改工作区外探针数据后再次运行并通过。两次均未触达被验收不变量，不是产品阻塞失败，也没有在无变化时盲目重跑相同命令。
- 没有阻塞性 G1 失败，故无需触发“禁止 G2/G3/G4”的失败短路；层级顺序实际保持为独立 G1 → 受影响 G2 → G3 失效审阅 → 唯一一次 G4。

### G0 与环境所有权

- Docker Desktop Server `29.6.1`、Docker Compose `v5.3.0`，20 CPU，`8,192,692,224` bytes 内存；
- Compose project 固定为 `jobpilot-spec001-a5`；预检端口 PostgreSQL `55438`、Backend `58006`、Frontend dev `55179`、production Nginx `58085` 均无监听冲突；
- 基础 Compose 与 dev 叠加 Compose 的 `config --quiet` 均通过；工作区没有 `.env`，全程使用 `.env.example` 和 Fake Provider，没有真实密钥；
- G1/G2 仅常驻该 project 的 PostgreSQL；Backend 探针/测试由一次性容器的 lifespan Worker 执行，没有常驻 Backend Worker 竞争队列；
- BuildKit 复用缓存，未使用 `--no-cache`；外部探针以只读 Volume 挂载，G4 报告与 test-results 写到工作区外的本 Agent 专属目录。

### G0–G4 验证账本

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

### 保留证据、未运行项与风险

- 按交接和证据失效边界，没有重跑 Backend 全量 23/23、无关 Frontend 测试、OpenAPI 双轮生成、CI Worker 专项、Provider 失败元数据、证据有限修复、首轮 100 次 API 性能基准或真实 Provider Smoke；对应业务输入没有变化，第 3 轮已通过证据继续有效。
- 没有在 GitHub 托管 Runner 实际触发 Actions；本轮在隔离 Compose project 使用相同容器工具链入口验证受影响范围。
- 真实 `deepseek-v4-flash` 的付费 Smoke/P95 因无用户密钥仍未执行；其 60 秒执行目标是 SHOULD，不影响全部 MUST 已满足的本轮 PASS，也没有用 Fake 结果冒充。
- Frontend production 主 chunk `533.81 kB` 警告仍是非阻塞性能风险。
- 未完成项：无阻塞性未完成项；无需协调 Agent 或用户作新决定。

### 环境清理

- 已对精确 project `jobpilot-spec001-a5` 执行 `down -v --remove-orphans`；复查该 project 容器、网络和 Volume 均为 0；
- 工作区外专属目录 `E:\gitTools\JobPilot-Spec001-A5-Probes-7f4c2a` 在删除前完成绝对路径与所有权校验；其中两个只读探针和 G4 报告/结果共 4 个文件已删除，复查目录不存在；
- 仓库内没有探针文件、A5 test-results、生成漂移或临时残留；
- 无关 `littlebluebook-dev-postgres-1`（ID `1fcdc2155781`）和 `littlebluebook-dev-redis-1`（ID `90534b2001e4`）在预检、运行后及最终清理后均保持 `Paused`，未被启动、停止、删除或改写。

### 最终签发

**PASS**

## 完成时的需求映射

以下将第 3 轮未失效证据与第 5 轮修复验收合并；不改写已批准需求或扩展历史验证范围。

| ID | 结论 | 独立证据 |
| --- | --- | --- |
| FR-001 | PASS | Profile Schema/API 保留结构化字段、来源与空值；Web 岗位偏好保存/回显 2 条组件测试通过；PostgreSQL 集成测试确认画像更新不覆盖历史结果。 |
| FR-002 | PASS | 全量后端测试覆盖空、过短、非 JD、过长输入，均 422 且不创建 Job。 |
| FR-003 | PASS | `ParsedJob` 包含 10 类字段；Fake 全栈结果保存可见引用或 `unknown`。 |
| FR-004 | PASS | scoring/Fake 测试和 E2E 覆盖四态、未知中性分、低覆盖率、硬性地点冲突与非颜色文字标识。 |
| FR-005 | PASS | E2E 显示建议、分数/版本/覆盖率/置信度、差距、冲突与补充信息；硬冲突不输出无条件推荐。 |
| FR-006 | PASS | JD、结果、时间、任务历史与 `match-v0.1` 持久化；新任务和画像更新不改写旧结果。 |
| FR-007 | PASS | 第 5 轮独立探针确认两个跟踪时间在 Asia/Shanghai 跨年往返准确；未变字段不提交，无变化不请求，独立清空不影响另一个字段。 |
| FR-008 | PASS | E2E 与 Fake Provider 代码显示问题关联岗位要求，无用户证据时提示补充真实经历/准备方向。 |
| FR-009 | PASS | 第 5 轮以同岗位历史成功来源验证真实索引边界；非法修正返回 422 且零写入，有效修正仅影响新任务，旧结果保持。 |
| FR-010 | PASS | 202、持久化状态、成功读取、脱敏失败、新关联任务重试、启动恢复与独立 Worker 编排均通过。 |
| FR-011 | PASS | 二次确认 E2E、产品删除 API和删除代码审阅覆盖业务级联与 Checkpointer 线程删除，保留画像且岗位 API 不再返回。 |
| NFR-001 | PASS | 测试均为合成数据；配置接口不返回密钥；生产日志无 JD、Profile、Prompt、原始响应或密钥。 |
| NFR-002 | PASS | Pydantic Schema 与证据定位共用有限修复/总预算；最终失败持久化 failed，不生成结果。 |
| NFR-003 | PASS | Job 保存 Prompt/评分版本、Provider/模型、Token、请求、时间与费用；日志未输出敏感原文。 |
| NFR-004 | PASS（真实模型 SHOULD 未测） | 失败任务请求/Token/重试耗时持久化测试通过；首轮未失效的 API P95 两项 MUST 继续有效；30 样本真实 Provider P95 未执行；后续单次 Smoke 见下方补充。 |
| NFR-005 | PASS | Workflow 只依赖项目 `LLMProvider` Protocol；Fake/OpenAI-compatible Adapter 可替换。 |

### AC-001 至 AC-014 映射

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
| AC-010 | PASS | 第 5 轮独立组件与 PostgreSQL 探针确认时区回显、局部更新、无变化不请求及单字段清空。 |
| AC-011 | PASS | 第 5 轮确认来源索引校验、有效修正进入新任务及旧结果保留；第 3 轮的非法路径缺陷已闭环。 |
| AC-012 | PASS | 202、queued/running/succeeded、终态停止轮询及成功后结果读取由 PostgreSQL测试和 E2E 覆盖。 |
| AC-013 | PASS | Fake 失败保持无结果；重试创建关联新 Job并成功；Provider 耗尽元数据、Schema/证据修复耗尽和启动中断恢复均通过。 |
| AC-014 | PASS | E2E 与针对性探针删除合成岗位，删除代码先按所有 workflow thread ID 清 Checkpointer，再级联业务记录；画像保留。 |

## 历史问题与收口

| 阶段 | 当时结论 | 处理结果 |
| --- | --- | --- |
| 首轮独立验收 | FAIL，F-001～F-007 | 修正未生效、OpenAPI 挂载/格式、Pyright 运行库、双 Worker 竞态、表单缺项、失败用量丢失、证据未有限修复，均已返工；第 3 轮保留通过项，第 5 轮关闭剩余边界 |
| 第 2 轮验收 | 用户中断，无结论 | 不作为验收证据 |
| 第 3 轮独立验收 | FAIL，F3-001、F3-002 | 来源不存在的证据索引仍被接受；UTC 直接截断导致上海时间偏移与静默改写 |
| 第 2、3 轮返工 | 实施完成 | 按来源成功结果校验索引；显式本地/UTC 往返；只 PATCH 改变字段，无变化不请求；补齐持久化和跨年探针 |
| 第 4 轮验收 | 用户中断，无结论 | 不作为验收证据 |
| 第 5 轮独立验收 | PASS | 两个剩余不变量、相关回归和一次关键 G4 通过，详见上方原始最终账本 |
| 后续 Provider 修复 | 用户检查真实结果后确认 | 属用户明确授权协调 Agent 直接修复、无需子 Agent 的例外，不冒充新一轮独立验收 |

第 3 轮保留的独立证据包括 Backend 23/23、Frontend 6/6、OpenAPI 双轮生成无漂移和关键 E2E 2/2。首轮 API 性能样本各 100 次，创建 P95 15.57 ms、查询 P95 10.38 ms。OpenAPI SHA-256 为 `2E027040DBF6BBC69B08A7DF960FA00CE5ADF4E22FE68F2EA9A29FE9CF0EB32E`，类型为 `49DE7A25792FBF0AF89EA1E1D491BA92704CC9D46BE9EEBBE9BB5482DB4D3CB9`。这些均是当时候选的证据，不是当前提交或环境的实测。

## 后续 Provider 修复确认

- 日期：2026-08-21；用户明确要求协调 Agent 直接修复，不创建子 Agent，并在检查真实结果后确认修改。
- 修复：完整传递 Pydantic JSON Schema；`json_schema → json_object → prompt` 能力降级；有限修复携带内存中的无效输出与脱敏反馈；只有校验成功才缓存能力。
- 工程证据：定向测试 19/19，隔离 PostgreSQL 全量 34/34，Ruff/Pyright 通过，生产 Backend 构建并就绪。
- 真实单次 Smoke：基元律动 `deepseek-v4-flash` 返回 `succeeded`，2 次请求，输入 2750 / 输出 1977 Tokens，执行 15.787s；10 个解析字段、8 个证据项和 8 个面试问题通过校验并持久化。
- 边界：单次成功不代表 30 样本 P95、其他 Provider 或现今平台兼容性通过；30 样本真实模型 P95 仍未执行。未运行 Frontend/E2E G4，本轮没有修改其契约和关键浏览器路径。
- 根因、改动范围及成本记录见 [实施报告](implementation-report.md)。
