# Technical Plan：统一桌面使用体验

> 对应 Spec 已于 2026-08-28 由用户批准。本 Plan 固定实现边界、运行编排和验收入口；不授权扩大 Spec 003 的产品范围。

> 实施已完成，2026-08-30 最终验收为 [PASS](acceptance.md)。本文保留技术方案与规范检查入口，旧交接步骤不代表当前待办。

## 规格映射

- Spec：`/specs/spec-003-unified-desktop-experience/spec.md`
- 需求：`FR-001`～`FR-011`、`NFR-001`～`NFR-005`
- 验收：`AC-001`～`AC-010`
- 相关决策：`DEC-001`、`DEC-005`、`DEC-012`、`DEC-013`、`DEC-015`、`DEC-016`、`DEC-017`

## 方案摘要

采用“薄 Electron 桌面壳 + 受管 Docker 业务核心”：

- Electron 主窗口是唯一正式入口。启动早期加载安装包内的本地 Bootstrap 页面；JobPilot Compose 健康后导航到 `http://127.0.0.1:${JOBPILOT_PORT}`，直接承载现有 Vue SPA；
- FastAPI、PostgreSQL、Nginx/Vue 静态站点和 LLM Workflow 保持 Docker 化，业务事实和任务状态仍只存 Backend/PostgreSQL；
- Electron 主进程新增确定性的 `DesktopRuntimeManager`，使用 `spawn` 且 `shell: false` 调用固定 Docker CLI 参数，管理且只管理 `jobpilot` Compose project；
- BOSS 使用现有 `persist:jobpilot-boss` 分区和独立 BrowserWindow。主窗口只通过白名单 IPC 请求打开、聚焦、接管、清除 Session 或紧急停止；
- 首次/凭证失效时，Electron 通过 Docker 管理权限在 Backend 容器内运行一次性凭证配置命令，刷新凭证只写入现有 `SafeCredentialStore`；不再让 Vue 创建或显示六位配对码；
- 正式模式删除控制页中的适配按钮和外部 Web 入口。`--developer-mode` 仅为当次 Electron 进程开放只读诊断 IPC 和诊断页面；
- 主窗口关闭只隐藏到托盘。显式退出执行“停领动作 → 收口在途动作 → 撤销凭证 → 关闭窗口 → `docker compose stop`”，绝不删除 Volume 或 Session。

不采用 `BrowserView`/`WebContentsView` 把 BOSS 嵌进主窗口，也不把 Vue 构建复制成第二套 Electron UI；Vue 继续只有一个代码源和一个路由系统。

## 架构与数据流

```mermaid
flowchart LR
    U[Windows 用户] --> E[Electron JobPilot 主窗口]
    E -->|启动阶段| BOOT[打包内 Bootstrap 页面]
    E -->|shell:false 固定参数| DRM[DesktopRuntimeManager]
    DRM --> DCLI[Docker CLI / Compose]
    DCLI --> FE[Frontend Nginx 容器]
    DCLI --> API[FastAPI 容器]
    DCLI --> DB[(PostgreSQL Volume)]
    FE -->|/api| API
    E -->|健康后 loadURL| FE
    E -->|白名单 IPC| BW[BOSS 独立子窗口]
    BW -->|专用 Session| BOSS[BOSS 网页]
    E -->|Bearer，仅主进程| API
    API --> DB
```

### 桌面启动状态机

`DesktopRuntimeManager` 使用单一状态机，状态变化通过主进程事件广播给可信 JobPilot 渲染层：

```text
initializing
  → checking_docker
  → starting_core
  → waiting_backend
  → waiting_frontend
  → authenticating
  → ready

任一步骤 → recoverable_error
显式退出 → quiescing → stopping_core → exited
```

每个状态包含稳定错误码、用户安全摘要、可用恢复动作和最近更新时间。渲染层不得自己推导 Docker、Backend 或凭证状态。

### 启动顺序

