# Spec 003 实施结果报告

## 结论

- 角色：实施（续接前一实施 Agent 的未提交工作）
- 状态：完成
- 一句话结果：已完成统一 Electron 桌面壳、隔离 Docker 业务核心、自动认证、首次引导、BOSS 专用工作区、托盘/安全退出、旧用户配置与密钥指纹升级、正式/开发者界面隔离及发布材料；G1、受影响 G2 和 G3 已通过，G4 按职责留给独立验收 Agent。

## 需求与验收映射

| 需求 | 实现与证据 |
| --- | --- |
| FR-001 单一桌面入口 | `companion/src/main.ts` 创建唯一产品主窗口；Bootstrap 成功后在同一窗口加载 Vue。外部 Web 入口从正式界面移除。G1-ui 与 G3 包审计通过。 |
| FR-002 保留 Docker 业务核心 | `DesktopRuntimeManager` 只使用固定 Compose/Manifest 启停 Backend、Frontend、DB；`compose.desktop.yaml` 仅引用版本镜像。G1-runtime、G3 通过。 |
| FR-003 统一主导航和状态 | `frontend/src/App.vue` 汇总岗位、画像、Pipeline、沟通、日历、通知、统计、自动化设置及桌面/BOSS 状态。Frontend 16 个测试通过。 |
| FR-004 统一 BOSS 工作区入口 | 主状态栏、自动化设置和托盘都调用同一受控 BOSS Window；BOSS 使用独立持久化 partition。G1-ui 通过。 |
| FR-005 正式界面去测试化 | 配对、外部 Web、手动检查/同步按钮不出现在正式 Bootstrap/Vue；遗留 control 仅 acceptance mode 可用。`desktop-security.spec.ts` 覆盖。 |
| FR-006 开发者模式 | 只有 `--developer-mode` 同时启用可见标识、开发者路由、Preload 能力和主进程只读 IPC；无 flag、子帧、伪造 sender、异常 origin 均拒绝。 |
| FR-007 保留必要用户动作 | 保留策略、任务、模板、启停、立即运行、紧急停止、BOSS 打开/接管/清 Session、开机启动等业务或恢复动作；见下方按钮清单。 |
| FR-008 首次使用引导 | 全新 userData 自动创建运行配置与本地设备身份，自动认证并显示核心、桌面服务、风险确认、BOSS 登录四步引导，不要求手动配对。 |
| FR-009 失败与恢复 | 状态机区分 Docker 缺失、daemon、端口、配置、迁移、核心/前端/认证失败；提供重试、旧配置导入或安全退出。G1-runtime 21 个测试通过。 |
| FR-010 兼容现有数据和安全边界 | 新增运行时密钥指纹迁移；对 settings 及 action payload 密文做失败关闭探测；旧配置严格解析、原子替换并保留备份；BOSS Session 不进入产品 Preload。G1-auth 通过。 |
| FR-011 桌面与后台生命周期 | 关闭主窗口只隐藏到托盘；显式退出先阻止新动作、等待在途动作、撤销桌面会话，再 `compose stop`；不执行 `down -v`。G1-lifecycle 通过。 |
| NFR-001 安全隔离 | 产品与 BOSS WebContents 均启用 sandbox/contextIsolation、禁用 Node Integration；分离 partition/preload，限制导航、窗口打开、IPC sender、scheme/origin/端口及 URL 凭据。 |
| NFR-002 单一事实来源 | 桌面状态通过 `DesktopStateController` 和 Backend readiness 汇总；正式 UI 不再维护旁路配对或手动同步状态。 |
| NFR-003 可诊断性 | 失败使用稳定错误码和安全文案；开发者只读诊断显式隔离；子进程 stdout/stderr 在进入状态/日志前脱敏。 |
| NFR-004 可测试性 | 新增统一 G0～G4 脚本、隔离 Compose 覆盖、合成 Fixture、IPC/生命周期/配置/包体安全探针；CI 使用相同入口。 |
| NFR-005 发布兼容性 | 生成 Windows x64 Squirrel 安装包、版本化 Backend/Frontend 镜像、Runtime Manifest、Compose 和空秘密模板；G3 记录候选哈希。 |

