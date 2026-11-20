# 技术栈与架构基线

> 状态：`Accepted`。本基线于 2026-08-21 在开发前架构评审中由用户确认；具体功能授权与交付状态以对应 Spec 和独立验收记录为准。

## 当前状态

- 2026-11-18，[Spec 009](../specs/spec-009-agent-chat/spec.md) 独立聊天已交付：加号功能与自然语言共用原LangGraph Agent，业务库存储加密会话消息，沿用原Provider、授权和预算；本机App/DMG已更新，真实模型与真实平台未新增验证；

- 2026-11-17，[Spec 006](../specs/spec-006-standalone-desktop/spec.md) Mac arm64 独立桌面验收 PASS，正式本机迁移与启动完成；[DEC-019](../.ai/decisions/DEC-019-standalone-sqlite-desktop.md) 更新下文运行、持久化及测试边界。Windows 独立版后续完成，旧版本证据不覆盖新版；

- 前后端、PostgreSQL、容器、CI 与测试工程已经初始化；Spec 001 第 5 轮独立验收已签发 `PASS`，当前状态为 `Implemented`；
- `spec-001-job-evaluation-mvp` 已于 2026-08-21 获用户批准并进入实施流程；
- `spec-002-controlled-recruiting-automation` 的业务核心、Electron Companion、真实 BOSS Connector 只读链与经授权发送链均已完成；最终独立验收已覆盖 G1～G6 并签发 `PASS`，当前状态为 `Implemented`。Windows 候选仍为 unsigned；
- 本文固定跨功能技术边界，具体业务实现仍须经过 `Spec → 用户批准 → Plan → 实施 → 独立验收`；
- 版本号的精确补丁版本应在初始化工程时选择当时仍受支持的稳定版本，并写入锁文件与版本文件。

## 产品运行形态

- 本地单用户 Electron 桌面应用，不包含注册、登录、账号体系或多租户；
- 安装包内置 Vue 静态资源、Python/FastAPI 及依赖，使用 SQLite，不要求安装 Docker、Python、Node.js 或 PostgreSQL；
- FastAPI 只监听 `127.0.0.1`，在同一 Origin 提供静态资源和 `/api`。Electron 通过私有管道及受控 API 管理自有后端，保留专用可见 BOSS 窗口、隔离 Session、托盘和通知；
- 业务与 LangGraph 检查点分别保存于用户目录的两个 SQLite 文件，模型配置留在同一私有 runtime 目录。按 [DEC-020](../.ai/decisions/DEC-020-local-record-storage.md)，本地业务记录直接保存。
- Docker/PostgreSQL/Nginx 保留用于开发、既有 CI 和旧数据迁移。开发配置使用 Bind Mount 和热更新，运行镜像仍使用锁定依赖和多阶段构建；旧容器栈仅公开本机 Nginx 端口。

相关决策：[DEC-019](../.ai/decisions/DEC-019-standalone-sqlite-desktop.md)；[DEC-001](../.ai/decisions/DEC-001-local-container-runtime.md) 保留原 MVP 及开发容器背景。

## 总体架构

```mermaid
flowchart LR
    U[本地用户] --> C[Electron 内置 Vue]
    C -->|专用可见 Session| B[BOSS 直聘网页]
    C -->|127.0.0.1 认证 API| API
    C -->|同源网页与 API| API[内置 FastAPI 模块化单体]
    API --> APP[(SQLite 业务表)]
    API --> Q[单进程异步任务队列]
    Q --> LG[LangGraph 主 Agent 与岗位评估工具]
    LG --> CP[(SQLite Checkpointer)]
    LG --> PA[项目 LLMProvider Protocol]
    PA --> LLM[OpenAI-compatible Provider]
    LG -->|Schema 校验后的结果| APP
    C -->|轮询任务状态与结果| API
```

### 代码组织

- 仓库采用前后端单仓结构，业务后端是模块化单体，不拆微服务；
- 后端优先按业务能力组织模块，例如 `evaluation`、`resume`、`position` 和 `providers`；
- 模块内部只在确有职责时创建 router、service、repository、schema 等文件，不创建空层；
- ORM 模型、领域/应用逻辑和 Pydantic API Schema 相互分离；
- 跨模块共享代码进入最小化的 `shared` 区域，禁止演变成无边界杂物目录。

## 前端

