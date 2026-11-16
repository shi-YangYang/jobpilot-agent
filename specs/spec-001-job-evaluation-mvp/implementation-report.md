# Spec 001 最终实施报告

> 状态：已完成。第 5 轮独立验收 `PASS`，后续 Provider 兼容修复由用户检查真实结果后确认；两类证据边界见 [验收记录](acceptance.md)。
>
> 本文汇总初始实施和四轮返工，取代已完成的实施/验收交接与独立返工文件。历史命令和数据仅描述当时候选，不是本次整理的运行结果。

## 实现范围

完成本地单用户岗位评估 MVP：结构化画像、JD 校验与解析、证据化评分、建议、历史结果、跟踪状态、人工修正、面试准备、异步任务、失败恢复和删除。前后端、PostgreSQL/Alembic、LangGraph Checkpointer、Provider、Docker、OpenAPI、CI 与测试共同组成闭环。

## 需求与验收映射

| ID | 处理结果 | 证据 |
| --- | --- | --- |
| FR-001 / AC-009 | 完成 | `frontend/src/views/ProfileView.vue` 提供结构化画像表单；`backend/app/profile/router.py` 与 `user_profiles` 保存来源、空字段和版本；PostgreSQL 集成测试验证画像更新不覆盖历史结果。 |
| FR-002 / AC-005 | 完成 | `backend/app/evaluation/service.py::validate_jd` 校验空白、过短、过长和非 JD 文本；参数化 API 测试验证均返回中文 `422` 且不创建任务。 |
| FR-003 / AC-001 | 完成 | `JobAnalysisOutput`/`ParsedJob` Schema、Fake/真实适配器和岗位详情页覆盖全部指定字段，并为提取项保存 JD 引用或 `unknown`。 |
| FR-004 / AC-002、AC-003、AC-004 | 完成 | `match-v0.1` 确定性评分严格区分四类证据；未知项使用中性维度分并降低覆盖率/置信度；不可妥协冲突最终覆盖低覆盖率保护为 `skip`；引用定位校验、单测、集成测试与 E2E 均覆盖。 |
| FR-005 / AC-003 | 完成 | 后端规则生成 `recommend/caution/skip`、理由、硬冲突、差距与待补信息；前端同时显示文字状态、分数、规则版本、覆盖率和置信度，并声明分数不是录用概率。 |
| FR-006 / AC-006 | 完成 | `positions`、`evaluation_jobs`、`evaluation_results` 保存 JD、历史尝试、结果、生成时间、Prompt/模型/评分版本；集成测试验证画像更新后旧结果仍为 `match-v0.1`。 |
| FR-007 / AC-008、AC-010 | 完成 | 独立 Tracking PATCH 和页面表单覆盖顶层状态、面试阶段、联系/跟进时间与下一步；分析成功不改变默认 `saved`；集成测试验证只更新显式字段。 |
| FR-008 / AC-007 | 完成 | `InterviewPreparationOutput` 和详情页按岗位要求展示分组题目；Fake/真实 Prompt 要求无画像证据时提示补充或准备，Fake Provider 测试与 E2E 验证无虚构经历。 |
| FR-009 / AC-011 | 完成 | `position_corrections` 与模型结果分表保存；修正索引按来源成功结果真实长度校验；只有明确重新评估才创建带 `previous_job_id` 的新任务；集成测试和 E2E 验证原尝试保留。 |
| FR-010 / AC-012、AC-013 | 完成 | API 返回 `202` 和任务 ID；数据库单 Worker 使用 `FOR UPDATE SKIP LOCKED` 领取持久化任务；前端轮询在终态停止；失败摘要、独立重试、启动恢复、Provider 超时/429/5xx/Schema 有界失败均有自动化覆盖。 |
| FR-011 / AC-014 | 完成 | 前端二次确认；后端拒绝删除活跃任务，先清理 LangGraph 线程再级联删除业务数据；真实 PostgreSQL 集成测试与 E2E 验证岗位不可查询而画像保留。 |
| NFR-001 | 完成 | `.env`、备份、日志和浏览器产物已忽略；日志不写 JD/Profile/Prompt/API Key；代码、测试和文档仅使用合成数据；敏感模式扫描未发现密钥或真实个人资料。 |
| NFR-002 | 完成 | 两个 LLM Pydantic Schema、证据引用校验、最多三次网络尝试和三次 Schema 尝试；最终失败只保存脱敏失败元数据，不保存结果。 |
| NFR-003 | 完成 | 每次任务保存 Prompt/评分版本、Provider、模型、Token、请求次数、排队/执行/重试耗时和可配置价格快照估算；前端历史时间线展示关键元数据。 |
| NFR-004 | 完成（真实模型 SHOULD 未测） | 已就绪 Docker 栈中 100 次创建 P95 `14.73 ms`（目标 1 s）、100 次查询 P95 `9.46 ms`（目标 500 ms）；真实模型 30 样本 P95 因无 API Key 未执行，未用 Fake 延迟冒充。 |
| NFR-005 | 完成 | 领域工作流仅依赖项目自有 `LLMProvider` Protocol；提供确定性 Fake 和 OpenAI-compatible 两个适配器，业务层不依赖厂商 SDK 类型。 |