| 验收标准 | 当前实施证据 | 独立验收剩余证据 |
| --- | --- | --- |
| AC-001 单入口访问完整产品 | G1-ui、Frontend 路由测试、G3 packaged 候选通过 | G4 从 Bootstrap 进入 Vue 并遍历正式路由 |
| AC-002 正式界面无测试按钮 | DOM/源码安全探针及 Frontend 测试通过 | G4 抽样实际 packaged DOM |
| AC-003 开发者诊断隔离 | 无 flag/带 flag/伪造 IPC/直接路由及权限边界探针通过 | 可在 G4 独立复核 flag 行为 |
| AC-004 正常流程不依赖手动同步 | Connector scheduler/lifecycle 合成测试通过；正式 Preload 不暴露手动同步 | G4 合成 BOSS Fixture 完整流程 |
| AC-005 安全边界未弱化 | 两类 WebContents、IPC sender、导航和凭据 URL 对抗性测试通过 | G4 对实际 packaged WebContents 独立取证 |
| AC-006 后端不可用时可恢复 | G1-runtime 覆盖错误分类、恢复动作和重试 | G4 选择一个真实隔离恢复场景 |
| AC-007 首次使用引导 | Bootstrap、自动认证、引导 UI 和状态恢复测试通过 | G4 使用全新隔离 userData 中断/重启 |
| AC-008 现有用户升级 | 合成旧配置原子导入、错误密钥失败关闭、正确密钥升级及数据保留测试通过 | G4 复制合成 Spec 002 候选作 packaged 升级 |
| AC-009 按钮用途审计 | 本报告附最终可见入口清单，G1-ui 禁止正式测试控件 | 验收 Agent 独立枚举 DOM/托盘 |
| AC-010 关闭、托盘与显式退出 | G1-lifecycle 覆盖隐藏、在途动作收口、撤销、stop 范围和数据保留 | G4 验证 packaged 托盘与隔离 Volume 保留 |

### 最终可见入口与按钮清单

| 位置 | 可见入口/按钮 | Spec 用途 | 风险与恢复约束 |
| --- | --- | --- | --- |
| 主导航 | 岗位、我的画像、Pipeline、沟通、日历、通知、统计、自动化设置 | FR-003，访问完整产品功能 | 同一主窗口、同源 Vue 路由，不打开外部浏览器 |
| 桌面状态栏 | 打开/返回 BOSS 工作区；条件式“重试” | FR-004、FR-009 | BOSS 只进专用 partition；重试复用状态机，不创建旁路核心 |
| 首次引导 | 前往自动化设置；打开 BOSS 工作区；稍后继续 | FR-008 | 风险确认和 BOSS 登录仍由用户完成；“稍后”只收起引导，不绕过门禁 |
| 自动化总控 | 紧急停止；启用/停用 Connector | FR-007 | 紧急停止阻止新动作并取消待发送；启用仍受风险、模板、任务、配额和兼容性门禁 |
| 风险与策略 | 风险确认；保存策略 | FR-007、FR-008 | 用户显式确认；Backend 为事实来源，失败显示错误且不伪造成功 |
| 搜索任务 | 创建并启用；立即运行；保存编辑；删除任务；启用开关 | FR-007 | 立即运行仅在任务和 Connector 已启用时可用；删除二次确认；服务端继续执行既有限额 |
| 消息模板 | 批准并启用 | FR-007 | 用户显式批准；不直接触发真实发送 |
| 桌面与 BOSS | 打开/返回；由我接管；退出并清除 BOSS Session；Windows 登录后启动 | FR-004、FR-007、FR-011 | 接管暂停自动化；清 Session 显式且不可由后台隐式触发；自启动只改变本机启动项 |
| 开发者模式 | 打开只读诊断工作区；检查当前页面结构和值解析 | FR-006 | 仅 flag 启用、持续显示开发者标识；只读且不增加凭证或写权限 |
| Bootstrap 恢复 | 条件式“重试”“导入现有 JobPilot 配置”“打开诊断”；退出 JobPilot | FR-009、FR-010、FR-011 | 导入需选文件并再次确认来源，严格校验/原子替换；诊断只在开发者模式；退出走安全收口 |
| 系统托盘 | 打开 JobPilot；打开/返回 BOSS 工作区；紧急停止；退出 JobPilot | FR-004、FR-011 | 关闭窗口不等于退出；显式退出等待在途动作、撤销会话并只 stop 隔离项目 |

正式界面没有配对、打开外部 JobPilot Web、手动检查 BOSS 结构或手动同步按钮；这些入口由安全测试持续禁止。

## 修改或检查范围

- 修改文件（实施/续接）：
  - Companion：主进程、Preload、Bootstrap、运行时状态机/Manifest/配置导入、BackendClient、IPC、资源解析、生命周期、Forge/Playwright/package 配置及测试。
  - Backend：桌面自动认证/撤销、readiness、密钥指纹迁移与升级校验、桌面 CLI、配置和合成集成测试。
  - Frontend：统一 Shell/状态/首次引导、桌面桥接、开发者只读页、自动化桌面动作、路由/样式/测试及 OpenAPI 生成物。
  - 运行与发布：`compose.desktop.yaml`、`compose.spec003.yaml`、Runtime Manifest、空秘密模板、G0～G4 脚本和 CI。
  - 规格材料：DEC-017、Spec/Plan/交接及本实施报告；保留接手时已有的 PROJECT_MEMORY/索引修改，未回退前一 Agent 工作。
