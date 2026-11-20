---
id: spec-006
title: 无 Docker 的独立桌面安装包
status: Implemented
workflow: SDD
created: 2026-11-17
updated: 2026-11-17
related_decisions:
  - DEC-001
  - DEC-015
  - DEC-017
  - DEC-019
---

# Spec 006：独立桌面运行

## 问题与目标

用户明确要求桌面不依赖 Docker，安装包可以交给别人使用。改造前 Electron 启动 Compose，业务依赖 FastAPI、PostgreSQL 和 Nginx/Vue 三个容器；DMG 只包含桌面壳及运行清单，还依赖本机镜像。因此已有 DMG 不是完整的独立安装包。

本轮目标：普通用户安装后直接打开，无需安装或启动 Docker、Python、Node.js、PostgreSQL，也无需源码、终端、镜像仓库或开发机缓存。模型和 BOSS 仍需要各自的网络与用户配置，不承诺离线模型推理。

## 已批准的方案

保留 Electron 和现有 Vue/FastAPI 业务，桌面持久化改为 SQLite。安装包内置封装后的 Python 后端及 SQLite 运行库，Electron 管理自己的后端进程，后端提供打包内的 Vue 静态资源及同源 `/api`，移除正式桌面对 Docker Compose、Nginx 和 PostgreSQL 服务的依赖。

SQLite 适合本地单用户桌面，但现有 JSONB、部分索引、行锁、`SKIP LOCKED` 和 PostgreSQL Checkpointer 不能照搬。本轮明确包含类型与查询适配、原子任务领取、审批/停止并发保护、持久化 Checkpointer、旧数据转换和回滚。不得以单用户为由删除并发和崩溃恢复保障。

这取代 DEC-001、DEC-017 和 Spec 003/005 中“正式桌面依赖 Docker/PostgreSQL 业务核心”的部分；其产品能力、授权与数据安全边界继续有效。桌面 SQLite 集成测试必须使用真实文件数据库，旧 PostgreSQL 仅用于迁移来源和兼容性验证；原规则“不能以 SQLite 冒充 PostgreSQL 测试”不构成禁止验证本次已批准 SQLite 产品的理由。历史规格不改写成新方案已完成。

## 功能需求

### FR-001：安装包自包含

- MUST 携带网页资源、Python 后端及全部非系统依赖、SQLite 运行库；运行时不得调用 Homebrew、pip、uv、pnpm 或 Docker 补装组件。
- MUST 按目标系统和架构构建、固定来源与版本、校验产物并附许可证。不得依赖开发机绝对路径、全局工具链或本地镜像标签。
- 用户于2026-11-17明确选择“先交付 Mac，Windows 后续单独完成”。本轮交付目标为 macOS arm64 App/DMG；保留跨平台设计，Windows 安装包及实机验收移至后续任务，不构成本轮完成门槛。macOS Intel、Linux 不在本轮范围。
- 新用户安装时不包含开发者的数据、模型密钥、数据库凭证、BOSS Session 或测试数据。

### FR-002：应用管理自己的服务

- MUST 自动完成自有数据目录初始化、迁移、服务启动、健康检查和桌面连接；正常启动直接进入五入口产品首页。
- MUST 限制一个桌面实例和一个自有后端，识别进程、数据目录及版本归属，不按通用进程名终止其他 Python。SQLite 文件及其日志只由受控后端访问。
- 关闭窗口继续进入托盘；明确退出按停止新动作、收口在途动作、撤销连接、关闭数据库连接并停止后端的顺序执行。保存数据库、配置和 BOSS Session。
- 端口冲突、启动失败、异常退出和迁移失败必须给出可理解的恢复入口；不得连接到其他服务或以空白页冒充启动成功。
- Web 与 Electron 继续共用一套静态资源和同一业务实例；开发/CI 可保留 Docker，但不能成为安装者的依赖。

### FR-003：旧数据迁移与回滚