## 返工闭环

| 问题 | 最终修复 |
| --- | --- |
| 人工修正没有进入新结果（F-001 / RW-001） | Workflow 在校验与评分前按 allowlist 应用修正；非法路径拒绝，旧结果保持 |
| 契约导出、格式与类型工具链失败（F-002、F-003） | Dev 容器挂载前端契约目录，生成后统一格式；Backend dev 镜像补齐 libatomic1 |
| CI 双 Worker 竞争（F-004） | 测试只常驻 PostgreSQL，Backend 使用一次性容器，避免常驻服务与测试 Worker 领取同一队列 |
| 表单缺项（F-005） | 补齐岗位偏好和最近联系时间的录入、保存与回显 |
| 失败元数据与证据修复缺失（F-006、F-007） | ProviderFailure 携带累计 Usage；失败 Job 保存请求、Token、重试耗时；证据修复最多两次且共享总预算 |
| 不存在的来源索引仍可写入（F3-001 / RW2-001） | 按 source_job_id 对应结果校验真实索引，拒绝时零写入，有效修正只进入新任务 |
| 时间偏移与无差别 PATCH（F3-002 / RW2-002） | 显式 UTC/本地时间转换，只提交变化字段；无变化不请求，单字段清空和跨年往返保持其他值 |

第 1 轮返工工程证据为 Backend 两轮 23/23、Frontend 6/6、OpenAPI 双轮哈希一致、E2E 2/2。第 2 轮定向 Backend 1/1、Frontend 4/4；第 3 轮扩充为 Backend 3/3、Frontend 6/6，并完成关键 E2E 2/2。最终独立判断以验收记录为准，不把实施自测改写为独立 PASS。

## 后续通用 Provider 修复

用户真实调用连续三次 HTTP 200 后仍以 `schema_validation_failed` 结束，明确授权协调 Agent 直接修改业务代码、无需子 Agent。修复覆盖通用 OpenAI-compatible 能力，不增加平台专用分支；用户检查真实结果后确认。

### 不变量与根因

- 每个结构化请求必须把实际 Pydantic JSON Schema 交给模型，不能只要求“符合 Schema”；
- HTTP 200 只代表请求被接受，只有输出通过 Pydantic 校验后才能缓存能力；
- 原生 `json_schema`、`json_object` 或 `response_format` 缺失时必须安全降级；
- 思考模型必须尽量把预算留给最终 `content`，不读取、记录或暴露 `reasoning_content`；
- Schema 修复最多两次，必须在内存中携带上一轮无效输出和脱敏错误路径；
- 未通过 Schema 和证据校验的结果不得写入业务结果表。

真实调用依次证实了五个相邻根因：

1. 旧适配器从未把约 3 KB 的真实 Schema 放入请求；
2. `response_format=json_object` 只保证 JSON 形态，不保证领域 Schema；
3. DeepSeek 双模式默认思考会占用输出，可能让最终 `content` 为空；
4. 自定义 Pydantic validator 的证据语义不会自动出现在 JSON Schema 中；
5. 旧修复请求没有携带上一轮无效输出，实际上是重新生成，不是真正修复。

