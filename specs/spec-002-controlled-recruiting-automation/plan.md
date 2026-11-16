---
id: spec-002-plan
spec: spec-002
status: Completed
created: 2026-08-22
updated: 2026-08-26
---

# Spec 002 Technical Plan：受控求职自动化

> 当前状态：已完成。最终候选已通过规范 G1/G2/G3、packaged Windows Electron G4、真实只读 G5 和经用户单次授权完成的 G6；首次联系固定为“搜索 → 岗位详情 → 详情内立即沟通弹窗 → 发送”，回复与跟进才进入既有聊天。最终独立验收结论为 `PASS`，Windows 安装包仍为 unsigned。

> 桌面入口和运行编排已由 [Spec 003](../spec-003-unified-desktop-experience/spec.md) 扩展；本计划中的控制页、手动配对等是当时方案，当前正式体验以 Spec 003 为准。自动化授权与发送边界继续有效。

## 1. 实施目标与边界

本计划实现 `spec-002` 的 Windows 11 受控自动化闭环：

```text
用户搜索策略
  → Electron 专用可见 BOSS 窗口发现岗位
  → FastAPI 本地过滤、去重并调用 Spec 001 评估
  → 规则与预算门禁
  → Electron 执行文字联系
  → 同步加密沟通
  → 低风险有限回复 / 高风险确认
  → Pipeline、项目内日历、通知和统计
```

保留现有 Vue、FastAPI、PostgreSQL、LangGraph 和 Docker Compose 核心。新增 `companion/` Electron 工程与 `automation` 后端模块；不迁移数据库、不引入 Redis/Celery。未公开接口仅允许 `DEC-016` 固定的 BOSS 同源只读 GET；不实现写接口、验证码或风控绕过。

## 2. 固定技术选择

| 范围 | 选择 | 约束 |
| --- | --- | --- |
| Companion | Electron `43.4.1` | Windows 11 x64 首版；主进程承担托盘、调度、Session 和通知 |
| 打包 | Electron Forge `7.11.2` + Squirrel maker | 生成 Windows 安装产物；当前无代码签名证书，CI 产物标记 unsigned 并生成 SHA-256 |
| Companion 运行时 | Node.js `24.13.0`、pnpm `11.20.0` | 与仓库 Node 版本线一致 |
| Companion 类型与质量 | TypeScript `5.9.3` strict、ESLint `9.39.5`、Prettier `3.9.6` | 避免在同仓引入 TypeScript 7 新大版本 |
| Companion 测试 | Vitest `3.2.7`、Playwright `1.62.1` Electron API | 单元测试 + Windows 合成页面 Electron E2E |
| 前端 | 复用 Vue 3、Element Plus、TanStack Query | 新增自动化设置、Pipeline、聊天、日历、通知与统计页面 |
| 后端 | 复用 FastAPI、SQLAlchemy、Pydantic、异步 PostgreSQL | 新增模块化 `automation` 领域，不引入新服务队列 |
| 加密 | `cryptography 50.0.0`、AES-256-GCM | 32-byte base64 本地密钥；随机 nonce；AAD 绑定记录 ID、字段和密钥版本 |
| Companion 认证 | 一次性配对码 + 哈希刷新凭证 + 短期 Bearer Token | 只经 `127.0.0.1`/Nginx；Electron 使用 `safeStorage` 保存刷新凭证 |
| 调度 | 后端数据库为事实来源，Companion 短轮询到期命令 | 不增加 SSE/WebSocket；错过窗口不补跑 |
| BOSS 访问 | Electron `BrowserWindow` + 版本化 Connector 脚本 | 专用 `persist:jobpilot-boss` Session；可见窗口；精确 BOSS HTTPS Origin；固定同源只读 API allowlist |

精确依赖写入各自锁文件。若实施时上述精确版本已无法安装、存在公开高危漏洞或互不兼容，实施 Agent 必须停止并返回协调 Agent，不得自行换大版本。

## 3. 进程与信任边界

```mermaid
flowchart LR
    U[用户] --> WEB[Vue / Nginx]
    U --> EC[Electron Companion]
    EC --> BW[沙箱化 BOSS BrowserWindow]
    WEB --> API[FastAPI]
    EC -->|短期 Bearer Token| API
    API --> DB[(PostgreSQL)]
    API --> WF[Spec 001 Evaluation Workflow]
    API --> CMD[(Automation Action Queue)]
    EC -->|claim / result / heartbeat| CMD
    API --> N[(Notification Queue)]
    EC -->|poll / ack| N
```

