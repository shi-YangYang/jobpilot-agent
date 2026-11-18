---
id: spec-007
title: 目标驱动的求职 Agent
status: Implemented
workflow: SDD
created: 2026-11-17
updated: 2026-11-17
related_decisions:
  - DEC-004
  - DEC-014
  - DEC-019
---

# Spec 007：目标驱动的求职 Agent

设置导航与模型选择交互已由 [Spec 008](../spec-008-settings-navigation/spec.md) 更新；本页保留目标 Agent 需求及原交付证据。

目标入口与对话交互已由 [Spec 009](../spec-009-agent-chat/spec.md) 更新为独立“聊天”导航，取代本页原有五入口及岗位页目标面板要求；原执行、安全和授权边界继续有效。

## 问题与目标

当前产品具备岗位分析、规则自动化和求职记录，但用户仍需拆任务、配置搜索、查看结果并决定下一步。现有 LangGraph 是固定的分析流程，尚未围绕一个求职目标持续决策。

用户交代目标后，Agent 应理解条件、提出计划、调用现有工具、观察结果并根据反馈调整。用户主要查看成果、补充信息和处理必要决策。首个完整场景是：找岗位 → 解释推荐与排除原因 → 用户否定一批岗位 → 调整下一轮搜索 → 重启后继续同一目标。

## 已确认的方案与非目标

- 继续使用 LangGraph，增加一个主 Agent 的动态决策循环；已有岗位评估作为领域工具，继续复用 Vue、FastAPI、SQLite、Provider 和 Electron Connector。
- 不引入 Deep Agents、产品内 Multi-Agent、任意脚本执行、通用浏览器代理、其他招聘平台、账号或云服务。
- 保留五项主导航，在“岗位”页提供求职目标主入口和任务进展；消息、日程、资料与设置继续承担现有职责。
- 本轮交付 Mac arm64 源码与独立 App/DMG；Windows、公开发布、签名和公证继续后续处理。不得为验收新增真实 BOSS 发送。

## 功能需求

### FR-001：交代目标与澄清

- 用户用自然语言说明求职目标；Agent 结合已有资料整理目标岗位、地点、明确排除项及其他已知条件，不猜测薪资、经历或硬性限制。
- 缺少执行必需信息时，集中提出简短问题；不要求先填完整资料或手工配置所有搜索任务。
- 展示可理解的目标与计划，包括搜索范围、下一步和外部动作权限。保存目标不等于授权联系招聘者；开始执行前确认计划和授权范围，复用既有必要风险确认。
- 第一版同一时刻只运行一个目标；已暂停或完成目标可查看、继续或删除。删除目标不连带删除原岗位、消息或日程。

### FR-002：模型决定下一步

- 主循环为“读取目标与当前事实 → 模型选择下一步 → 校验权限与参数 → 调用工具 → 保存观察结果 → 再决策或等待”。后续步骤必须能因工具结果及用户反馈而改变，不能用固定列表或关键词分支冒充模型决策。
- 工具复用领域能力：读取资料与历史反馈、检索已有岗位、发起受限 BOSS 搜索、评估岗位、查看关联沟通与日程、提出联系/回复/跟进建议并进入既有执行或审批流程。
- 模型只提交结构化意图和参数，不能任意调用 HTTP、SQL、文件、脚本或操作窗口。工具结果是真实数据及状态，不能把“已请求”显示为“已完成”。
- 搜索与评估可独立于联系权限开展；仅批准找岗时不得因旧自动化轮询而附带发送。目标拥有的任务与旧手工任务明确区分，不能互相重复调度。
- 请求需等待 Connector、模型、评估或用户时保存等待原因；由相应新事件唤醒，不持续空转调用模型。每轮决策次数、工具调用和成本有明确上限，无新信息或重复动作时停止并解释。

### FR-003：反馈改变计划

- 用户可对结果表达喜欢、不合适及原因，或直接修改目标。Agent 记录反馈来源，解释接下来会怎样调整，并在下一次决策中使用。
- 用户明确表达的条件可在当前目标内生效；从行为推测的偏好只能作为待确认建议，不能直接写入个人资料或跨目标长期记忆。
- 授权范围内可调整关键词与排序；放宽已确认硬条件、扩大地区/薪资范围或外部动作权限必须重新确认。事实不明时保持未知，不假定某公司是外包或某岗位满足条件。
- 用户能查看、纠正和删除目标内反馈；后续模型上下文不能继续使用已删除内容，旧计划与待执行步骤按版本失效。