- MUST 为已有 Docker 用户提供一次性迁移入口：暂停旧实例写入、私有备份、转换到新 SQLite 数据库、验证后再切换，禁止解析或直接复制 PGDATA。
- 旧环境只在一次性导出阶段需要可用；新安装、导入已有备份后的启动和日常运行均不依赖 Docker。旧源不可用时明确要求恢复旧源或提供可用备份，不静默开一个空库替代历史数据。
- MUST 保留业务记录、ID、加密字段与对应密钥、工作流状态和既有用户目录中的 BOSS Session；迁移不自动启用助手，也不重放在途或 `unknown` 的外部动作。
- 旧 Volume、原配置及可用旧安装包保留。切换前失败可继续使用旧实例；切换后若产生新数据，回滚必须先备份新库并提供兼容的数据恢复路径，不直接启动旧快照导致新记录消失。
- 不在本轮自动删除正式旧库或备份；卸载/升级应用不等于删除用户数据。

### FR-004：测试资源清理

- 本轮需要的临时环境必须记录所有者和隔离目录。正常结束时清理自有测试进程；Docker 测试栈保存必要证据后删除自有容器和空网络，不只执行 `stop`。
- 用户数据卷、备份、未处置的失败证据和其他项目资源不得随清理删除；需要保留调试环境时在交付中说明。

### FR-005：SQLite 持久化语义

- MUST 使用真实文件数据库、外键及唯一约束、明确事务和可升级 Schema；不能以 `create_all` 替代版本化迁移，也不以进程内锁作为唯一的数据一致性保障。
- MUST 保持 UTC 时间、UUID、JSON、二进制密文、金额/评分精度、部分唯一索引及已有筛选/统计/删除语义；所有 PostgreSQL 专属操作沿直接调用链适配。
- 任务和外部动作只能被成功领取一次；审批/停止/领取竞争、预算计数、事件幂等、服务重启必须保持既有规则。数据库锁忙时有界等待并清楚失败，不能重试真实外部发送。
- 工作流检查点、父子关系和待提交写入必须可持久化、查询与删除，不能改用内存 Checkpointer。现有异步 SQLite 适配器的生产限制须通过单后端本地场景的设计和故障恢复测试处理；无法保证时不得签发 PASS。

## 安全与可靠性

- NFR-001：后端仅使用本机受控通信，数据库、备份及密钥使用用户专属文件权限。后端管理凭证不进入渲染层、网页、日志或命令行参数；保留 Host/Origin、来源和动作认证约束。SQLite 文件不得成为网页静态资源。
- NFR-002：保留 AES-GCM、专用可见 BOSS 窗口、Session/Preload 隔离、未知结果停止、不重试及逐次附件批准。真实 BOSS 写入不属于验证授权。
- NFR-003：首装、升级、备份恢复、程序崩溃后的恢复均验证真实文件 SQLite；旧 PostgreSQL 迁移另用隔离合成库。保持既有 API 与业务含义，允许实现本轮必需的数据类型、事务和 Schema 迁移，不借机重构无关业务。
- NFR-004：记录实际安装包大小、启动耗时及后台进程，无实测不承诺体积或性能改善。安装包依然包含 Electron、Python 和数据库。

## 验收标准

| AC | 必须提供的证据 |
| --- | --- |
| AC-001 独立安装 | 在 macOS arm64 无项目源码、无 Docker 服务、无外部 Python/Node/PostgreSQL 工具链的隔离环境从安装包启动；无补装下载，首页与本地数据读写正常。离线启动可查看本地数据。 |
| AC-002 核心功能 | 同一稳定安装包以合成数据和 Fake Provider 完成资料、岗位评估、四阶段、消息/日程及自动化安全关键流程；真实文件 SQLite 上多连接竞争领取、审批/停止竞争、预算和幂等、unknown 与附件批准语义保持。 |
| AC-003 生命周期 | 首次/再次启动、重复启动、关闭到托盘、明确退出、服务崩溃和端口冲突有实际证据；不误停其他服务，不丢数据，不重复执行动作。 |
| AC-004 迁移与回滚 | 从含业务记录、加密消息及 Checkpointer 的旧版本合成 PostgreSQL 库迁入 SQLite，核对记录、关系、密文可读性、检查点/待提交写入和 Session 保留；中断/重复导入失败关闭，故障恢复与回滚不丢切换后数据。主数据库不作为破坏性测试对象。 |
| AC-005 打包安全 | 检查运行库依赖、来源/版本、许可证、外部路径与敏感文件排除；本机监听、认证和 BOSS 隔离通过；无源码/全局工具链依赖。 |
| AC-006 清理与交付 | 测试所有者清单与清理结果完整，交付 macOS arm64 App/DMG 及实际验收结论；Windows 后续单独交付，不将 macOS PASS 扩大为 Windows PASS。 |