边界：

- BOSS Renderer：`sandbox: true`、`nodeIntegration: false`、`contextIsolation: true`；不持有后端 Token、文件路径或数据库信息；
- Electron Main：只加载仓库内签名/打包脚本，通过 Origin allowlist 和页面能力探针执行动作；不得把任意后端字符串当作 JavaScript 执行；
- BOSS 只读数据：只允许 `DEC-016` 路径和 `GET`，使用当前专用 Session；不提供任意请求 IPC，不读取/导出 Cookie，不保存 API 原始响应或 `securityId`；
- FastAPI：决定授权、预算、幂等、消息内容和动作状态；Companion 不自行扩大策略；
- PostgreSQL：保存全部业务事实、租约、审计和加密正文；
- Vue：不能直接调用 Companion IPC，只调用 FastAPI；
- 普通日志：只记录 UUID、版本、状态和错误分类，不记录 JD、聊天、Cookie、联系人、Token 或页面 DOM。

## 4. Companion 设计

### 4.1 窗口与会话

- `control`：最小状态窗口，显示 Docker/Backend/Connector/批次状态和紧急停止；也可从托盘打开主 Web UI；
- `boss`：专用可见窗口，持久分区 `persist:jobpilot-boss`；禁止导航到 allowlist 外 Origin；新窗口默认拒绝或在同一受控窗口打开；
- Session 路径由 Electron `userData` 管理，支持清除 Cookie、Storage、Cache 和权限；
- 不读取系统 Chrome Profile，不导入 Cookie，不保存用户名或密码；
- 登录、验证码、风控和授权确认由页面内用户亲自完成。

### 4.2 Connector 协议

`RecruitingConnector` 至少提供：

- `detectCapability()`：识别未登录、搜索页、详情页、详情内可操作聊天弹窗、独立聊天页、验证码、风控、未知页面；搜索路由忽略 SPA 保留的非当前页根，详情路由在存在唯一可操作聊天弹窗时优先识别该弹窗；
- `openSearch(task)`、`scanVisibleResults(limit)`、`readJobDetail()`；
- `openConversation(target)`、`openExistingConversation(company, title)`、`sendText(action)`；生产 G6 恢复链只允许后者，且不得触发联系控件；
- `syncVisibleMessages(cursor)`；
- `takeOver()`、`clearSession()`、`stop()`。

返回 Pydantic/TypeScript 共享契约，不返回任意 DOM。页面选择器和提取器集中在 `companion/src/connectors/boss/`，以 `boss-web-v2026.08` 版本标识。每次动作先运行能力探针；关键元素必须唯一、可见、语义匹配。缺失、多匹配、页面变化或结果不确定一律失败关闭。

真实岗位值读取允许使用 `DEC-016` 的同源只读 API：搜索记录以 `encryptJobId` 对齐可见链接，详情只接受同一记录的 `securityId`；诊断复用页面已加载资源时还需以路径、标题和公司交叉确认。响应只提取版本化白名单字段并执行数量/长度门禁；未知参数、Schema 漂移、身份不一致或请求失败不自动重试。

不在 CI 使用真实 BOSS 账号。仓库提供合成 BOSS 页面 Fixture，覆盖搜索、详情、聊天、登录失效、验证码、风控、DOM 变化和结果未知。Fixture 只承担可重复回归，不能作为真实页面兼容性的完成证据。真实页面只读验证由用户在可见窗口中手动登录后执行；真实发送 Smoke 还必须获得用户当场明确授权，且不得保存 Trace、截图或消息正文。

### 4.3 调度与通知

- Companion 每 15 秒 heartbeat，每 5 秒轮询已租约命令，每 30 秒检查通知；精确值允许 Plan 内实现常量配置但不得形成无界请求；
- 后端用数据库时区窗口和唯一约束决定当日批次是否可创建；Companion 只请求“当前是否有到期批次”，不自行补算历史；
- Windows 开机启动默认关闭，由用户在设置中启用；
- 系统通知只包含类型、岗位简称和安全摘要；点击通知打开 JobPilot 对应页面，不把聊天正文写入通知中心；
- 紧急停止由 Companion 和后端双重门禁：本地原子标志立即阻止新页面动作，同时调用后端取消未开始动作。