1. Electron 获取单实例锁，解析 `--developer-mode`，保持现有应用内部标识和 `userData` 目录，避免丢失 `persist:jobpilot-boss` 与 `companion-refresh.bin`；
2. 主窗口加载打包内 `bootstrap.html`，不等待 Docker 即可显示；
3. 解析桌面 Runtime Manifest、运行配置和产品 Compose 文件，验证路径均位于允许目录；
4. 执行 `docker version` 与 `docker compose version`，确认 Docker CLI 和 daemon；
5. 检查 `JOBPILOT_PORT`。若端口由当前 `jobpilot` frontend 占用则复用；若属于其他进程/项目则失败关闭并提示，不终止对方；
6. 对 `jobpilot` project 执行固定参数的 `docker compose up -d --wait`。只重建版本或配置不匹配的 JobPilot 服务；
7. 分别确认 Backend readiness 与 Frontend HTTP readiness，禁止只因 HTML 可加载就宣告整体就绪；
8. 优先使用 safeStorage 中现有 refresh token；失效或不存在时通过受信任的容器管理命令自动配置本设备凭证；
9. 主窗口导航到精确的 JobPilot 回环 Origin，启用统一导航和状态条；
10. Backend 或 Docker 后续失联时停止领取动作，主窗口保持打开并切换为可恢复状态。

### 自动认证

- 新增 Backend CLI 模块，运行于已健康的 Backend 容器内，通过数据库直接创建或轮换当前 `device_id` 的 `CompanionCredential`；
- Electron 使用 `docker compose exec -T backend ...` 调用该模块。敏感结果只经子进程 stdout 返回给主进程内存，命令行参数、日志和错误摘要中均不得包含 token；
- 主进程立即用 safeStorage 原子保存 refresh token，并清空命令输出缓冲；access token 只保存在 `BackendClient` 内存；
- 默认关闭公开创建配对码的能力。既有手动配对接口仅在隔离测试配置显式启用，用于兼容回归，不进入正式 UI；
- 显式退出调用受认证的凭证撤销接口并清空内存 access token；正常隐藏到托盘不撤销；
- 拥有本机 Docker 控制权限被视为桌面 Runtime 的信任根。没有 Docker 权限的普通回环请求不能自行生成 Companion 凭证。

### 主窗口与 BOSS 子窗口

- 主窗口允许的主导航仅为打包内 Bootstrap URL 与精确 JobPilot 回环 Origin；其他顶层导航和 `window.open` 一律拒绝；
- 主窗口使用独立 Preload，只暴露 `DesktopBridge` 白名单；每个 IPC handler 必须校验 sender WebContents 和 Origin；
- BOSS 子窗口保持 `sandbox: true`、`nodeIntegration: false`、`contextIsolation: true`、独立持久分区、Origin allowlist，且不加载 JobPilot Preload；
- BOSS 子窗口关闭按钮改为隐藏或返回主窗口，不清除 Session、不隐式停止全部自动化；清除 Session 只能由明确的“退出 BOSS 登录”动作触发；
- “打开/返回 BOSS 工作区”只有一个正式入口。若窗口已存在则聚焦，未创建才创建；不得创建重复 BOSS 窗口。

### 正式模式与开发者模式

- 正式模式删除：手动配对输入与按钮、打开 Web、打开只读诊断、检查结构、手动同步、诊断报告路径面板；
- `--developer-mode` 只在 Electron 进程启动时解析，不写入配置、不跨重启；
- Developer 页面可复用现有只读诊断、结构检查和值解析能力，但所有入口和 IPC 都同时检查主进程 `developerMode`；仅隐藏按钮不算权限控制；
- 开发者模式始终显示醒目标识，不能启用额外写动作、真实发送或通用 `/wapi/` 代理。

### 托盘与显式退出

- 关闭主窗口：隐藏窗口，托盘保留，首次显示一次后台运行提示；
- 托盘菜单：打开 JobPilot、打开/返回 BOSS、紧急停止、退出 JobPilot；移除“打开 JobPilot Web”；
- 显式退出先将运行状态设为 `quiescing`，停止定时 claim 和新调度；
- 如果当前动作未收口，等待 Connector 按既有结果协议写入 `succeeded`、`failed` 或 `unknown`，退出流程不得自行重试；
- 收口后撤销当前凭证、关闭 BOSS/主窗口、执行固定 project/file 的 `docker compose stop`，最后退出 Electron；
- 退出不执行 `down -v`、`docker system prune`、删除 userData、清除 BOSS Session 或删除配置；
- Windows 强制终止时依赖既有 Backend 遗留任务恢复与动作幂等；下次启动先恢复状态，再允许 claim。

## 桌面发布与运行材料

### Source/开发形态