| 类别 | 已确认选择 | 约束 |
| --- | --- | --- |
| 运行时 | Node.js 24 LTS | 镜像、CI 与 `.node-version` 使用同一版本线 |
| 包管理 | pnpm | 固定 `packageManager`，提交 `pnpm-lock.yaml`，CI 使用冻结锁文件 |
| 框架 | Vue 3 SPA + Vite | Composition API、`<script setup>`、Vue Router |
| 类型 | TypeScript `strict: true` | 初期不额外启用 `noUncheckedIndexedAccess`、`exactOptionalPropertyTypes` 等激进标志；CI 执行 `vue-tsc --noEmit` |
| 状态 | Pinia + TanStack Vue Query | Pinia 只管理跨页面客户端状态；Vue Query 管理服务端查询、缓存、轮询与失效 |
| UI | Element Plus | 按需引入；统一设计 Token；不为所有组件创建无意义包装层 |
| API | `openapi-typescript` + `openapi-fetch` | 使用原生 Fetch，不引入 Axios；生成文件禁止手工修改 |
| 质量 | ESLint Flat Config + `eslint-plugin-vue` + `typescript-eslint/recommendedTypeChecked` + Prettier | Prettier 独立运行，不通过 ESLint 插件执行 |
| 测试 | Vitest + Vue Test Utils + MSW | 关注 DOM、交互和 HTTP 边界，不依赖大面积 Snapshot |
| E2E | Playwright | 首版 CI 使用 Chromium；失败时保存 Trace、截图和报告 |

相关决策：[DEC-002](../.ai/decisions/DEC-002-runtime-and-dependencies.md)、[DEC-005](../.ai/decisions/DEC-005-quality-testing-and-release.md)。

## 后端

| 类别 | 已确认选择 | 约束 |
| --- | --- | --- |
| 运行时 | Python 3.13 | `requires-python = ">=3.13,<3.14"`；镜像、CI 与 `.python-version` 使用同一版本线 |
| 包管理 | uv + `pyproject.toml` + `uv.lock` | 提交锁文件；CI 使用 `uv sync --locked`；不维护重复的 `requirements.txt` |
| API | FastAPI + Pydantic + `pydantic-settings` | API、配置和 LLM 输出均使用显式 Schema 与类型提示 |
| ORM | SQLAlchemy 2.0 | 使用 typed declarative mapping，不使用仍处于预发布状态的大版本 |
| 迁移 | Alembic | 每次数据库 Schema 变化必须带迁移，不依赖启动时自动建表替代迁移 |
| 数据库驱动 | aiosqlite；旧 PostgreSQL 使用 asyncpg | FastAPI、LangGraph 和数据库访问保持端到端异步 |
| 质量 | Ruff + Pyright | Ruff 负责格式、Lint 和 import；`apps/api/app` 使用 Pyright strict，迁移、测试和生成代码可按目录使用 standard |
| API 测试 | pytest + AnyIO + HTTPX | 使用 `AsyncClient/ASGITransport`；桌面使用真实文件 SQLite，旧 PostgreSQL 与迁移来源独立验证 |

### 异步边界

- 每个请求或任务拥有独立的 SQLAlchemy `AsyncSession`，禁止跨任务共享 Session；
- 关系加载必须显式，避免异步上下文中的隐式 I/O；
- 阻塞式文件、网络或 SDK 调用不得直接放入事件循环；
- 数据库事务边界由应用服务显式控制。
- SQLite 启用 WAL、外键、同步持久化和有界锁等待；读后写事务使用 `BEGIN IMMEDIATE` 保护多连接竞争，外部模型调用不占用写事务。SQLite 与旧 PostgreSQL 分别维护 Alembic 历史，不对未知数据库自动 stamp。

相关决策：[DEC-002](../.ai/decisions/DEC-002-runtime-and-dependencies.md)、[DEC-003](../.ai/decisions/DEC-003-api-and-job-architecture.md)。

## API 契约

- Pydantic API Schema 是 HTTP 数据结构的事实来源；
- FastAPI 必须确定性导出 OpenAPI 快照；
- 仓库提交 OpenAPI 快照及生成的 TypeScript 类型，生成内容禁止手工修改；
- CI 重新导出并生成类型，发现差异时失败，防止前后端契约漂移；
- API 使用 `/api` 前缀；版本策略在首个需要不兼容变更的 Technical Plan 中确定，不提前制造无用版本层。

## Electron Companion 扩展