- 检查文件：上述受影响代码、测试、Compose、Forge、CI、OpenAPI、生成类型、候选包 `app.asar` 与 packaged runtime resources。
- 明确未触及的范围：真实 BOSS 账号/会话/数据、真实消息发送、Spec 002 发送选择器核心语义、产品 Compose project、远程仓库和 Git 历史。

## 不变量与对抗性矩阵

- 核心不变量：
  1. 只有固定 `jobpilot-spec003-*` 隔离项目可用于实施/验收；禁止作用于 `jobpilot`，禁止删除 Volume、全局 prune 或终止宿主进程。
  2. 产品窗口与 BOSS 窗口必须分离 partition/Preload/权限；IPC 只接受产品主窗口主 frame 和精确可信 origin。
  3. 正式桌面自动认证，不暴露手动配对；refresh token 只进入 safeStorage，退出前必须撤销。
  4. 旧数据密钥不匹配必须失败关闭；未验证前不得写入新的 fingerprint。
  5. 显式退出必须先停止领取新动作并等待在途页面操作，再撤销会话和 stop 核心；Volume 与 BOSS Session 默认保留。
  6. 测试和包体不得包含真实凭据、联系方式、会话目录、运行时 `.env` 或备份。
- 原始复现与根因：
  - 续接盘点发现旧配置导入缺少严格字段/DB URL/密钥校验与原子替换，且错误密钥只探测 settings 密文；已补全 action payload 探测和失败关闭测试。
  - IPC 探针发现相同 origin 的 URL 凭据及空 `senderFrame` 边界未显式拒绝；已统一拒绝并增加 adversarial cases。
  - 安全退出原先在等待在途动作前停止 Connector；已调整为先 quiesce、等待 idle，再 stop/revoke/core stop。
  - G3 首次停在 0 字节 Electron 下载，根因是 Forge 未复用已安装依赖产生的校验正确缓存；脚本现在只复用 SHA-256 匹配的本机缓存。
  - Forge `extraResource` 使用了 Packager 不支持的对象映射；改为 `postPackage` 将三份运行材料复制到 `resources/runtime`。
  - Compose 秘密审计的负向前瞻因 `\s*` 回溯误判；改为逐键提取值并要求以 `${` 开头。
- 同类模式搜索及处理：
  - 搜索 settings/action 两类密文载体、产品/BOSS 两类导航处理器、所有 `ipcMain.handle`、退出路径、脚本中的 Compose 清理命令，以及 ASAR/运行资源中的敏感文件模式。
  - 新增 malformed/duplicate env、DB URL 不一致、错误/正确密钥、scheme/port/hostname/credential URL、subframe/伪造 sender、敏感 stdout/stderr、脚本破坏性模式与 package leakage 探针。
- 验收 Agent 通过规范入口使用的独立数据/边界/断言：使用新的合成配置、合成 Spec 002 数据和全新临时 userData；独立验证错误密钥失败关闭、一次真实隔离恢复、两类 WebContents、正式 DOM/托盘、退出后容器停止且 Volume 保留。不得连接真实 BOSS Origin 或发送真实消息。
- 阻塞性 G1 是否全部通过后才进入昂贵门禁：是。最后一轮语义修改后的 G1-runtime/auth/ui/lifecycle 全过后才进入 G2/G3；后续仅脚本/打包配置变化时，复测了受影响安全探针、格式/lint/typecheck、资源测试及 G3。

## 环境与验证账本

- 角色开始时间、结束时间和总墙钟：续接约 `2026-08-28 13:29 +08:00` 开始，`2026-08-28 14:36 +08:00` 完成代码、门禁与报告，约 67 分钟；此前实施阶段的证据由 `implementation-continuation-handoff.md` 承接。
- 上下文/G0、G1、G2/G3、G4、报告与清理的分段墙钟：上下文与差异盘点约 20 分钟；最终 G1 约 52 秒；G2 修复与分层复测约 15 分钟；G3 最终成功 79.27 秒（另有三次有根因的失败尝试）；G4 0 秒；报告/只读清理核验约 14 分钟。
- G0 预检结果：前一 Agent 首次因 Docker daemon 未启动失败；启动 Docker Desktop 后规范 G0 通过。续接期间 Docker/Compose/Manifest/所有权未变化，未重复昂贵 G0；最终只读核验仍仅有隔离实施项目。
- Compose project、容器、数据库、端口与 Worker 状态：`jobpilot-spec003-impl`；最终只有 `jobpilot-spec003-impl-db-1` 运行且 healthy，未发布宿主端口；Backend/Frontend 均为 `docker compose run --rm` 临时容器；未启动真实 Connector Worker。
- 唯一 G4 所有者及执行次数：独立验收 Agent；实施 Agent 执行 `0` 次。
- 重复 G2 次数、临时测试脚手架次数：规范 `components` 包装命令共 3 次（2 次重跑）；最后一次 Backend/Frontend 已通过后在 Companion format 停止，之后按效率规则只运行 Companion 等价子门禁。临时测试脚手架 `0`；新增测试均为规范测试基础设施。