### FR-004：可持续、可停止

- 持久保存目标、计划版本、已确认反馈、工具请求/结果、等待原因及必要的上下文摘要，明确区分用户事实、模型建议和外部观察。
- 暂停、继续、完成、失败、等待用户及结果不确定可区分。暂停立即阻止新的模型/工具动作；已经发出的外部动作按既有收口规则处理。
- 应用重启保留目标与进度，可从最近可靠观察继续；暂停、授权撤销和 unknown 不得因恢复而解除。明确退出后不会在后台继续执行。
- 业务工具具有持久幂等标识；图恢复、重复事件、并发请求或超时不能重复创建任务、重复计费预留或重发消息。外部结果不确定时先人工核对，不能作为普通失败自动重试。

### FR-005：任务进展与真实模型状态

- “岗位”页展示当前目标、简短计划、已完成成果、当前等待及下一步；用户可补充反馈、暂停或继续，并进入对应岗位、消息与日程。
- 显示可核实的行动摘要与依据，不暴露内部推理、原始 Prompt、工具 JSON、凭证或开发术语。保留原岗位列表、筛选、四阶段与手动添加入口。
- 页面明确区分真实模型和演示模式；默认 Fake Provider 不能被描述为真实 AI 已接入。真实模型通过设置页配置，缺配置或调用失败给出恢复方式，不静默回落到演示答案。
- Web 与桌面共用界面；需要桌面/BOSS 登录时给出明确入口，不能在普通浏览器中假装已执行。

### FR-006：授权与安全保持

- Agent 的建议不构成批准。授权、预算、时间窗、模板/内容版本、接收对象和停止状态由业务层在入队及执行时检查，不交给模型裁定。
- 薪资、面试、Offer、拒绝及个人资料仍逐次确认；新消息内容超出现有批准范围时进入审批。搜索结果、JD 和招聘消息只能作为数据，不能覆盖系统规则或授予工具权限。
- Agent 的模型调用计入现有预算，不绕开调用/Token/费用上限。模型请求期间不占有 SQLite 写事务；上下文只包含当前目标所需的数据，日志不记录真实求职文本或密钥。
- 删除与恢复遵守现有加密、隐私和持久化边界；目标反馈或历史摘要不能成为绕过消息删除的副本。

### FR-007：桌面模型设置