- 从仓库启动时使用根目录 `compose.yaml`，开发热更新继续使用 `compose.dev.yaml`；
- `JOBPILOT_DESKTOP_RUNTIME_DIR` 只允许绝对路径且必须包含经校验的 JobPilot Runtime Manifest；不得接受任意 Compose 路径；
- 开发模式不会改变正式 `--developer-mode` 权限判断，两者是不同概念。

### Packaged/发行形态

- 新增不含 `build:` 上下文的 `compose.desktop.yaml`，只引用版本化 Backend/Frontend 镜像和固定 PostgreSQL 镜像；
- Electron Forge `extraResource` 打包 `compose.desktop.yaml`、运行配置模板和 `runtime-manifest.json`；
- Runtime Manifest 固定 schema version、产品版本、Compose project `jobpilot`、预期服务、镜像 tag、回环 Origin 和配置文件名；
- Tag 发布先确保同版本 Backend/Frontend 镜像可用，再发布引用该不可变版本的 Windows 安装材料；普通 main 构建只作为 CI 候选，不承诺离线安装可运行；
- Product Compose 继续使用 project `jobpilot` 和 `postgres_data`，从而复用现有 `jobpilot_postgres_data`；验收环境必须使用不同 project 名。

### 运行配置与旧用户迁移

- `.env` 继续是 Backend/Docker 配置事实来源，真实 API Key 不迁移到 Vue 状态或数据库；
- Packaged 运行配置放在既有 `userData/runtime/.env`，使用原子写入和当前用户可读权限；Electron 只向渲染层返回“已配置/缺失”，不返回值；
- 首次引导可通过密码输入收集 Provider 配置，由 Preload 发送给主进程并写入 `.env`；Vue 不写 localStorage、不回显已保存 API Key；
- 新安装自动生成数据库本地密码和 `AUTOMATION_MASTER_KEY`；已有数据库必须继续使用原密钥，找不到时失败关闭并引导恢复，不得生成新密钥覆盖导致历史密文不可解；
- 升级时优先复用既有 `userData`、refresh token 和 BOSS partition。若检测到现有 `jobpilot` Compose，可读取其可信 Compose working-dir 标签并让用户确认导入现有 `.env`；不得把密钥输出到日志；
- 无法验证旧 Session 时只要求重新登录 BOSS，不复制 Cookie 或 Storage。

## 数据模型与迁移

- 业务表和已有自动化数据不需要迁移；
- `CompanionCredential` 继续存 refresh token 哈希和设备绑定，自动配置时轮换同一 `device_id` 的旧凭证；
- `PairingCode` 表暂时保留用于隔离回归和回滚兼容，正式配置不再创建用户可见代码；
- Backend 新增显式撤销当前 Companion 凭证的应用服务；若实现需要记录桌面安装版本，只扩展 `CompanionCredential` 的非敏感元数据并附 Alembic 迁移，不创建第二套桌面状态表；
- 首次引导完成状态从 Backend readiness、凭证、BOSS Session/Connector 和风险确认等真实状态计算；只允许保存非敏感的“托盘提示已显示”等纯 UI 偏好；
- 回滚保留现有数据库、Volume、userData 和 BOSS Session。任何新增列必须可被旧版本忽略，回滚不降级数据库。

## 接口与 Schema

### Electron Preload：`window.jobpilotDesktop`

仅可信主窗口可访问，建议 Schema：

```ts
interface DesktopState {
  phase:
    | "initializing"
    | "checking_docker"
    | "starting_core"
    | "waiting_backend"
    | "waiting_frontend"
    | "authenticating"
    | "ready"
    | "recoverable_error"
    | "quiescing"
    | "stopping_core";
  backendReady: boolean;
  desktopConnected: boolean;
  connectorState: string;
  bossWindowState: "closed" | "hidden" | "visible" | "login_required" | "ready" | "paused";
  emergencyStopped: boolean;
  developerMode: boolean;
  errorCode: string | null;
  safeMessage: string | null;
  availableActions: string[];
  updatedAt: string;
}
```

白名单方法：`getState`、`subscribeState`、`retryCore`、`openBoss`、`takeOverBoss`、`clearBossSession`、`emergencyStop`、`getAutostart`、`setAutostart`、`quit`。诊断方法只在 `developerMode` 下注册或通过主进程拒绝。

禁止暴露通用 `invoke(channel, payload)`、shell、文件读写、任意 URL、任意 Docker 命令或 token getter。

