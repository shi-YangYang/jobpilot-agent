# Spec 001 第 3 轮实施复核

## 状态

- 轮次：3
- 状态：`Completed`
- 触发：用户要求固定 `DEC-013` 后重新开始实施；第 4 轮验收已中断且未签发结论
- 事实基础：第 3 轮独立验收 `FAIL`、已完成的 `rework-2.md`、`DEC-013`
- Agent 角色：新的返工实施 Agent，不得复用既有实施或验收 Agent

## 目标

不推倒重做现有实现。按照 `/.ai/rules/defect-closure.md`，重新证明 `RW2-001` 与 `RW2-002` 满足跨示例不变量；若矩阵暴露缺陷，修复并回归；若实现已经满足，只补充缺失的高价值自动化证据和报告。

## 权限与必读

- 必读：根 `AGENTS.md`、宪章、已批准 Spec、Plan、最新第 3 轮 `acceptance.md`、`rework-2.md`、`DEC-012`、`DEC-013`、`/.ai/rules/code-change.md`、`testing.md`、`execution-efficiency.md`、`defect-closure.md`、`/.ai/workflows/rework.md`、实施/结果模板及相关代码/测试；
- 允许编辑：`backend/app/position/router.py`、相关 Backend 测试、`frontend/src/views/PositionView.vue`、相关 Frontend 测试、`tests/e2e/job-evaluation.spec.ts` 和本文件的结果部分；只有对抗性矩阵证明必要时才修改其他直接依赖；
- 禁止编辑：`spec.md`、`plan.md`、`acceptance.md`、`constitution/`、`.ai/decisions/`、`.ai/rules/`、`.ai/PROJECT_MEMORY.md`、既有实施/返工报告；
- 禁止创建子 Agent、commit、push、PR 或修改远程；
- 保留当前全部未提交修改，不做无关重构。

## 核心不变量

### INV-CORRECTION：修正引用必须真实且拒绝时零写入

`evidence_items.<index>.status` 只有在 `source_job_id` 属于当前岗位、已成功且其持久化结果真实包含该索引时才能创建。任何格式合法但语义不存在的索引必须在写入前返回 `422 correction_path_invalid`，不得新增修正，不得影响后续重新评估。有效修正只影响新任务，来源历史结果保持不变。

### INV-TRACKING-TIME：时间表示往返不改变瞬间，局部更新不改未触及字段

API 的 UTC ISO 瞬间必须按浏览器本地时区正确显示；用户编辑本地时间后保存回同一 UTC 瞬间。`last_contact_at` 与 `follow_up_at` 使用同一规则。空值可独立清除；只更新其他字段时，这两个时间字段不得出现在 PATCH 中且数据库值不得变化。日期跨日也必须正确。

## 最小对抗性矩阵

| 类别 | INV-CORRECTION | INV-TRACKING-TIME |
| --- | --- | --- |
| 原始复现 | 来源有 `N` 项时索引 `N` 返回 422，修正数不变 | `02:30Z` 在上海显示 `10:30`，再次保存不偏移 |
| 正常路径 | 有效首项或末项修正创建成功并进入新任务，旧任务不变 | 用户改变本地时间后保存为正确 UTC；两个时间字段均覆盖 |
| 语义边界 | 索引 `N-1` 有效；`N`、`N+1`（仍符合路径语法）无效；不属于当前岗位或非成功来源无效 | `null`、独立清空、UTC→上海跨日期边界；无变化不提交 |
| 同类模式 | 搜索所有修正路径、来源校验和应用路径，确认 parsed field 与 evidence status 的边界一致 | 搜索所有 `datetime-local`、`slice`、`toISOString` 和跟踪 PATCH，至少覆盖 `last_contact_at`、`follow_up_at` |
| 持久化与副作用 | 每个拒绝路径验证修正计数不变；拒绝后重新评估不应用非法值 | 只改 `next_action` 后两个数据库时间完全不变；清空其中一个不改另一个 |
| 运行环境 | 数据库与 Worker 隔离；其余时区/语言项 `N/A`，说明理由 | `TZ=Asia/Shanghai` 必须覆盖；必要时以 UTC 作为对照；DST 若判定非本 Spec 风险需写 `N/A` 理由 |
| 回归保持 | 有效标题修正、有效状态修正、`previous_job_id`、旧结果保留 | 其他跟踪字段更新、空值及加载后基线刷新保持正常 |