| Gate/检查 | 结果 | 关键证据 |
| --- | --- | --- |
| G1-runtime | PASS | 21 tests，2.24s；脚本末次变化后 `spec003-scripts` 3 tests 再通过 |
| G1-auth | PASS | Backend 6 tests + Companion 6 tests，约 32.6s |
| G1-ui | PASS | Frontend 16 tests + Companion 26 tests，约 14.62s |
| G1-lifecycle | PASS | Companion 12 tests，2.37s |
| G2 Backend | PASS | Ruff format、Ruff lint、Pyright、Pytest 98 tests |
| G2 Frontend | PASS | Prettier、ESLint、Vue TSC、Vitest 16 tests；ESLint 仅保留既有非阻塞 warning |
| G2 Companion | PASS | Prettier、ESLint、TSC、Vitest 12 files / 190 tests；15.03s |
| G3 contract-build | PASS | OpenAPI/TypeScript 无漂移；生产镜像、Windows x64 packaged app、Squirrel 安装包和包体审计通过；79.27s |
| PowerShell/差异 | PASS | `accept-spec003.ps1` 与修改后的测试脚本 AST 无错误；`git diff --check` 通过 |
| G4 packaged E2E | 未运行（按职责） | 候选与验收脚本已准备，由独立验收 Agent 唯一执行 |

- G3 候选与镜像摘要：
  - Backend image ID：`sha256:9c3c6586aabdd4e8f9e2a8ae3bbc11a3f73344a17ee711dcd2e457eb4e9c2e6b`
  - Frontend image ID：`sha256:cdd90eec66a3061ce85e44bdddc40b455e1a759a929753d919f0441d319f912a`
  - G4 executable：`companion/out/JobPilotCompanion-win32-x64/JobPilotCompanion.exe`，SHA-256 `d7387a765ed64ebdcfac5fa89152f38e1431230b2f17cdae03070e5a771364be`
  - Installer：`companion/out/make/squirrel.windows/x64/JobPilotCompanion-0.3.0 Setup.exe`，SHA-256 `c6c25bab62ecddcb37a8ae4acdcf6885482a8edca19443936efb6cb9cc406bd1`
  - `app.asar`：SHA-256 `46c9110c055cfd4614c368ab2c1e3bf94549b7a07326da1ea7d8afe24cd69afc`
- 因输入未变化而没有重复运行的检查及依据：Backend/Frontend 在第三次 G2 已全过；后续只变更 Companion/脚本/Forge，因此不重复其 G2。G0 环境所有权未变化。未运行 G4，避免消耗唯一候选验收次数。
- 失败后发生了什么变化才重新运行：
  - Backend format/lint 失败后分别格式化 `models.py`、删除未使用 import 并排序 router imports。
  - Companion format/lint/typecheck/test 失败后逐项修正格式、严格类型、nullable sender、exact optional property 和安全测试断言。
  - G3 0 字节下载中止后增加校验缓存复用；Packager 类型错误后改用 `postPackage`；审计误判后改为逐键值检查。每次都在相关输入变化后才重跑。

## 风险与未完成项

- 未完成项：独立 G4 packaged Electron 端到端验收尚未运行；这是职责隔离要求，不是实施缺口。
- 风险：Windows 候选未签名，首次运行可能出现系统信誉提示；真实机器的 Docker Desktop 启动时延和托盘行为只能由 G4 取证；BOSS 页面兼容性仍受第三方页面变化影响，但本 Spec 未改变既有发送算法且不允许绕过风控。
- 需要协调 Agent/用户决定的问题：无新增产品决策。若独立 G4 失败，应按失败不变量创建新的返工实施 Agent，不复用本 Agent 签发验收。

## 下一步建议

- 独立验收 Agent 先校验上述 image ID 和 executable hash，再执行：
  `pwsh -NoProfile -File scripts/accept-spec003.ps1 -ProjectName jobpilot-spec003-acceptance -CandidatePath E:\gitTools\Job\companion\out\JobPilotCompanion-win32-x64\JobPilotCompanion.exe`
- G4 使用新的合成数据与临时 userData，覆盖全新安装、合成旧用户升级、一个真实隔离恢复场景、正式按钮/IPC/WebContents 枚举、托盘恢复及显式退出后 Volume 保留；禁止访问真实 BOSS 或发送真实消息。