### Backend

- 新增容器内 CLI：按设备 ID 创建/轮换凭证，敏感 JSON 只输出到 stdout，错误只输出 allowlist 安全码；
- 新增 `POST /api/companion/session/revoke`：当前 Companion Bearer Token 鉴权，撤销当前 credential，幂等返回 `204`；
- `POST /api/companion/pairing/code` 与 `/pairing` 增加正式配置门禁，默认关闭手动配对；隔离测试可显式开启；
- 现有 `/refresh`、`/readiness`、heartbeat、claim、result、notifications 和 events 契约保持兼容；
- OpenAPI 快照和生成 TypeScript 类型随 Backend API 变化更新，生成文件禁止手改。

### Runtime Manifest

使用严格 JSON Schema，字段至少包含：`schema_version`、`app_version`、`compose_project`、`compose_file`、`frontend_origin`、`required_services`、`backend_image`、`frontend_image`、`image_tag`。未知 schema version、非回环 Origin、越界路径或 project 非 `jobpilot` 时失败关闭。

## 安全与隐私

- 所有 Docker 子进程使用参数数组和 `shell: false`；不得拼接用户输入、环境值或文件内容形成命令；
- Product project、Compose 文件、服务名和停止范围来自已签入并验证的 Manifest，不接受渲染层任意值；
- 主窗口 IPC 同时校验 sender WebContents identity 与精确 Origin；Bootstrap `file://` 只允许最小启动/恢复方法；
- BOSS WebContents 不安装 JobPilot Preload，不能访问 DesktopBridge、Backend token、Docker 或文件系统；
- refresh token 只存在 safeStorage，access token 只存在主进程内存；配对/自动配置输出不得进入控制台、报告、通知或错误字符串；
- `.env`、API Key、数据库密码、`AUTOMATION_MASTER_KEY` 和旧配置导入全程不得进入 Git、测试夹具或日志；
- 读取旧 Compose working-dir 只用于定位用户自己的 JobPilot 配置，必须验证 project/container labels 和绝对路径，且在复制前向用户显示来源目录并确认；
- 自动启动、停止和重建只能影响 JobPilot 自有 project。端口冲突时报告并停止，不结束其他进程；
- 正式/开发者模式都不执行真实 BOSS 回归写动作。Spec 003 验收不得重复发送真实消息。

## 实施范围

- 允许编辑目录：`/companion/`、`/frontend/`、`/backend/`、`/scripts/`、`/tests/e2e/`、`/.github/workflows/`、根 Compose/配置模板、当前 Spec/Decision/Project Memory；
- 预期新增或修改：
  - Companion：`desktop-runtime.ts`、`desktop-state.ts`、主窗口 Bootstrap 资源、可信 Preload/IPC、托盘/退出编排、现有 `main.ts` 拆分、资源和 Forge 配置、组件与 packaged E2E 测试；
  - Frontend：桌面状态桥接、首次引导、统一状态条、Automation Settings 去配对化、Developer 诊断页面、按钮用途测试；
  - Backend：自动凭证 CLI、手动配对配置门禁、凭证撤销、测试和必要 OpenAPI 更新；
  - Runtime：`compose.desktop.yaml`、Manifest、`.env` 模板、Spec 003 预检/测试/验收脚本、CI Windows 构建与 Tag 发布材料；
- 非目标：改写 BOSS 选择器/发送算法、修改匹配算法、引入新平台、重做整体视觉设计、macOS/Linux、代码签名、自动更新、公网部署。

实施 MUST 由一个实施 Agent 完成跨组件纵切，不并行拆分前端、Backend 和 Electron；完成后由新的独立验收 Agent 验收。

## 实施阶段

1. **运行基础与不变量探针**：建立 Spec 003 规范脚本、隔离 Compose、DesktopState、Docker 命令 allowlist 和失败分类测试；
2. **桌面 Runtime 管理**：实现 Runtime Manifest、source/packaged 路径、Docker 检测/启动/readiness/停止和端口所有权；
3. **自动认证与升级兼容**：实现容器内凭证配置、safeStorage 复用/轮换、撤销、手动配对默认关闭和旧配置迁移；
4. **统一主窗口**：Bootstrap → Vue loadURL、严格导航、可信 Preload、状态事件和直接 Web 入口移除；
5. **BOSS 子窗口与产品 UI**：单一工作区入口、关闭隐藏、接管/清 Session/紧急停止、首次引导、状态条和按钮审计；
6. **开发者模式**：迁移只读诊断到 `--developer-mode`，同时在 UI 与 IPC 层失败关闭；
7. **生命周期与发布**：托盘、在途动作退出收口、Compose stop、desktop Compose/Manifest、Forge extraResource 和 CI；
8. **稳定候选交付**：完成 G1～G3、按钮用途清单和验证账本，交由独立验收 Agent 运行唯一 G4。