## 门禁短路与规范执行

1. G0：使用 Compose project `jobpilot-spec001-r3`；建议端口 PostgreSQL `55437`、Backend `58005`、Frontend dev `55178`、production Nginx `58084`；使用 `.env.example`，不得触碰 `littlebluebook-dev`；
2. D0：审阅当前实现并记录根因、同类模式搜索结果和现有测试与矩阵的缺口；
3. D1/G1：先实现或运行上表全部阻塞性探针。任一失败时继续实现，禁止进入 G2/G3/G4；
4. G2：全部 G1 通过后，Backend 只运行相关真实 PostgreSQL测试、Ruff、Pyright；Frontend 只运行相关 `TZ=Asia/Shanghai` Vitest、Prettier、ESLint、`vue-tsc` 和 build；
5. G3：API Schema、生成输入、Dockerfile 和锁文件未变化时不运行；若实际变化，说明失效原因后运行对应门禁；
6. G4：G1/G2 全部通过后，使用缓存镜像只运行一次 production health/readiness 和受影响 Playwright 闭环；
7. Hygiene：`git diff --check`、合成数据、敏感信息和日志抽查；只清理自己的 Compose project、网络和 Volume。

以下证据继续有效，不得机械重跑：Backend 全量 23/23、OpenAPI 双轮哈希、CI Worker 隔离、Provider 失败元数据、证据有限修复、100 次性能基准、真实 Provider SHOULD 风险披露。

## 完成条件

- 两个不变量的全部阻塞性矩阵行均有自动化或独立可复现证据；`N/A` 有理由；
- G1 通过后才运行受影响 G2/G4，G4 最多一次；
- 本文件状态改为 `Completed` 并追加符合 `/.ai/prompts/result-report.md` 的结果；
- 返回协调 Agent，等待新的独立验收，不得自签 `PASS`。

---

# 第 3 轮实施复核结果

## 结论

- 角色：第 3 轮、全新的返工实施 Agent；
- 状态：完成；
- 一句话结果：现有 `RW2-001` 与 UTC/本地时间主体实现已经满足两个核心不变量；本轮补齐完整对抗性自动化证据，并修复矩阵发现的“跟踪字段完全无变化时仍会发送空 PATCH”缺口。全部阻塞性 G1 先通过，随后受影响 G2 与唯一一次 G4 均通过，等待新的独立验收 Agent 签发结论，本报告不自签 `PASS`。

## 需求与验收映射

| ID | 处理结果 | 证据 |
| --- | --- | --- |
| INV-CORRECTION / RW2-001 / FR-009 / AC-011 | 保留 Router 现有的来源岗位、成功状态和真实 `EvaluationResult.evidence_items` 长度校验；新增真实 PostgreSQL 矩阵，覆盖 `N-1`、`N`、`N+1`、其他岗位来源、失败来源、成功但无持久化结果的来源、每次拒绝零写入、拒绝后重新评估、有效状态修正和历史结果不变 | Backend G1 三条针对性集成测试 3/3；G4 Playwright 覆盖非法 `N`、零修正写入、有效标题修正、新旧结果和关联尝试 |
| INV-TRACKING-TIME / RW2-002 / FR-007 / AC-010 | 保留 UTC→浏览器本地值和本地值→UTC 的现有转换；两个时间字段继续按加载基线独立构造 PATCH；新增完全无变化时禁用保存，避免空 PATCH；补齐双字段编辑、上海跨日、独立清空和真实数据库局部更新证据 | `TZ=Asia/Shanghai` Frontend G1 6/6；Backend PostgreSQL G1 验证未触及时数据库瞬间不变及两个字段可分别清空；G4 Chromium 验证上海回显与仅改行动不改时间 |

## 修改范围