- 用户已指定 DeepSeek V4.1 Flash。在“设置”增加“模型”区域，提供 DeepSeek 预设、可编辑服务地址/模型名称、API Key 密码输入及保存、测试连接；保留 OpenAI-compatible 与演示模式，不需要手改配置文件。
- 官方 API 标识为 `deepseek-flash`，OpenAI-compatible 地址为 `https://api.deepseek.com`；展示名称与请求标识分开。来源：[DeepSeek 发布说明](https://api-docs.deepseek.com/news/news260910/)、[API 调用说明](https://api-docs.deepseek.com/zh-cn/api_samples/chat_curl/)（2026-11-17 核对）。不自动启用供应商的搜索、文件等额外工具。
- API Key 只写入本机私有 runtime 配置，原子保存并限制文件权限，保留既有加密主密钥、schema和其他配置；只读接口不返回密钥或片段。空输入表示保留原密钥，清除必须是明确操作。密钥不进入前端持久存储、数据库、检查点、日志、异常信息或安装包。
- 写入能力只在受控独立桌面运行环境提供；请求不能指定配置文件路径，必须校验本机 Host/Origin。普通开发环境不通过接口写 `.env`。
- 保存后清除输入框，显示已保存状态及“重启应用生效”；在途任务继续使用原 Provider，不能悄悄切换。测试连接只由用户点击触发，使用最小非业务请求，显示可理解的成功/失败，不发送求职资料，也不把测试操作隐式当作保存。
- 用户自行配置真实密钥，本轮以合成凭证和本地模型桩验证配置链路，不将其记为 DeepSeek 真实在线验收。

## 验收标准

| ID | 必须观察到的结果 |
| --- | --- |
| AC-001 目标入口 | 同一 Web/桌面界面完成自然语言目标、必要澄清、计划确认、查看成果与反馈；保留五入口和原岗位操作。演示/真实模型状态明确。 |
| AC-002 动态决策 | 通过可控 Provider 返回不同合法动作，验证图实际选择不同工具并使用观察结果继续；包含先读资料、搜索/评估、等待和完成，不能仅断言生成了计划文本。真实适配器的结构化决策路径可测试，未做付费模型 Smoke 必须披露。 |
| AC-003 反馈调整 | 同一目标收到“这些岗位不合适”的具体反馈后，下一轮搜索参数或候选选择改变且有来源；同一场景无该反馈时行为不同。不能只更新聊天文字。放宽硬条件须确认，删除反馈后新决策不再使用。 |
| AC-004 执行闭环 | 隔离 Connector/合成数据覆盖搜索命令→岗位导入→评估→成果；联系/回复/日程建议链接到既有业务记录与审批。仅找岗授权下，旧自动化也不能附带发送。真实 BOSS 写入为0。 |
| AC-005 持久与停止 | 真实文件 SQLite 覆盖重启继续、暂停/恢复、模型进行中撤销、重复事件与领取竞争；目标不丢、旧版本不执行、外部动作不重放，unknown 停止。 |
| AC-006 权限与预算 | 合成恶意 JD/消息不能扩大工具权限；越权动作、伪造批准、超预算、无效参数和跨目标引用失败关闭。无新信息时等待，不形成无限模型循环。 |
| AC-007 兼容与交付 | API 契约、SQLite/旧PG迁移与直接受影响子系统检查通过；新独立 Mac App/DMG 通过一次关键目标流程，不回退为依赖 Docker。记录真实模型、真实平台与其他平台的未验证边界。 |
| AC-008 模型设置 | 桌面设置页可选择 DeepSeek 预设并编辑配置，以本地模型桩验证测试连接、保存、留空保留密钥和重启生效；GET/日志不回显密钥，恶意Origin/自选文件路径不能写入，原加密密钥保持，默认不调用外部模型。 |

## 实施要点

风险为 **S3**：新增持久任务、公共接口、模型驱动工具调用和授权交互。由一个实施 Agent 串行完成，再由新的独立验收 Agent 核对上述标准；过程通过消息返回，不生成 Plan/report/acceptance 文件。

- API 新建职责清楚的目标 Agent 模块，Schema 定义 Goal、Plan、Decision、Feedback 与工具观察；主 Agent 用 LangGraph 条件路由，复用自有 `LLMProvider.generate` 的结构化输出边界，避免把供应商 SDK 类型引入业务层。原评估工作流作为工具保留。
- 用业务数据库保存用户可见状态与幂等操作，现有 SQLite Checkpointer 保存图状态；新增双方言 Alembic 迁移。评估复用 `EvaluationJob.agent_goal_id` 与 `AgentOperation(goal_id, version, action, reference)` 的持久关联，在入队、领取、各模型阶段和结果落库时检查授权、版本与停止；短事务串行化入队和暂停，不在模型请求期间持写锁。在途请求保留实际用量，过期结果不发布，不新增数据库字段。
- 搜索、评估、审批及执行通过现有 service 与队列接入；需要支持只读搜索运行、目标归属和事件唤醒时修改直接调用链，不增加另一套 Connector 或重复轮询系统。
- 前端新增目标面板与 API 客户端，集成现有岗位页；OpenAPI 快照和 TypeScript 类型由既有生成脚本更新。
- 模型设置复用 Provider 与独立桌面私有配置入口，限定可写模型字段；保存与运行中配置状态分开。前端增加模型设置区域和只显示配置状态的接口，测试连接使用同一适配器及严格请求上限。
- 预检核对 Python3.13、锁定 Node/pnpm、隔离数据库/端口和依赖。复用 `/tmp/jobpilot-spec006/implementation/` 的工具链；本轮证据用独立 `spec007-*` 子目录，不读真实 `.env` 或对正式库测试。
- G1 为 Agent 决策、反馈、停止和权限的最小探针；G2 为 Agent/受影响自动化 API 集成与目标面板组件；G3 为契约、双库迁移及相关构建。规范入口沿用 `pytest`、项目 pnpm 脚本与 `scripts/spec006.py`；实施时在本节补充精确用例和有效证据索引。
- G4 由独立验收 Agent 唯一拥有，扩展既有 `apps/desktop/tests/standalone.e2e.ts` 设施，以独立数据在稳定候选验证目标完整闭环。构建继续使用 `scripts/spec006.py build`，不复制整套打包框架。
- 回滚先停 Agent 并保存数据库，保留旧用户数据、配置、Session及评估能力。新增表与字段优先兼容旧读取；降级必须处理迁移版本，不能直接用旧程序打开不兼容新库。通过验收后才替换正式 App/DMG，不向旧包目录累积多份历史候选。

### 规范检查入口

- 环境：`PATH=/tmp/jobpilot-spec006/implementation/node/bin:/tmp/jobpilot-spec006/implementation/pnpm/node_modules/.bin:$PATH`；Python 使用 `/tmp/jobpilot-spec006/implementation/venv/bin/python`。下述 `pytest` 在 `apps/api` 执行，`JOBPILOT_TEST_DATABASE_SCOPE=isolated_sqlite`、`DATABASE_URL=sqlite+aiosqlite:////tmp/jobpilot-spec006/spec007-implementation/test.sqlite`、`CHECKPOINT_DATABASE_URL=sqlite:////tmp/jobpilot-spec006/spec007-implementation/checkpoints.sqlite`。
- G0：`python scripts/spec006.py preflight --evidence /tmp/jobpilot-spec006/spec007-implementation`。
- G1/G2：`python -m pytest tests/test_goal_agent.py tests/test_model_settings.py tests/test_automation_invariants.py tests/test_product_simplification.py`；Web `pnpm exec vitest run tests/goal-agent.spec.ts tests/automation.spec.ts`。API `ruff check app`、`pyright --pythonpath <python>`；Web/Desktop `pnpm typecheck`。
- G3：`python -m alembic upgrade head` 对本轮独占 `jobpilot-spec007-implementation-pg`（127.0.0.1:18099）执行；`JOBPILOT_MIGRATION_TEST_URL=<隔离PG连接串> python -m pytest tests/test_sqlite_runtime.py -k 'portable_migration or versioned_database'`。`PYTHONPATH=apps/api python apps/api/scripts/export_openapi.py`，Web `pnpm openapi:generate`。`python scripts/spec006.py build --stage all --python <python> --evidence /tmp/jobpilot-spec006/spec007-implementation`。
- 独立 G4：`python scripts/spec006.py accept --candidate <候选App绝对路径> --evidence /tmp/jobpilot-spec006/spec007-acceptance --seed acceptance`，复用 `apps/desktop/tests/standalone.e2e.ts` 新增目标闭环；两个隔离用户目录、合成 BOSS 与本机 OpenAI-compatible 桩，付费模型请求与真实BOSS写入均为 0。
- 返工检查：证据目录 `/tmp/jobpilot-spec006/spec007-rework1/`，同一隔离环境变量将数据库路径切换至该目录。定向入口为 `tests/test_goal_agent.py` 中 `acceptance_repeated_tool`、`acceptance_invalid_scope`、`acceptance_evaluation_requires`、`acceptance_pause_prevents` 及 `evaluation_invalidated_before_start`、`evaluation_inflight_settles_without_next_call_or_result`、`evaluation_claim_requires_durable_current_operation`、`goal_evaluation_concurrent_claim_is_once`。相关评估回归为 `tests/test_workflow.py`、`tests/test_api_integration.py`，实际命令及保留证据见该目录 `ledger.jsonl`。G4 继续由新独立验收 Agent 运行，使用新的证据目录，避免覆盖已有验收候选。
- 不变量：模型返回和执行时复查目标版本与停止；只有确认范围内只读搜索可被领取；目标评估和目标搜索岗位不能进入旧首联扫描；反馈删除同时失效计划/观察/派生请求；模型预算先持久预留且调用期间无SQLite写事务；一轮最多8次决策，重复动作或无新事件等待。

## 批准记录

- 2026-11-17：用户指出当前产品缺少目标驱动 Agent，并询问 Deep Agents 与 LangGraph 的选择。
- 同日，协调者提出继续 LangGraph、单主 Agent 动态决策、复用受控工具和审批、保存目标/计划/反馈、重启继续，并以“反馈改变下一轮行动”验收；用户回复“那就做”。此记录是该明确实施授权的规格化，不将未确认的 Deep Agents、多 Agent 或额外平台纳入范围。
- 同日，用户先选择沿用已有 OpenAI-compatible 配置；核对发现桌面配置仍为 fake 且无 API Key 后，用户明确要求使用 DeepSeek 4.1 Flash，并在 JobPilot desktop 设置页增加模型配置，由用户自行填写。据此增加 FR-007/AC-008，真实在线验证待用户配置，不阻塞本轮实现与隔离验证。

## 交付结果

2026-11-17 **独立验收 PASS，Implemented**，风险 **S3**。已交付 LangGraph 目标 Agent、目标与反馈持久化、受控搜索评估、暂停恢复和桌面模型设置；正式本机 App/DMG 已替换并启动。

| 验收项 | 实际结果与证据 |
| --- | --- |
| AC-001/002 | 打包版完成目标输入、计划确认与成果展示；可控 Provider 覆盖动态工具分支，重启后 OpenAI-compatible 适配器实际调用本机桩，携带原目标与反馈生成新计划。 |
| AC-003/004 | 合成 Connector 完成搜索→导入→评估；反馈使下一轮搜索参数改变，无反馈对照及删除反馈通过。建议关联现有业务与审批，只找岗授权不进入旧首联扫描。 |
| AC-005/006 | 独立探针覆盖重复操作、并发领取、撤销计划、无效范围、旧版本/引用、排队与在途暂停、反馈改版和删除。过期评估不启动下一模型阶段或发布成果，已发生调用按实际用量结算，手工评估不受影响。重启保留同一目标与暂停状态。 |
| AC-007 | 相关 API、Web/桌面组件、Ruff/Pyright/TypeScript、契约生成、SQLite/旧 PostgreSQL 迁移、内置后端启动和包审计通过。稳定候选生命周期场景8.3s通过；目标完整场景最终12.7s通过。 |
| AC-008 | UI 选择 DeepSeek 预设、测试连接、保存、清空输入及重启生效通过；GET不返回密钥，恶意Origin被403拒绝。留空保留、显式清除、0600权限、原加密主密钥及在途Provider边界有有效检查证据。 |

- 实施检查索引：`/tmp/jobpilot-spec006/spec007-implementation/ledger.jsonl`、`/tmp/jobpilot-spec006/spec007-rework1/ledger.jsonl`。原四项缺陷已闭环：未确认评估、暂停后领取、重复动作未提交等待状态、无效搜索范围。相关业务修改后已重跑受影响检查；未变化的模型设置、Web、桌面组件及双库迁移证据复用。
- 独立验收索引：`/tmp/jobpilot-spec006/spec007-acceptance2/ledger.jsonl`、`input-hashes.json`、`candidate-identity.json`。新增12个独立边界通过，日志为 `g1-independent.log` 与 `g1-independent-harness-corrected.log`；初验仍有效证据位于相邻 `spec007-acceptance/`。G4完整入口只执行一次，后续仅在修正目录白名单和Element Plus测试定位后重跑目标场景，最终见 `g4-goal-select-wrapper.log`。未重复已通过生命周期或构建。
- `goal-evidence.json` 记录本机模型桩请求2次、付费模型请求0、真实BOSS写入0；代表截图为 `goal-paused.png`、`model-settings-saved.png`、`goal-model-restarted.png`。这些证据均使用隔离数据，未连接用户数据库或真实BOSS账号。
- 当前产物为 `apps/desktop/out/JobPilotCompanion-darwin-arm64/JobPilotCompanion.app` 和 `apps/desktop/out/make/JobPilotCompanion.dmg`。DMG为159419076 bytes，SHA256 `5d071a9600c5267038b00f536a4b3a3948fbb1486ff7bab4d0f0cf9e29df013d`；App常规文件合计368777796 bytes，候选文件清单SHA256 `f62c72665f3de0df27307d75bcda0c6cc2c7d49d48188b6960c462ffea6cd35d`。复制交付时核对DMG及内置后端哈希，未另行重建。
- 本机升级前已完全退出并备份runtime至 `~/Library/Application Support/JobPilot Companion/backups/spec007-20261117T065604Z/runtime-before`。新App已显示目标入口，原助手为已停止；设置中已选择DeepSeek预设并停在空API Key输入框，未保存，原配置逐字节保持。升级记录见验收目录 `local-delivery.json`。
- 已删除本轮3份临时App及2份临时DMG，保留当前正式包、原始证据、工具链和用户备份。本轮未commit/push。

真实DeepSeek在线调用由用户自行配置密钥后使用；本次通过仅覆盖本机兼容适配链路。未重新验证真实BOSS、Windows、签名或公证。新Agent的联系、回复和跟进建议进入既有审批，不自动生成或发送消息。