## 5. 后端数据模型

迁移 `0002_controlled_automation` 新增下列最小实体，全部 UUID 主键、UTC 时间戳和必要索引：

| 表 | 核心字段与约束 |
| --- | --- |
| `automation_settings` | 单例、risk_ack、enabled、timezone、window、阈值、每日上限、策略版本；上限由 Schema 限制 |
| `search_tasks` | 名称、关键词、城市、薪资、经验、学历、公司黑名单、enabled；版本与最近运行 |
| `platform_positions` | position_id、platform、external_id_hmac、encrypted_external_id、URL、来源任务、首次/最近发现；平台+HMAC 唯一 |
| `job_versions` | platform_position_id、content_hash、encrypted/raw JD 关联、captured_at；相同 hash 去重 |
| `message_templates` | kind、name、body、tone、forbidden_terms、approved_at、version、enabled |
| `conversations` | position_id、platform、external_thread_hmac、encrypted identifiers、recruiter metadata、status |
| `conversation_messages` | conversation_id、external_message_hmac、direction、sent_at、ciphertext、nonce、key_version、intent/status；唯一去重 |
| `automation_runs` | kind、search_task_id、date bucket、status、budget snapshot、counts、started/finished/error |
| `automation_actions` | run_id、kind、target、idempotency_key UNIQUE、policy snapshot、payload ciphertext、status/lease/result/error |
| `approval_items` | kind、source、encrypted summary/payload、status、decision_at、related action/event |
| `calendar_events` | position_id、kind、status、start/end UTC、timezone、encrypted location/link/contact、supersedes_id |
| `notifications` | type、safe summary、dedupe_key UNIQUE、read/processed/displayed timestamps、target URL |
| `companion_credentials` | credential hash、created/expires/revoked/last_seen、device label；不存明文 Token |
| `connector_status` | connector/version/state/last_success/risk_ack_version/compatibility reason |

既有 `positions` 和 `evaluation_jobs` 保持历史语义。删除岗位通过数据库级级联与服务层清理移除平台映射、聊天、动作、审批、日历和通知；画像保持不变。

## 6. 加密与标识

- `.env.example` 新增 `CHAT_ENCRYPTION_KEY`、`CHAT_ENCRYPTION_KEY_VERSION`、Companion Token TTL 和安全上限；真实 `.env` 继续被忽略；
- 使用 HKDF 从主密钥派生 `content-encryption` 与 `external-id-hmac` 子密钥；
- 聊天、动作 payload、外部 ID、联系人、地点和会议链接使用 AES-GCM；外部 ID 另存 HMAC 用于幂等与查找；
- AAD 格式为 `jobpilot:<table>:<record-id>:<field>:<key-version>`；认证失败返回 `sensitive_data_unreadable`，不做明文或空字符串降级；
- 搜索聊天时先按岗位、时间和方向缩小集合，再在服务内存中解密并匹配；不得建立明文全文索引；
- API 默认返回解密后的授权用户视图，但任何日志/异常序列化必须经过敏感字段过滤；本地单用户仍按零信任边界处理 Companion。

## 7. API 与数据流

新增路由前缀：

```text
/api/automation/settings
/api/automation/search-tasks
/api/automation/templates
/api/automation/runs
/api/automation/actions
/api/automation/emergency-stop
/api/automation/pipeline
/api/automation/conversations
/api/automation/approvals
/api/automation/calendar
/api/automation/notifications
/api/automation/stats
/api/companion/pairing
/api/companion/heartbeat
/api/companion/commands
/api/companion/events
```

所有 Schema 由 Pydantic 定义并导出 OpenAPI。Companion 使用由 OpenAPI 生成或经类型测试的精简客户端；前端继续使用 `openapi-typescript`。

### 7.1 配对

1. 用户在 Web UI 创建 6 位一次性配对码，有效期 5 分钟，仅可使用一次；
2. Companion 在 localhost 提交配对码和随机设备公钥/nonce；
3. 后端返回刷新凭证和 15 分钟访问 Token；数据库只保存刷新凭证哈希；
4. Electron 用 `safeStorage` 保存刷新凭证；退出配对或紧急撤销后立即失效；
5. Companion API 校验 audience、scope、过期、撤销和 device id；普通 Web API 不接受 Companion Token 执行用户审批。