- `backend/tests/test_api_integration.py`：将修正索引回归扩展为完整来源/边界/零写入矩阵；新增跟踪 PATCH 的真实 PostgreSQL 持久化副作用测试；
- `frontend/src/views/PositionView.vue`：集中构造仅含变化字段的 Tracking PATCH，并在完全无变化时禁用“保存进度”，不发空请求；
- `frontend/tests/position-polling.spec.ts`：补齐上海双时间字段编辑、UTC 跨日、无变化不提交、两个时间独立清空的组件回归；
- `specs/spec-001-job-evaluation-mvp/rework-3.md`：状态改为 `Completed` 并追加本报告；
- 现有 `backend/app/position/router.py`、UTC/本地转换主体和 `tests/e2e/job-evaluation.spec.ts` 经 D0 审阅已满足目标，没有为制造 diff 而改写；
- 明确未触及：`spec.md`、`plan.md`、`acceptance.md`、`constitution/`、`.ai/decisions/`、`.ai/rules/`、`.ai/PROJECT_MEMORY.md`、既有实施/返工报告、OpenAPI 快照、生成类型、Compose、Dockerfile、锁文件和远程仓库；保留了全部既有未提交修改。

## D0：原始复现、根因与同类模式搜索

### INV-CORRECTION

- 原始复现依据：第 3 轮独立验收已确定性复现来源有 2 项时 `evidence_items.99.status` 返回 `201`；`rework-2.md` 记录修复前针对性 PostgreSQL 用例也复现首个不存在索引返回 `201`。依据 `DEC-013`，本轮不回退现有修复来重复制造失败；
- 原始根因：旧 Router 只校验路径正则与固定上限，没有读取来源成功任务的持久化结果；
- 当前实现审阅：Router 在创建前读取同岗位成功 `EvaluationJob`，并用其 `EvaluationResult.evidence_items` 的真实长度校验索引，失败在 `session.add/commit` 前返回；Workflow 的 `apply_corrections` 对新结果再次执行允许路径、索引和状态校验；
- 同类搜索范围：搜索 Backend、Frontend、E2E 中全部 `evidence_items.*`、`parsed_job.*`、`source_job_id`、`PositionCorrection`、`corrections_for_position`、`apply_corrections` 和 correction 错误码。只发现 Router 的持久化前边界与 Workflow 的应用时边界；两处对证据状态使用相同正则，对岗位字段使用相同 `ParsedJob.model_fields` 集合。有效岗位标题、非法嵌套岗位路径和有效状态应用均有回归，没有发现需扩大 Spec 的同类路径。

### INV-TRACKING-TIME

- 原始复现依据：第 3 轮独立验收已确定性记录上海浏览器中 `02:30Z` 被旧实现显示为 `02:30`，再次保存变为前一日 `18:30Z`；`rework-2.md` 也记录修复前 Vitest 的同一失败；
- 原始根因：旧 View 读取端直接截取 UTC 字符串，提交端无条件重发所有字段；
- 当前实现审阅：`toLocalDateTime` 使用浏览器本地日期部件构造 `datetime` 值，`toUtcDateTime` 把本地值转换为 ISO UTC；`originalTracking` 保存加载基线，两个时间字段只有变化时进入 PATCH；
- 本轮 D0 发现的矩阵缺口：所有字段完全无变化时，旧的 mutation 仍会调用 `patchTracking({})`，与“无变化不提交”不一致。现已统一通过 `buildTrackingPatch` 计算差异，并在空差异时禁用保存；
- 同类搜索范围：搜索全部 `datetime-local`/Element Plus `datetime`、`slice(0, 16)`、`toISOString`、`last_contact_at`、`follow_up_at`、`TrackingPatch` 和 `patchTracking`。业务 UI 中只有 `PositionView.vue` 的这两个时间字段共享转换，没有遗留 UTC 字符串截断；后端 `TrackingPatch.model_dump(exclude_unset=True)` 保留独立字段语义。

## 不变量与对抗性矩阵