- Companion 使用 Electron `43.4.1`、Electron Forge `7.11.2`、Node.js `24.13.0` 和 pnpm `11.20.0`；主进程管理应用生命周期、专用 Chromium Session、系统托盘和通知；
- BOSS 页面必须启用沙箱并关闭 Node Integration；Preload 只暴露最小化白名单接口；
- Companion 通过仅监听 `127.0.0.1` 的短期认证 API 与 FastAPI 通信，不直接连接数据库；
- 专用 BOSS Session 与用户日常浏览器隔离，不保存账号密码，并提供一键清除；
- Spec 002 首版只验收 Windows 11。Spec 006 本轮独立桌面交付 Mac arm64，Windows 后续；当前未进行 Developer ID 签名、公证或公开发布，最低系统版本声明不等于逐版本实机验证；
- 该扩展不授权未公开接口、验证码识别、设备伪装、反爬绕过或无头持续抓取。

## 异步评估任务

- 创建评估返回 `202 Accepted` 和任务 ID，前端通过 Vue Query 轮询状态与结果；
- 业务数据库保存 `queued`、`running`、`succeeded`、`failed`、`cancelled` 等状态、进度和脱敏错误摘要；
- MVP 使用后端进程内的受控异步队列，不引入 Celery、Redis 或外部消息队列；
- `JOB_WORKER_CONCURRENCY` 默认值为 `1`，允许通过 `.env` 调整但必须设置安全上限；
- 任务领取和状态转换使用数据库事务保护，禁止重复执行；
- 后端重启后不得让任务永久停留在 `running`，应标记为中断并提供明确重试路径；
- API 从首版保留未来接入 SSE 的演进空间，但 MVP 不实现 SSE。

## LangGraph 与模型

2026-11-17，Spec 007 独立验收通过并更新本机 App/DMG；真实 DeepSeek 调用由用户配置密钥后使用，验收只调用本机兼容服务。

- [Spec 007](../specs/spec-007-goal-driven-agent/spec.md) 使用单一 LangGraph 主 Agent，由模型根据目标、工具观察和反馈选择受控动作；原岗位解析、匹配、建议和保存工作流作为评估工具，不拆成产品内 Multi-Agent。计划与授权、预算、目标版本、幂等和暂停由业务层检查；
- 独立桌面使用持久 `AsyncSqliteSaver` 保存工作流恢复状态，旧 PostgreSQL 路径保留 `AsyncPostgresSaver`；应用业务表保存任务、输入证据和最终结果，不能使用 MemorySaver 替代持久化；
- Checkpointer 数据不是用户可见业务事实，只有经过 Pydantic 校验的结果才能写入业务表；
- 领域层只依赖项目自有的精简 `LLMProvider` Protocol，不依赖厂商 SDK、LangChain 或 LangGraph 消息类型；
- 首个适配器使用 OpenAI-compatible API。独立桌面在“设置 → 模型”配置兼容服务，按需读取服务返回的模型ID，也可手动输入；原子写入权限为0600的私有 `runtime/standalone.json`，重启后载入。密钥不回显，更换服务地址不复用旧密钥，测试连接不发送求职资料。开发容器继续使用 `.env`，不能将真实密钥打入安装包；
- Provider 声明结构化输出能力：支持时使用原生 JSON Schema，不支持时使用严格 JSON 提示；两种路径都必须通过同一 Pydantic Schema；
- Schema 修复最多重试两次；网络错误、`429` 和可恢复 `5xx` 最多总尝试三次，使用带抖动的指数退避并尊重 `Retry-After`；
- 鉴权失败、请求参数错误、内容拒绝不得作为网络错误自动重试。

### 模型调用记录

默认保存以下元数据：

- Provider、模型和 Prompt 模板版本；
- 请求标识、耗时、Token 用量和错误分类；
- Schema 校验后的结果及来源证据。

默认不保存完整 Prompt 与原始响应。日志不得输出简历正文、职位全文、联系方式、API Key 或原始模型响应。

相关决策：[DEC-004](../.ai/decisions/DEC-004-llm-workflow-boundaries.md)。

## 配置与数据安全

- 使用 `pydantic-settings` 读取后端配置。桌面启动器从私有 JSON 加载模型设置，旧数据库按版本升级。
- 仓库只提交 `.env.example`，真实 `.env` 必须被 Git 忽略；
- 前端只能查询 Provider 是否已配置，任何 API 都不得返回密钥原文；
- 示例、测试、文档和 CI 产物只能使用合成数据；
- 桌面 SQLite 与配置位于 userData，内置迁移工具导出带校验摘要的私有备份，并在临时目录完成数据库/检查点导入后原子发布。旧 PostgreSQL 使用命名 Volume，保留 `pg_dump`/`pg_restore` 入口；
- PostgreSQL 与 SQLite 间的迁移保留兼容业务记录和 Session，按 Spec 010 清除旧加密记录。迁入后暂停自动化，未知动作不得重放。切换后回滚应先导出新数据并恢复到空的兼容 PostgreSQL 库。
- 备份默认写入 Git 忽略目录，恢复必须显式指定文件并二次确认；MVP 不运行自动备份服务；
- 数据模型必须保留导出、修正和删除路径；外部副作用必须 Human-in-the-loop。