### 7.2 动作领取与结果

- 后端先持久化 `automation_action`，唯一 idempotency key 由平台、动作类型、目标 HMAC、模板/消息 hash 和逻辑周期构成；
- 普通批次状态机固定为 `searching → evaluating → contacting → terminal`：Companion 先导航搜索页再读取；`open_search` 成功只关闭发现阶段；只有本批次搜索成功且所有评估终态后，后端才按分数创建携带同一 `run_id` 的首联动作；所有首联终态后才写入批次终态和摘要；
- `send_outreach` 的平台导航固定为 `search result → bound job detail → unique contact control → same-job conversation overlay → send`；`send_reply` / `send_follow_up` 才使用全局消息页中的既有会话选择器；
- Companion 使用租约原子领取；租约到期前 heartbeat；
- `send_text` 前再次检查全局停止、Connector enabled、预算、策略版本和目标状态；
- 平台明确成功才标记 `succeeded`；明确未执行标记 `failed`；点击后响应丢失标记 `unknown`；
- `unknown` 永不自动重试，进入审批队列；
- 事件提交具有 event id 幂等键，重复回调不重复写消息、日历或统计。
- G6 允许一种明确标记为 `real_send_smoke` 且带当场用户授权标记的单次动作：它可以在普通自动化保持关闭时跳过画像和评估，但只接受已批准、无变量、无 claims 的静态首联模板；普通 claim 永远排除它，专用 claim 只按 UUID 领取，并在领取时再次校验目标、授权标记、模板版本和正文。

### 7.3 消息 LLM

扩展项目 `LLMProvider`，增加严格 Schema：

- `PersonalizedOutreach`：message、claims[source paths]、forbidden flags；
- `InboundIntent`：allowlisted intent、confidence、sensitive categories、proposed reply、claims；
- `InterviewCandidate`：时间表达、UTC candidates、timezone certainty、location/link、action `create/change/cancel`。

所有生成继续共享 Provider 请求、Token 和费用预算。发送前由确定性规则复核 claims、模板、敏感字段、意图 allowlist 和策略，不让模型直接产生副作用。

## 8. 前端信息架构

新增导航：

- `自动化`：风险确认、Connector/Companion 状态、总开关、运行时段、预算、模板、立即运行、紧急停止；
- `搜索任务`：任务列表与条件表单；
- `Pipeline`：按 Spec 001 状态的看板/列表、过滤排序和统一时间线；
- `沟通`：按岗位会话、加密消息查看、待确认处理和手动回复；
- `日历`：月/周/列表、待确认/已确认/取消/完成、冲突提示；
- `通知`：未读、已读、处理状态；
- `统计`：漏斗、搜索任务和模板指标，只提供建议入口。

UI 所有自动化按钮明确显示将产生的外部动作。紧急停止始终在自动化相关页面可见。平台、Connector 或 Companion 不可用时，手动 Pipeline、日历和历史查看仍可使用。

## 9. 高风险不变量

| ID | 不变量 |
| --- | --- |
| INV-AUTH | 未完成风险确认、策略或模板配置时，任何 BOSS 外部动作数恒为 0 |
| INV-HUMAN | 薪资、面试确认/改期、Offer、拒绝、入职和个人资料在用户决定前外部动作数恒为 0 |
| INV-IDEMPOTENCY | 同一逻辑外部动作在并发、重启、租约超时和重复事件下最多产生一次可确认副作用 |
| INV-UNKNOWN | 平台结果未知的动作不得自动重试或被记为成功 |
| INV-BUDGET | 并发、跨午夜和重启下，日评估/联系/Token/费用上限不得被超越 |
| INV-FAIL-CLOSED | 页面、元素、Origin、登录、风控或语义不确定时不得继续执行下一外部动作 |
| INV-API-READ-ONLY | API 请求恒为精确同源 allowlist GET；Cookie/Storage 不导出，失败不重试，身份/Schema 不确定时返回 0 条可用数据 |
| INV-TRUTH | 自动消息的每个用户事实都有真实画像来源，不存在来源或命中禁用字段时不得发送 |
| INV-PRIVACY | 数据库敏感正文非明文；日志、通知、错误和测试产物不包含敏感正文、Cookie 或密钥 |
| INV-STOP | 紧急停止后 2 秒内不开始新动作；恢复不补发过期或 unknown 动作 |
| INV-TIME | 所有日程 UTC 持久化、本地显示；模糊/冲突时间不回复 HR 或确认日程 |
| INV-ISOLATION | BOSS Connector 停用/失败不影响 Spec 001、Pipeline、聊天历史、日历和手动状态更新 |