实现涉及启动管理、打包、数据库运行环境与安全边界，属 **S3**。批准后的 Plan 定义受影响子系统检查及唯一 packaged 验收入口；复用有效测试，不重复已通过且输入未变的检查。

## 非目标与待决事项

- 不迁移 Tauri，不引入云端后端、账号或其他招聘平台，不重做 Spec 005 页面；不增加多用户共享数据库或公网服务能力。
- 不在本轮承诺公开签名、公证、自动更新或对外发布；这些需要证书/账户及相应发布授权。无 Docker 可移植运行与消除系统未签名提示是两项独立要求。
- 具体打包工具、SQLite 适配版本和最小 OS 版本在 Plan 中根据目标平台依赖确定；若无法完成自包含要求，应报告阻塞，不改为让用户自行安装依赖。

## 实施要点

- Python 3.13后端通过PyInstaller随包交付，FastAPI在`127.0.0.1:8080`同源提供Vue和API；Electron通过私有管道校验服务身份，只管理自己启动的后端。后端不可用时提供重试页面。
- 业务数据为`jobpilot.sqlite`，工作流为`checkpoints.sqlite`，配置为`standalone.json`，均位于userData的`runtime/`。业务库启用WAL、外键、同步持久化、有界锁等待及`BEGIN IMMEDIATE`；外部模型调用不持有写事务。
- SQLite使用独立Alembic历史；检查点采用持久`AsyncSqliteSaver`。保留UTC、UUID、JSON、金额、密文、唯一索引、父子检查点和pending writes，不以MemorySaver或启动建表替代。
- 消息和命令轮询使用有界FIFO，每类最多一个活动或等待任务；停止取消队列，执行前核验连接和代际，unknown仍暂停。空地点偏好保持未知，不编造回复。
- Forge显式排除源`out/`和构建缓存；ASAR审计拒绝旧App/DMG、私有配置、数据库和已移除的协议 Connector，并检查必要启动资源、无头搜岗入口及Playwright运行依赖，避免递归打包旧产物或遗漏当前功能。

## 构建与维护

在Mac arm64准备项目锁定的Node/pnpm、Python3.13环境及依赖（包含dev组的PyInstaller），使用既有入口：

```sh
python3 scripts/spec006.py preflight --python /path/to/venv/bin/python --evidence /tmp/jobpilot-spec006/build
python3 scripts/spec006.py build --stage all --python /path/to/venv/bin/python --evidence /tmp/jobpilot-spec006/build
```

产物位于指定目录的`electron-out/`，同时生成`artifacts.json`和`SHA256SUMS.txt`；没有DMG时构建失败。`--stage backend`重建后端及Electron，`--stage electron`仅重打桌面包，`--stage audit`检查现有包；后两者要求构建资源仍在。清理中间产物后先使用`all`，不能继续引用已删除候选。隔离安装包流程使用同一入口的`accept --candidate <App绝对路径> --evidence <新的隔离目录> --seed <标识>`；按风险选择检查，不为文档维护重跑构建。

GitHub Actions在`main`推送和版本标签上复用上述入口，通过macOS arm64 Runner生成并审计未签名候选，候选与校验清单保留14天。流水线不签名、公证或公开发布DMG；Windows Runner只执行桌面源码检查，Windows独立安装包仍属于后续交付。

### 数据迁移与回滚

1. 退出应用、停止源写入，备份旧PG数据库及原配置；保留原加密密钥和BOSS Session。备份目录0700、文件0600，不能提交Git或分享。
2. 导出带类型和校验摘要的迁移包，导入到**不存在的新目录**；导入会校验Schema、关系、密钥和检查点，成功后原子发布，不覆盖已有runtime。
3. 核对后在应用关闭期间保留原runtime并换入新目录，Session等兄弟目录不移动。迁入助手暂停；计划动作取消，在途未知动作交人工核对，旧评估可手动重试。
4. 切换后回滚必须先导出当前SQLite，再恢复到空的兼容PG目标并校验，不能直接还原旧快照而丢失新增数据。