## 测试与验收基线

| 层级 | 工具与真实边界 | 主要责任 |
| --- | --- | --- |
| 后端单元测试 | pytest，Fake `LLMProvider` | 领域规则、Schema、错误分类和重试边界 |
| 后端集成测试 | pytest + AnyIO + HTTPX + 真实文件 SQLite / 真实 PostgreSQL | 按产品方言验证 API、事务、迁移、任务状态和 Checkpointer 协作 |
| 前端单元/组件测试 | Vitest + Vue Test Utils + MSW | 用户可见交互、API 状态、轮询停止和缓存失效 |
| 端到端测试 | Playwright + packaged Electron/内置后端 + Fake Provider/loopback Fixture；旧 Web 容器栈独立保留 | 岗位发现、评估、受控联系、风险分流、unknown、停止、持久化、追溯和删除 |
| Spec 验收 | 独立验收 Agent | 逐项映射已批准需求与验收标准，签发 PASS/FAIL/BLOCKED |

SQLite 桌面证据与旧 PostgreSQL 证据不能互相替代；跨数据库迁移使用真实数据库和合成数据。真实模型调用仅可作为手动、显式启用的 Smoke Test，不进入普通 CI。

高风险行为和缺陷回归必须先定义跨示例不变量，覆盖语义边界、同类模式、持久化副作用和相关运行环境；阻塞性 G1 探针全部通过后才运行组件、契约和完整栈门禁。独立验收必须增加不同于实施测试的语义、持久化或环境探针。相关流程见 [`DEC-013`](../.ai/decisions/DEC-013-invariant-driven-defect-closure.md)。

## CI/CD

- CI 通过 Docker 构建目标或 Docker Compose 执行前后端工具链与测试，不依赖 Runner 预装项目 Python/Node.js 环境；
- GitHub Actions 在 Pull Request 和 `main` 上执行格式、Lint、类型、单元、集成、OpenAPI 漂移、容器构建与 Playwright E2E 门禁；
- CI 使用锁文件安装依赖，第三方 Action 固定到完整提交 SHA；
- 只有版本 Tag 在全部门禁通过后发布前后端镜像到 GitHub Container Registry；
- 镜像使用版本号和提交摘要等不可变标签；普通分支不发布 `latest`；
- 当前本地应用没有公网部署目标，CD 只负责发布可复现镜像和 Compose 发布材料。
- Windows Runner 执行桌面源码检查，不生成旧 Docker 版安装包；`main` 推送和版本标签在 macOS arm64 Runner 上按 Spec 006 原生构建、审计独立 DMG，并保留限期下载的未签名候选及 SHA-256 清单；
- 流水线候选不等于公开桌面发布，不执行签名、公证或 GitHub Release，也未新增 Windows 独立版交付承诺。

## 故障与恢复边界

| 场景 | 必须行为 |
| --- | --- |
| FastAPI 在任务执行中重启 | 识别遗留 `running` 状态，标记中断并提供可审计的重试路径 |
| Provider 短暂限流或服务异常 | 按错误类型有限重试，记录实际调用和费用元数据 |
| 模型输出无法通过 Schema | 完成有限修复后将任务置为 `failed`，不得伪装成部分成功 |
| 数据库不可用 | Readiness 失败，不领取新任务，不以内存结果替代持久化成功 |
| OpenAPI 与前端类型不一致 | CI 失败，必须重新生成并审阅差异 |
| E2E 失败 | 保存只含合成数据的 Trace、截图和报告，不发布镜像 |

## 暂不引入

- 账号系统、多租户和公网 SaaS 部署；
- Redis、Celery 和分布式任务队列；
- pgvector 或其他向量数据库；
- BOSS 以外的招聘平台 Connector、未公开招聘平台 API 和规避平台控制的自动化；
- 产品内 Multi-Agent、微服务和分布式部署；
- SSE、WebSocket、自动备份服务和第三方遥测平台；
- Axios、LiteLLM 和直接暴露 LangChain 类型的业务接口。

只有新的已批准 Spec 和 Technical Plan 证明存在真实需求时，才能引入以上能力。