## 10. 最小对抗性矩阵

| 类别 | 必测边界 |
| --- | --- |
| 原始/正常 | 未授权 0 动作；授权且 78 分/70% 覆盖率岗位单次联系；消息同步；待确认面试；确认后发送 |
| 语义边界 | 分数 74/75/76、覆盖率 59/60/61、硬冲突；49/50/51 评估和 19/20/21 联系；低风险/高风险/混合意图 |
| 并发与重启 | 两个 Companion claim、租约过期、后端/Companion 重启、午夜切换、重复平台事件、结果 unknown |
| 页面边界 | 0/1/2 个匹配元素、隐藏/禁用按钮、Origin 跳转、登录失效、验证码、风控、DOM 版本变化 |
| 只读 API | 非白名单路径/Method/参数、0/2 个资源候选、非 2xx/业务失败、Schema 漂移、`encryptJobId`/`securityId`/当前页面身份错配、长度/数量超限、重复请求 |
| 隐私 | 数据库扫描、日志/异常/通知/Trace 扫描、错误密钥/错误 AAD、删除后的 API 与 ciphertext 剩余 |
| 时间 | UTC/Asia-Shanghai、跨日、模糊日期、多个候选时间、冲突、改期、取消、夏令时 N/A 理由 |
| 副作用 | 拒绝时零 action、停机时零新动作、unknown 不重试、删除级联、清除 Session 取消计划动作 |
| 回归 | Spec 001 评估/Provider/删除/跟踪保持；Connector 关闭时现有 Web 全功能可用 |

所有阻塞性 G1 探针通过前不得运行对应 G2/G3/G4。

## 11. 实施纵切

1. **基础与安全事实源**：迁移、Schema、加密、策略、预算、动作幂等、配对认证；先完成 INV-AUTH/HUMAN/IDEMPOTENCY/PRIVACY G1；
2. **搜索与评估编排**：搜索任务、平台岗位、JD 版本、每日批次、Spec 001 评估复用、预算排序；
3. **消息与确认**：模板、LLM Schema、事实门禁、会话加密、有限回复、一次跟进、审批；
4. **Pipeline/日历/通知/统计**：API 与 Vue 页面，UTC/本地和删除副作用；
5. **Electron Companion**：配对、Session、Connector、命令租约、通知、托盘、停止；先用合成页面 Fixture；
6. **契约与打包**：OpenAPI、前端类型、Companion 类型、Compose、CI、Windows unsigned installer、文档；
7. **稳定候选交接**：实施只完成 G0-G3；G4 默认由独立验收 Agent 使用同一候选和规范脚本运行一次。

不得先生成全部空目录再第一次运行。每个纵切必须以对应 G1 通过结束。

## 12. 规范验证入口

实施需创建并维护以下参数化入口；CI 使用相同命令或严格等价命令：

### G0 环境预检

```powershell
pwsh -File scripts/preflight-spec002.ps1 -ComposeProject jobpilot-spec002-impl
```

检查 Docker daemon/Compose、Windows 版本、Node/pnpm、Electron/Forge 依赖可安装、磁盘和端口、Compose config、`.dockerignore`、Bind Mount、入口权限、测试数据库/Worker 隔离、Companion userData 测试目录以及当前公开 BOSS Origin 的只读可达性。禁止登录、发送或绕过挑战。

### G1 定向不变量

```powershell
pwsh -File scripts/test-spec002.ps1 -Layer backend -Target invariants
pwsh -File scripts/test-spec002.ps1 -Layer frontend -Target automation
pwsh -File scripts/test-spec002.ps1 -Layer companion -Target connector
```