## 环境预检与所有权

- Docker/Compose：要求 Docker CLI、Compose v2、daemon 可用；产品只使用固定 `jobpilot` project；检测到端口冲突不得自动杀进程；
- Node/Python：Companion Node `24.13.0`、pnpm `11.20.0`；Frontend/Backend 继续使用锁文件和容器工具链；
- 产品端口：默认只暴露 `127.0.0.1:8080`；Backend/PostgreSQL 不为产品额外映射宿主端口；
- 实施 project：`jobpilot-spec003-impl`；独立验收 project：`jobpilot-spec003-acceptance`；两者使用独立数据库 Volume、端口和 userData；
- 产品数据：`jobpilot_postgres_data` 及现有 BOSS userData 归用户所有，实施/验收禁止删除、迁移或复用；
- 构建上下文：Backend、Frontend、Companion 与 E2E `.dockerignore`/Forge ignore 必须排除 `.venv`、`node_modules`、`dist`、`out`、报告、userData、备份和真实 `.env`；
- Bind Mount：只用于 dev/隔离测试。Packaged Runtime 使用发布镜像和 AppData 配置，不依赖源码目录；
- 测试 Worker：隔离环境中只能有一个动作领取所有者；主项目 Connector 必须保持停止，测试不得连接真实 BOSS Origin；
- 预检必须记录容器、网络、Volume、端口、镜像 tag/digest、userData 和环境所有者；失败先处理环境根因。

## 规范命令与验证层级

实施时新增并维护统一入口，CI 调用相同脚本或严格等价命令：

| Gate | 目的 | 规范命令 | 输入范围 | 失效条件 |
| --- | --- | --- | --- | --- |
| G0 | 环境、端口、项目/Volume 隔离、Runtime Manifest、工具链 | `pwsh -NoProfile -File scripts/preflight-spec003.ps1 -Role implementation -ProjectName jobpilot-spec003-impl` | Docker、Compose、Node/pnpm、配置路径、端口、镜像与 userData | Docker/Compose、Manifest、Compose、端口、工具链或环境所有权变化 |
| G1-runtime | Docker 命令 allowlist、状态机、错误分类、只影响 JobPilot | `pwsh -NoProfile -File scripts/test-spec003.ps1 -Gate runtime` | Companion runtime/manifest/fixture CLI | runtime、manifest、Compose 调用或退出逻辑变化 |
| G1-auth | 自动凭证、旧 token、撤销、正式手动配对关闭、零泄漏 | `pwsh -NoProfile -File scripts/test-spec003.ps1 -Gate auth -ProjectName jobpilot-spec003-impl` | Backend auth/CLI、BackendClient、safeStorage fixture | auth、config、Schema、DB 或 credential store 变化 |
| G1-ui | 正式/开发者模式、单入口、按钮用途和可信 IPC | `pwsh -NoProfile -File scripts/test-spec003.ps1 -Gate ui` | Vue、Preload、IPC、Bootstrap、控制迁移 | Vue、Preload、IPC、路由或可见控件变化 |
| G1-lifecycle | 托盘、关闭隐藏、在途退出、stop 范围和数据保留 | `pwsh -NoProfile -File scripts/test-spec003.ps1 -Gate lifecycle` | Electron lifecycle、Connector executor、Docker fixture | tray、window、claim/result、stop 或恢复变化 |
| G2 | Backend、Frontend、Companion 受影响组件全量门禁 | `pwsh -NoProfile -File scripts/test-spec003.ps1 -Gate components -ProjectName jobpilot-spec003-impl` | 三组件源码与锁文件 | 对应组件代码、依赖、配置或测试变化 |
| G3 | OpenAPI/生成类型、Compose、发布镜像、packaged Windows 候选 | `pwsh -NoProfile -File scripts/test-spec003.ps1 -Gate contract-build -ProjectName jobpilot-spec003-impl` | API、生成文件、Dockerfile/Compose、Forge/runtime resources | 契约、迁移、锁文件、Dockerfile、Compose、Manifest 或 Forge 输入变化 |
| G4 | 真实 Docker + packaged Electron + 合成 BOSS 的关键桌面流程 | `pwsh -NoProfile -File scripts/accept-spec003.ps1 -ProjectName jobpilot-spec003-acceptance -CandidatePath <absolute-path>` | 固定候选、隔离数据库/userData、合成 Connector Fixture | 候选 hash、镜像 digest、验收脚本、Windows/Docker 环境变化 |