### 实现范围

- `backend/app/providers/openai_compatible.py`
  - 完整发送 Pydantic JSON Schema；
  - 自动探测并缓存 `json_schema → json_object → prompt` 能力；
  - 对 `400/422` 兼容性拒绝降级；
  - 结构化结果未通过校验时继续降级，不把 HTTP 200 当作能力成功；
  - 自动尝试关闭思考模式，不支持该扩展时移除参数继续降级；
  - 支持紧凑 JSON、围栏 JSON、常见 Token 用量字段；
  - 修复请求只在内存中回传上一轮无效输出，并附最多 8 条脱敏字段错误；
  - 最终错误只保存字段路径、错误类型、finish reason 和长度，不保存原始响应。
- `backend/app/evaluation/workflow.py`
  - 明确 `extracted/unknown`、`profile_evidence` 和未提及信息的语义约束。
- `backend/app/evaluation/worker.py`
  - 未预期异常记录任务 ID、异常类型和堆栈，不记录 JD、画像、密钥或原始模型输出。
- `backend/tests/test_openai_compatible.py`、`backend/tests/test_workflow.py`
  - 覆盖 Schema 传递、400/422 降级、思考参数降级、能力缓存、围栏 JSON、空正文、
    截断响应、真实修复上下文、有限重试、网络/鉴权边界及领域提示约束。

### 验证账本

| Gate | 结果 |
| --- | --- |
| 原始复现 | 修复前新增的 3 个定向测试均失败，分别证明缺失 Schema、无能力降级和无校验反馈 |
| 定向 G1/G2 | `pytest tests/test_openai_compatible.py tests/test_workflow.py -q`：19/19 |
| Backend 质量 | Ruff format/check PASS；Pyright strict `0 errors, 0 warnings` |
| 隔离 PostgreSQL 全量 | 独立 Compose project、Fake Provider、真实 PostgreSQL：34/34 |
| 容器 | production Backend 镜像构建成功；db/backend/frontend 全部 healthy |
| 真实 Smoke | 基元律动 `deepseek-v4-flash`：`succeeded`，2 次请求，输入 2750、输出 1977 Tokens，执行 15.787s |
| 结果边界 | 10 个解析字段、8 个证据项、8 个面试问题；证据项通过定位校验，结果已持久化 |
| Hygiene | `.env` 为 `!!` ignored；`git diff --check` PASS；未输出或写入 API Key/原始响应 |

没有运行 Frontend/E2E G4，因为本轮未修改 API Schema、Frontend、Compose 或浏览器关键路径；
production Backend 已构建，真实 Provider 闭环比 Fake E2E 更直接覆盖原始失败。

### 成本与执行效率记录

- 从用户首次真实失败到首次成功的数据库墙钟为 2301 秒；
- 数据库可计量的整个岗位链共 24 次 Provider 请求、29901 输入 Tokens、33650 输出 Tokens；
  其中包含用户最初的 3 次请求。另有一个 `workflow_failed` 任务未能保存用量，以及一次极小的
  合成 Schema 探针；费用必须以基元律动后台为准；
- 定向测试运行 8 轮，完整 Backend 测试 1 轮；每轮均对应新的根因证据或代码变化；
- production Backend 重建 8 次，G4 为 0，临时文件型测试框架为 0；
- 重复 production 重建是本轮明确的执行低效。后续真实 Provider 调试应使用 dev Bind Mount 或
  一次性直接 Provider 探针收敛根因，稳定后只构建一次 production 镜像。

## 剩余验证边界

- 真实 Provider 已有单次成功 Smoke；30 份合成 JD 的真实模型 P95 未完成，不以一次 15.787s 或 Fake 结果代替。
- Spec 001 历史验收未在 GitHub 托管 Runner 触发 Actions；本地等价容器检查与后续 CI 状态分别看待。
- 第 5 轮记录的前端主 chunk 为 533.81 kB，属于当时的非阻塞体积警告；未在本次整理中重测。
- 无未完成的实施或待接手交接；新需求和回归按当前 Spec、代码及风险范围重新判断。