Backend 连接隔离 PostgreSQL；Frontend 使用 MSW；Companion 使用合成 BOSS Fixture 和临时 userData，不使用真实账号。

### G2 组件门禁

```powershell
pwsh -File scripts/test-spec002.ps1 -Layer backend -Target all
pwsh -File scripts/test-spec002.ps1 -Layer frontend -Target all
pwsh -File scripts/test-spec002.ps1 -Layer companion -Target all
```

分别包含格式、Lint、类型和组件全量测试。Backend/Frontend 底层仍调用现有 Docker 规范命令；Companion 调用冻结锁文件的 pnpm 命令。

### G3 契约与构建

```powershell
pwsh -File scripts/test-spec002.ps1 -Layer contract -Target all
pwsh -File scripts/test-spec002.ps1 -Layer build -Target all
```

包含 Alembic 新库升级、OpenAPI 导出和漂移、前端/Companion 类型生成、生产 Docker 镜像、Electron Windows x64 make 与 SHA-256。不得运行真实 BOSS 账号动作。

### G4 唯一关键全栈

```powershell
pwsh -File scripts/accept-spec002.ps1 -ComposeProject jobpilot-spec002-acceptance
```

默认所有者为独立验收 Agent。脚本使用 production Docker 栈、Windows Electron、隔离数据库、临时 Session 和合成 BOSS Fixture，覆盖启用门禁、发现→评估→联系、回复分流、个人资料阻止、一次跟进、面试待确认、紧急停止、unknown 不重试、加密/删除和 Connector 降级。实施 Agent 只有在 G3 无法证明 Electron 与 Docker 能通信时才可运行一次，并必须在报告说明理由；验收复用相同构建摘要。

真实 BOSS 登录与发信不进入自动 CI/G4。G4 通过后仍必须完成真实页面只读门禁；若用户显式授权真实发送 Smoke，必须使用可见窗口、用户确认的单条消息、单岗位和零绕过。结果单独记录，不得用失败重试轰击平台；未运行时 Spec 保持未完成。

## 13. CI/CD

- 现有 Ubuntu `quality` job 保留 Backend/Frontend/PostgreSQL/Compose 门禁，并加入 Spec 002 后端、前端、迁移和 OpenAPI 检查；
- 新增 `companion-quality` Windows job：Node 24、corepack、冻结锁文件、Prettier、ESLint、TypeScript、Vitest、合成 Connector Electron E2E；
- 新增 `companion-package` Windows job，在质量通过后执行 Forge make，上传 unsigned Squirrel/zip 产物与 SHA-256；
- 第三方 Actions 固定完整 SHA；普通分支不发布安装包到 Release；版本 Tag 发布前仍需所有质量门禁；
- CI 不保存 BOSS Cookie、账号、真实聊天、API Key 或代码签名证书；Fixture 全部为合成数据。

## 14. 迁移、兼容与回滚

- Alembic `0002` 只新增表、索引和必要的可空关联，不破坏 Spec 001 数据；
- `.env` 缺少聊天密钥时 Backend readiness 明确返回自动化不可用，但 Spec 001 只读/评估能力保持；自动化 API 返回配置错误而非生成临时密钥；
- Connector 默认 disabled，升级后不会自动打开浏览器或发送消息；
- 回滚应用版本时保留新增表，旧版本忽略；不得自动 downgrade 丢数据；
- Electron 可独立卸载；Docker Web 功能继续可用；清除 Session 不删除业务记录，删除业务记录不假装清除了平台历史；
- 紧急回滚为禁用 Connector、撤销 Companion 凭证、停止计划动作，不删除审计数据。

## 15. 风险与停止条件

| 风险 | 控制与停止条件 |
| --- | --- |
| BOSS 页面/协议变化 | G0 只读能力探针；无法唯一识别或出现挑战时停止为 `connector_incompatible` |
| 无真实账号验收 | 自动门禁使用合成 Fixture；真实 Smoke 只能用户显式执行，未执行必须如实披露 |
| Electron 远程内容安全 | 沙箱、无 Node、Origin allowlist、最小 IPC、无任意脚本/URL 输入 |
| 外部动作重复 | DB 唯一键、租约、结果 unknown、重启恢复矩阵 |
| 敏感数据泄露 | AES-GCM、HMAC 标识、日志/通知/产物扫描、删除回归 |
| 大范围一次实施 | 按七个可运行纵切推进，G1 失败短路；不创建第二实施 Agent并行修改 |
| Windows 打包签名 | 当前只产 unsigned 构建和哈希；正式公开签名需后续发布决策，不伪装已签名 |