- 规范验收入口：`scripts/accept-spec003.ps1`，只允许合成 JobPilot 数据和回环 BOSS Fixture；
- 唯一 G4 所有者：独立验收 Agent。实施 Agent 只构建并记录候选、镜像摘要和 G1～G3，不启动 packaged G4；
- G1 任一阻塞性不变量失败时禁止 G2/G3/G4；
- Backend 业务规则、BOSS 选择器和 Spec 002 发送算法未变化时，其既有 G2 证据可保留；安全/桌面边界必须使用新探针；
- 小型返工只使失败 G1、受影响 G2/G3 和候选 G4 失效，不重新运行无关组件；
- 每个角色必须记录分段墙钟、G4 次数、重复 G2 次数、临时脚手架次数和清理结果。

## 测试与验收策略

| AC | 验证方式 | 测试位置或命令 |
| --- | --- | --- |
| AC-001 | packaged Electron 启动真实隔离 Compose，主窗口从 Bootstrap 进入 Vue，遍历正式路由且无外部浏览器 | G4 + Companion packaged E2E |
| AC-002 | 正式模式 DOM/菜单/IPC 枚举，禁止诊断、手动同步、配对和外部 Web 控件 | G1-ui + Frontend Vitest + G4 抽样 |
| AC-003 | 无 flag、带 flag、直接 URL、伪造 IPC 四类探针；开发者标识持续可见且写权限不扩张 | G1-ui + Companion IPC tests |
| AC-004 | 合成搜索 → 详情 → 详情沟通弹窗 → 同步，测试过程不调用手动检查/同步 IPC | G1-lifecycle + G4 Fixture |
| AC-005 | 检查两个 WebContents 的 partition、Preload、sandbox、Node Integration、导航和 IPC sender | Companion unit/E2E + 独立 G4 安全探针 |
| AC-006 | Docker 缺失、daemon 停止、端口冲突、Backend 迁移失败、恢复后重试 | G1-runtime fixture + G4 选择一个真实恢复场景 |
| AC-007 | 全新隔离 userData 的首次引导、中断/重启和真实状态恢复；无手动配对 | Frontend/Companion integration + G4 |
| AC-008 | 复制仅含合成数据的 Spec 002 数据/配置候选，升级后数据、密文和 Session 策略保持 | Backend integration + packaged migration fixture |
| AC-009 | 实施报告附最终可见按钮清单，每项映射 Spec/风险/恢复；验收方独立枚举 DOM 和托盘 | G1-ui + 独立审阅/G4 |
| AC-010 | 关闭隐藏、托盘恢复、显式退出、在途动作收口、仅 stop 隔离 project、Volume/Session 保留 | G1-lifecycle + G4 |

独立验收不执行真实 BOSS 写动作，不重复 Spec 002 的真实发送 Smoke。若 Connector 核心选择器/发送算法未修改，真实 BOSS G5/G6 证据不因本 Spec UI 重构自动失效；本 Spec 只验收合成同源 Fixture 和零真实写入。

## 核心不变量与对抗性矩阵