| 类别 | INV-CORRECTION 探针与结果 | INV-TRACKING-TIME 探针与结果 |
| --- | --- | --- |
| 原始复现 | 历史独立证据已复现非法索引被接受；当前 G1 验证来源 `N` 项时 `N` 与 `N+1` 均为 `422 correction_path_invalid`，计数不变 | 历史独立证据已复现上海 8 小时偏移；当前 G1 验证 `02:30Z → 10:30`，只改行动时不重发或改写该瞬间 |
| 正常路径 | 使用真实末项 `N-1` 创建状态修正并进入新任务；有效标题修正仍进入新任务 | 同时编辑 `last_contact_at` 与 `follow_up_at`，分别保存为预期 UTC；两个字段使用同一转换 |
| 语义边界 | `N-1` 有效；语法合法的 `N`、`N+1` 无效；其他岗位来源、失败来源均为 `correction_source_invalid`；成功但无结果的索引为 `correction_path_invalid` | 初始 `null` 保持空；两个字段分别清空时只提交一个 `null`；`18:30Z` 在上海显示为次日 `02:30`，次日 `04:45` 保存为前一日 `20:45Z`；完全无变化时保存按钮禁用且 PATCH 调用数为 0 |
| 同类模式 | Router/Workflow 的证据状态正则和岗位字段集合一致；有效标题与非法 `parsed_job.title.evidence` 回归保持 | 全仓无遗留 `slice(0, 16)` 时间截断；`last_contact_at`、`follow_up_at` 同时覆盖显示、编辑、清空、局部更新 |
| 持久化与副作用 | 每个非法索引/来源后均查询修正计数仍为 1 个既有合法修正；拒绝后重新评估成功且只应用合法末项修正 | 真实 PostgreSQL 中只改 `next_action` 后两个时间完全不变；清空任一字段不改另一个字段 |
| 运行环境 | 独立 PostgreSQL、独立数据库 Volume、仅测试 lifespan Worker 领取队列；时区/语言为 `N/A`，因为该校验只依赖 UUID、状态和 JSONB 列表长度，不解析本地化文本或时间 | `TZ=Asia/Shanghai` 的 JSDOM/Node G1 及 Playwright Chromium G4 均覆盖；单独 UTC 对照为 `N/A`，因为 UTC 正是旧测试的假绿色环境，非零偏移加精确 UTC 瞬间断言是更强对照；DST 为 `N/A`，本 Spec 指定的上海时区在当前日期无 DST，未扩展到模糊 DST 本地时间产品决策 |
| 回归保持 | 有效岗位标题、有效匹配状态、`previous_job_id`、旧任务原始状态和规则结果均保留 | 其他跟踪字段更新、空值、加载基线刷新和只发送变化字段保持；production 闭环通过 |

- 阻塞性 G1：Backend 3/3、Frontend 6/6 均在任何 G2/G3/G4 前通过；
- 本轮未发生 G1 失败后的升级；所有新增矩阵探针首次执行即通过。

## G0 与环境所有权

- Docker Desktop Server `29.6.1`，Docker Compose `v5.3.0`，20 CPU，`8,192,692,224` bytes 内存；
- 唯一 Compose project：`jobpilot-spec001-r3`；隔离端口 PostgreSQL `55437`、Backend `58005`、Frontend dev `55178`、production Nginx `58084`，预检无监听冲突；
- 基础 Compose 与 dev 叠加 Compose 的 `config --quiet` 均通过；Backend/Frontend `.dockerignore`、Bind Mount、版本文件、锁文件、CI 单 Worker 命令和生成目录已审阅；
- Dev 工具链使用 BuildKit 缓存构建；G1/G2 只常驻该 project 的 PostgreSQL，一次性 Backend 测试容器内仅 lifespan Worker 领取本 project 队列；
- G4 前仅清理并重建本 project 的数据库/网络，随后启动 production 单 Worker；
- 完成后已对精确 project 执行 `down -v --remove-orphans`；复查 project 容器、网络、Volume 均为 0；无关 `littlebluebook-dev-postgres-1` 与 `littlebluebook-dev-redis-1` 清理前后均为 `Paused`，未启动、停止、删除或改写。

## 验证账本