实施 Agent 遇到以下任一情况必须停止并返回协调 Agent：需要未公开 API、验证码/风控绕过、改变高风险确认边界、无法保持 Docker 核心、依赖版本不兼容需更换大版本、或公共 BOSS 页面连只读能力探针都无法在不规避控制的条件下建立。

## 16. 最终验证账本

| Gate | 规范命令 | 输入范围 | 最近结果 | 墙钟 | 证据 | 失效条件 |
| --- | --- | --- | --- | --- | --- | --- |
| G0 | `preflight-spec002.ps1` | Docker、Windows、Node、Compose、BOSS 只读、隔离 | PASS | 最终候选前置检查通过 | `acceptance.md` | 环境/运行配置变化 |
| G1 Backend | `test-spec002.ps1 backend invariants` | 数据、安全、授权、副作用 | PASS，58/58；Backend 全量 94/94 | 第 12/13 轮返工候选 | `acceptance.md` | Backend/迁移/Fixture 变化 |
| G1 Frontend | `test-spec002.ps1 frontend automation` | 自动化 UI、时间、审批 | PASS，16/16；空依赖卷可按 frozen lockfile 恢复 | 第 9 轮返工后 | `acceptance.md` | Frontend 镜像、入口或测试工具链变化 |
| G1 Companion | Companion 定向测试 | Electron、Fixture、停止、只读诊断、详情弹窗首联、组件就绪、唯一点击、持久化确认 | PASS，133/133 | 第 14 轮最终候选 | `acceptance.md` | Companion/Fixture/依赖变化 |
| G2 | 三组件 `Target all` | Backend、Frontend、Companion 完整组件门禁 | PASS；Backend 94/94、Companion 152/152，Frontend 完整门禁通过 | 最终候选有效证据 | `acceptance.md` | 对应组件或工具链变化 |
| G3 | contract/build | 迁移、OpenAPI、生成类型、镜像、Windows 包与隐私审计 | PASS | 最终五项 manifest 和 production provenance 已复核 | `acceptance.md` | 契约、构建输入、package 或基础镜像变化 |
| G4 | `accept-spec002.ps1` | production Docker + Windows Electron + 合成 BOSS Fixture | PASS；71.99s；实际启动 packaged 候选并执行 E2E 恰 1 次 | 外部 registry 恢复后完整通过 | `acceptance.md` | 产品代码、Fixture、规范脚本、构建或运行环境变化 |
| G5 | 用户手动登录后的可见窗口只读检查 | 真实搜索页、岗位详情页、聊天页、登录/挑战失败关闭；零外部副作用 | PASS；保存报告 hash/mtime 复核未变，本轮未触碰真实平台 | 2026-08-23 证据继续有效 | `implementation-report.md`、`acceptance.md` | 真实页面或只读解析规则变化 |
| G6 | 用户当场授权的单岗位 Smoke | 单条用户批准文字消息；不得附带平台默认招呼语；平台结果确认和本地同步 | PASS；保存报告为 `passed/succeeded/message_visible`，精确出站一次；后续验收真实新增 0 | 2026-08-24 证据继续有效 | `implementation-report.md`、`acceptance.md` | 发送器、平台页面、动作/消息证据或真实目标发生变化 |

## 17. 完成条件

- FR-001 至 FR-017、NFR-001 至 NFR-010 均有实现和测试映射；
- 全部高风险不变量的 G1 对抗性矩阵通过；
- Backend、Frontend、Companion 的 G2 通过；迁移、OpenAPI、Docker 和 Windows Companion G3 通过；
- 规范 G4 脚本可由独立验收 Agent直接运行，不需要临时脚手架；
- 没有真实账号、Cookie、聊天、联系方式、密钥或敏感 DOM 进入仓库和产物；
- `implementation-report.md` 给出分段墙钟、G4 次数、重复 G2 次数、临时脚手架次数、环境所有权、构建摘要、未运行真实 Smoke 和剩余风险；
- 实施 Agent 不签发 PASS，不 commit/push，不创建子 Agent。