包内工具不需要另装Python，以下路径需替换为实际私有目录：

```sh
BACKEND="/Applications/JobPilotCompanion.app/Contents/Resources/runtime/backend/jobpilot-backend"
"$BACKEND" --migrate export --config /private/runtime/standalone.json --bundle /private/backup.json --source-stopped
"$BACKEND" --migrate import --bundle /private/backup.json --destination /private/new-runtime
"$BACKEND" --migrate restore-pg --config /private/empty-target.env --bundle /private/backup.json --source-stopped
```

导出旧PG可改用原`.env`；若数据库仅在Docker内部网络可达，使用原后端镜像在同一网络执行`python -m app.standalone.migrate export`，只读挂载当前`apps/api`和原配置，使用宿主UID/GID写入私有备份目录，不开放数据库端口。缺密钥、未知版本、损坏包、非空目标和中断导入均应拒绝切换。

## 交付结果

2026-11-17 Mac arm64独立验收 **PASS**；打包体积修复后，新候选再次独立PASS。真实BOSS发送为0。

| 范围 | 实际结果与边界 |
| --- | --- |
| AC-001 独立运行 | 源码外受限环境启动及本地读写通过，未使用外部Python、Node或Docker。主进程/后端受外层沙箱限制，Chromium Helpers使用原生沙箱；不是另一台干净Mac的实测。 |
| AC-002 业务闭环 | 资料、评估、四阶段、幂等和停止通过；同包同步合成消息并生成1条待确认日程，发送0。 |
| AC-003 生命周期 | 首次/重复启动、托盘、崩溃重试、退出后服务关闭、重启持久化和端口冲突通过。 |
| AC-004 迁移 | 合成PG→SQLite→PG覆盖密文、关系、父子检查点和pending writes；缺密钥、重复/损坏/中断导入拒绝。本机正式库完成备份迁入，业务记录当时为空，不能替代非空合成迁移证据。 |
| AC-005 安全 | 私有管道身份、Host/Origin、主/BOSS沙箱和Session隔离、包内依赖与隐私审计通过。 |
| AC-006 交付 | 正式App已启动，原配置、密钥和Session目录保留；旧容器及空网络清理，旧PG卷与私有数据备份保留。用户随后要求清除旧包，已删除临时/回滚App、旧DMG及二进制中间产物，保留日志和摘要。 |

当前DMG为159,358,930 bytes，SHA256 `5c187779d5e8e5181d94b5989dcb8c2adcbc9d9bd6da8270538f3323c4c278a5`；App约368.72MB。它们位于`apps/desktop/out/`。此前误打入旧out的401MB候选已被替代；当前包仍包含完整Electron与内置后端，不依赖安装时下载运行环境。

证据索引：`scripts/spec006.py`、现有SQLite/runtime/资源及`standalone.e2e.ts`测试；本机原始账本在`/tmp/jobpilot-spec006/`的implementation、size-acceptance及package-cleanup.json，旧候选目录已清理。私有迁移备份位于用户目录`backups/spec006-20261117T010727Z`，包含旧runtime；不得把备份内容写入规格。

未执行Windows独立版、其他Mac实机、签名、公证、公开发布或新的真实BOSS验证。既有两项桌面lint基线问题及两项旧测试的平台/旧文案问题未纳入本次修复，不能将上述PASS称为全仓所有检查通过。本次规格整理只保留已取得的结果，不重新验收。

## 批准记录

- 2026-11-17：用户明确提出“不依赖 Docker”，并要求清理历史测试容器。
- 2026-11-17：用户询问 PostgreSQL 与 SQLite 的选择；协调 Agent 明确建议改为“Electron + 内置 Python/FastAPI + SQLite”，说明原子领取、Checkpointer 适配及旧数据迁移风险后，用户回复“批准”。此批准覆盖本文修订后的 SQLite 方案；此前内置 PostgreSQL 草案未进入实施。
- 2026-11-17：用户明确回复“先交付 Mac，Windows 后续单独完成”，据此收窄本轮交付和验收平台为 macOS arm64。