| Gate | 规范命令或步骤 | 输入范围 | 结果与证据 | 后续失效条件 |
| --- | --- | --- | --- | --- |
| G0 | `docker info`、`docker compose version`、基础/dev `config --quiet`、端口、project、挂载、`.dockerignore`、版本/锁文件和 CI Worker 所有权审阅 | Docker、Compose、端口、构建上下文、环境所有权 | PASS；见上方 G0 | Docker/Compose、端口、挂载、Dockerfile/锁文件或环境所有权变化 |
| D0 | 代码审阅、历史原始复现证据、全仓 correction/time 模式搜索 | 两个不变量及相邻实现 | PASS；确认主体实现已满足，识别并修复空 PATCH 缺口 | Router/Workflow 修正边界或 Position tracking 组装方式变化 |
| G1 Backend | 一次性 dev Backend 容器运行 `pytest -q` 的完整成功回归、修正矩阵、跟踪持久化三条用例 | Router/Workflow 修正路径、真实 PostgreSQL、Tracking PATCH | PASS，3/3 | 相关 Router、Workflow、Schema、模型、测试 Fixture、数据库或 Worker 生命周期变化 |
| G1 Frontend | `TZ=Asia/Shanghai` 运行 `vitest run tests/position-polling.spec.ts` | PositionView 时间转换、差异 PATCH、空值与轮询回归 | PASS，1 file、6/6 | PositionView、API client、测试 Fixture、运行时或时区变化 |
| G2 Backend | 一次性 dev Backend 容器分别运行 Ruff format check、Ruff check、Pyright | `backend/` | PASS；33 files formatted，Ruff all checks passed，Pyright `0 errors, 0 warnings, 0 informations` | Backend 代码、依赖、Dockerfile 或类型配置变化 |
| G2 Frontend | dev Frontend 容器运行 Prettier、ESLint、`vue-tsc --noEmit`、production build；相关 Vitest 已在 G1 运行 | `frontend/` | PASS；格式/Lint/类型无错误，build 成功；保留 `533.81 kB` 主 chunk 非阻塞警告 | Frontend 代码、依赖、生成类型或 Dockerfile 变化 |
| G3 | 未运行 OpenAPI 导出、类型生成或独立构建门禁 | API Schema、生成输入、Dockerfile、锁文件 | 按交接短路：本轮均未变化，第 3 轮验收的稳定哈希证据继续有效；production 受影响镜像只在 G4 缓存构建 | API Schema、导出/生成输入、Dockerfile、锁文件或构建配置变化 |
| G4 | production `up -d --build --wait`、`GET /api/health/ready`，随后单次 `--profile test run --rm --build e2e` | 稳定候选全栈与关键用户闭环 | PASS；三服务 healthy，readiness `{"status":"ok"}`，Playwright Chromium 2/2（14.9s）；G4 仅运行一次 | Backend/Frontend/E2E、镜像输入、迁移、运行配置或关键路径变化 |
| Hygiene | `git diff --check`；任务文件私钥/长 Token/手机号/邮箱模式扫描；production 日志扫描；合成 Fixture 审阅 | 工作区、本轮任务文件、运行日志 | PASS；无空白错误、无敏感模式命中、日志未出现合成 JD/Profile/数据库密码/密钥；新增数据均标记为“合成”或 synthetic | 任务文件、Fixture、日志或配置变化 |

## 保留证据、未重复运行与重跑说明

- 未重跑 Backend 全量 23/23：本轮业务后端未变化，只扩充目标 PostgreSQL 回归；交接明确要求只运行相关真实 PostgreSQL测试；
- 未重跑 Frontend 其他 Vitest：业务变化只在 PositionView，该文件全部 6 条已运行；
- 未重跑 OpenAPI 双轮哈希：API Schema、导出脚本、生成输入和挂载未变化；
- 未重跑 CI Worker 隔离、Provider 失败元数据、证据有限修复、100 次性能基准和真实 Provider Smoke：对应输入未变化，交接明确保留既有证据；真实 Provider 仍是无用户密钥的 SHOULD 外部风险；
- 原始失败使用独立验收和 `rework-2.md` 的可复现证据，没有回退修复来机械制造失败；本轮 G1、G2 与 G4 命令均首次通过，没有无变化重复失败命令。

## 风险与未完成项

- 未完成项：无本轮实现未完成项；仍需新的独立验收 Agent 为两个不变量设计不同于本轮的语义、持久化或环境探针并签发结论；
- 风险：production 主 chunk `533.81 kB` 的既有非阻塞警告仍存在；真实 `deepseek-v4-flash` 付费 Smoke/P95 仍未执行，且未使用 Fake Provider 冒充；
- 需要协调 Agent/用户决定的问题：无；
- Git：未 commit、push、创建 PR 或修改远程。

## 下一步建议

- 释放本返工 Agent 后创建新的独立验收 Agent；先独立复测语义不存在的修正来源/索引、每次拒绝零写入、上海跨日/局部更新时间，再按短路规则运行受影响组件和一次关键 production 闭环。