| 不变量 | 正常路径 | 语义边界 | 持久化/副作用 | 运行环境 | 验收独立探针 |
| --- | --- | --- | --- | --- | --- |
| Docker 管理只影响 JobPilot | 启动/停止固定 project 与服务 | 同名端口由其他项目占用、Manifest 越界、伪造 service | 不删除容器数据、Volume、其他项目或进程 | source、packaged、daemon 不可用 | 创建诱饵 project/端口，确认零修改并失败关闭 |
| 凭证只在主进程与 Backend | 自动配置、刷新、撤销成功 | 旧 token、伪造 sender、手动配对关闭、CLI 非零 | token 不进渲染层、URL、日志、报告；轮换旧凭证失效 | 新 userData、升级 userData、Backend 重建 | 搜索进程日志/DOM/IPC 返回并尝试未授权配对 |
| JobPilot 与 BOSS 隔离 | 主窗口调用白名单动作打开子窗口 | BOSS 导航、弹窗、恶意脚本尝试 IPC | BOSS 无 JobPilot Session/Preload/token；关闭不清 Session | packaged Electron 与 Fixture Origin | 从 BOSS Fixture 调用 bridge/导航/读 Storage，全部失败 |
| 正式 UI 无测试流程 | 普通用户通过单一入口完成流程 | 直接访问 developer route、无 flag 调 IPC | 不生成诊断报告、不暴露路径、不需手动同步 | 正式/`--developer-mode` 两种启动 | 独立枚举全部按钮、菜单、路由和 IPC |
| 外部动作不因窗口/退出重复 | 关闭主窗进托盘，动作继续一次 | 执行中显式退出、Renderer 崩溃、Backend 短暂断开 | 结果只有 succeeded/failed/unknown，一次提交，退出不重试 | 正常关闭、强制终止、下次恢复 | 注入在途动作后退出并核对 DB 与 Connector 调用计数 |
| 升级不丢数据和密钥 | 复用旧 Volume、配置、safeStorage、BOSS partition | 找不到旧 `.env`、密钥不匹配、Session 无法验证 | 不覆盖密钥、不复制 Cookie；无法迁移时明确停止 | Spec 002 合成升级 Fixture | 使用不同合成旧数据与错误密钥验证保留/失败关闭 |
| 开发者模式不扩大权限 | 带 flag 可做只读诊断 | 无 flag、伪造 URL、重启后状态 | 不持久化 flag、不启用写动作或通用代理 | source/package 两种候选 | 重启不带 flag并尝试所有诊断/写 IPC |

## 风险与回滚

### 主要风险

- Docker Desktop 未启动、CLI 路径差异或启动时间使 Electron 看似卡住；
- Packaged 安装包缺少可用版本镜像、Compose/Manifest 不匹配或端口被占用；
- 远程 Vue 内容加载 Preload 后，若 sender/origin 校验不足会扩大 IPC 攻击面；
- 自动凭证输出或旧 `.env` 导入可能泄露密钥；
- 修改应用名称/userData 路径可能丢失 BOSS Session 和 safeStorage；
- 显式退出与在途外部动作竞态可能造成结果 `unknown` 或重复动作；
- 测试误用产品 project/Volume 会破坏用户数据。

### 缓解

- Bootstrap 始终本地可用，状态机有明确失败阶段和重试；
- Runtime Manifest、固定参数、严格路径/Origin/服务 allowlist 和端口所有权探针；
- 保持现有内部应用标识与 userData 路径，界面改名不迁移 Session；
- token 只经受信任子进程管道和 safeStorage，日志使用 allowlist 安全码；
- 退出先 quiesce，Connector 明确报告终态后才 stop；异常终止依赖幂等恢复；
- 所有实施/验收脚本拒绝 project `jobpilot`，只接受带 `spec003` 标记的隔离 project；
- G4 只运行一次，使用合成数据和隔离 userData，禁止真实发送。

### 回滚

- 保留现有 Docker API、数据库 Schema、Volume 和 BOSS partition，旧 Web 仍可作为开发/恢复入口；
- 新 desktop Compose/Manifest 与根 `compose.yaml` 并存，回滚可重新使用原 source Compose；
- 手动配对表和兼容代码至少保留一个版本，通过配置仅在隔离环境启用；
- 新配置写入前创建同目录、权限受限的原子备份；回滚不得提交或上传备份；
- 若统一主窗口失败，可恢复打包内控制页，但正式发布前必须重新经过 Spec 003 验收，不能以永久双入口作为完成状态。

## 待决事项

- [x] 所有影响实施的产品问题已在 Spec Q-001～Q-006 中由用户确认；
- [ ] Windows 代码签名仍按项目 Q-003 延后到首次公开安装包发布前，不阻塞 Spec 003 功能实施；
- [x] 实施与验收交接已完成。最终 G4 按用户批准的简单 harness 修复例外由协调 Agent 执行，角色与证据见 [验收报告](acceptance.md)。
