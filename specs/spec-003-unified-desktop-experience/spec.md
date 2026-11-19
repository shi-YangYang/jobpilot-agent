---
id: spec-003
title: 统一桌面使用体验
status: Implemented
workflow: SDD
created: 2026-08-28
updated: 2026-08-30
related_decisions:
  - DEC-001
  - DEC-015
  - DEC-016
  - DEC-017
---

# Spec 003：统一桌面使用体验

> 本文保留当时批准的需求。当前导航/投递阶段见[Spec005](../spec-005-product-simplification/spec.md)，独立桌面及数据库运行方式见[Spec006](../spec-006-standalone-desktop/spec.md)；历史PASS只覆盖当时验证范围。

## 问题

当前产品同时暴露独立 Web 应用、Electron Companion 控制页和 BOSS 自动化窗口。用户需要理解 Docker、Web、Companion、配对、只读诊断、手动同步和自动化浏览器之间的关系，才能完成一次正常使用，入口和状态分散。

Electron 控制页还保留了 Spec 002 适配与验收阶段使用的“打开 BOSS（只读诊断）”“检查当前 BOSS 页面结构”“只读同步当前页”等按钮；“打开 JobPilot Web”又把用户带回另一个窗口。部分诊断能力有维护价值，但不应出现在正式用户的默认流程中。

## 目标

- 将 Electron 变为 Windows 用户唯一需要主动启动的日常产品入口；
- 在 Electron 中呈现现有 JobPilot Vue 产品界面，不再要求用户另外打开浏览器访问 Web；
- 把服务状态、自动化状态、BOSS 登录/接管和紧急停止整合进同一套产品导航与反馈；
- 从正式界面移除测试、验收和适配期按钮，保留必要诊断能力但仅在显式开发者模式下可见；
- 把正常 BOSS 流程收敛为产品动作，不再要求用户手动执行“检查页面”或“只读同步”。

## 非目标

- 不把 FastAPI、PostgreSQL 或 LLM Workflow 重写进 Electron 主进程；
- 不改变 Spec 002 已批准的外部动作授权、幂等、失败关闭和真实发送边界；
- 不新增 BOSS 之外的招聘平台 Connector；
- 不绕过登录、验证码、风控或平台限制；
- 不在本 Spec 中承诺 macOS/Linux 支持、代码签名证书或自动更新；
- 不以界面统一为理由删除维护真实 Connector 所需的底层诊断能力。

## 用户故事

- 作为普通用户，我希望只启动 JobPilot 桌面应用就能访问岗位、画像、Pipeline、沟通、日历、通知、统计和自动化设置，从而不再区分 Web 与 Companion。
- 作为普通用户，我希望桌面应用清楚显示业务核心、Connector、BOSS 登录态和自动化状态，从而知道当前是否可以安全运行。
- 作为普通用户，我希望点击一个明确入口即可进入受控 BOSS 工作区，并在需要时接管，从而不再操作只读诊断和手动同步按钮。
- 作为普通用户，我希望正式界面只保留会真实使用的动作，从而不会误把验收工具当成产品流程。
- 作为维护者，我希望通过显式开发者模式访问只读适配诊断，从而在 BOSS 页面变化时仍能定位问题，而不污染普通用户体验。

## 功能需求

### FR-001：单一桌面入口

Windows 正式运行形态 MUST 以 Electron 为默认用户入口。用户启动桌面应用后 MUST 能在 Electron 内访问现有 Vue 产品的全部正式页面，不得要求用户再点击“打开 JobPilot Web”或手动输入本地 URL。

正式产品界面 MUST 完全移除“打开 JobPilot Web”“使用浏览器打开”等外部 Web 入口。直接通过浏览器访问 Web MAY 继续用于开发、故障恢复和自动化测试，但 MUST 不出现在普通用户导航、设置或首次引导中。

### FR-002：保留 Docker 业务核心

本 Spec MUST 保留 Vue、FastAPI、PostgreSQL 和 LLM Workflow 的既有 Docker 业务核心。Electron MUST 通过既有受控 HTTP/API 与业务核心交互，不得直接连接 PostgreSQL，也不得把业务事实迁移到 Electron 本地状态。

Electron 启动时 MUST 自动检测本项目 Docker Compose 业务核心；未运行时 MUST 自动启动本项目所需服务并等待健康检查。自动启动 MUST 仅作用于 JobPilot 自有 Compose project，不得停止、重建或占用其他项目的容器、网络、Volume 或端口。

若 Docker Desktop 未安装、未启动、端口被占用、镜像构建失败、迁移失败或服务未通过健康检查，Electron MUST 保持主窗口可用，明确显示失败阶段、脱敏错误和重试/打开诊断等恢复动作，不得无限等待或误报已就绪。

### FR-003：统一主导航和状态

Electron 中的正式产品界面 MUST 提供一套统一导航，覆盖岗位、画像、Pipeline、沟通、日历、通知、统计和自动化设置。

界面 MUST 在一个稳定位置展示至少以下状态：

- Docker/Backend 是否可用；
- Companion 是否已建立受控连接；
- BOSS Connector 是否启用；
- BOSS 工作区是否需要登录、可运行、被用户接管或已停止；
- 紧急停止是否生效。

状态文案 MUST 面向普通用户，不得把内部 IPC 名称、错误堆栈或验收术语作为主要反馈。

### FR-004：统一 BOSS 工作区入口

正式界面 MUST 只提供一个明确的 BOSS 工作区入口。该入口 MUST 复用 Spec 002 的专用持久 Session、沙箱、Origin 限制、可见浏览器、用户接管和紧急停止边界。

BOSS 工作区 MUST 作为由 Electron 主窗口创建、聚焦、隐藏和恢复的独立子窗口，不与 JobPilot Vue 产品界面共享 WebContents、Session 或 Preload。用户关闭 BOSS 子窗口时，系统 MUST 区分“隐藏/返回主界面”和“停止自动化/清除 Session”，不得把普通关闭动作解释为清除登录态。

主窗口 MUST 能显示 BOSS 子窗口的打开、登录、可运行、被接管和停止状态，并提供“打开/返回 BOSS 工作区”的单一入口；不得再次暴露多个用途相近的 BOSS 打开按钮。

正常流程 MUST 由系统完成搜索结果读取、岗位详情读取、详情内沟通弹窗定位和已授权动作领取；普通用户不得被要求通过“检查当前页”或“只读同步当前页”推进流程。

### FR-005：正式界面去测试化

以下 Spec 002 适配或验收控件 MUST 从正式默认界面移除：

- “打开 BOSS（只读诊断）”；
- “检查当前 BOSS 页面结构”；
- “只读同步当前页”；
- “打开 JobPilot Web”；
- 仅用于展示诊断报告路径、结构适配和值解析结果的默认区域。

实施阶段 MUST 对 Web 与 Electron 的所有可见按钮做一次用途清单。无法映射到已批准用户故事、风险控制、恢复动作或长期维护入口的控件 MUST 删除，不得仅因测试曾使用就保留在正式界面。

### FR-006：开发者模式

Connector 结构检查、值解析检查、只读诊断报告和其他维护工具 SHOULD 保留，但 MUST 只在显式开发者模式中可见。

开发者模式 MUST 默认关闭，只能通过 Electron 启动参数 `--developer-mode` 为当前进程启用；正式设置页、普通导航和首次引导中 MUST 不存在启用开关。开发者模式 MUST 不跨重启持久化，MUST 有持续可见的“开发者模式”标识，并且不得扩大任何写动作、Cookie、凭证或未公开接口权限。

### FR-007：保留必要用户动作

统一后的正式界面 MUST 保留下列真实用户能力，并根据使用阶段合理放置：

- 桌面服务自动连接状态及失败后的恢复操作；
- 打开/返回 BOSS 工作区；
- 登录、验证码和风控时由用户接管；
- 退出并清除 BOSS Session；
- 启用或停用 Connector；
- 紧急停止全部自动化；
- Windows 登录后启动设置；
- 后端不可用时的重试和可理解故障说明。

### FR-008：首次使用引导

首次启动或连接尚未完成时，界面 MUST 使用分步引导代替散落的输入框和按钮。引导至少 MUST 覆盖业务核心可用性、桌面服务自动连接、BOSS 登录和自动化风险确认，并 MUST 允许用户安全退出或稍后继续。

已完成的步骤 MUST 持久化为可验证状态；不得仅依赖前端临时标记伪装完成。

普通用户 MUST 不需要创建、复制或输入配对码。Electron 在启动并确认本项目 Backend 可用后，MUST 由主进程自动建立仅限本机的认证连接。连接凭证 MUST 短期、可轮换、限定于回环地址，并且只由可信主进程持有；JobPilot Vue 渲染层、BOSS WebContents、页面脚本、URL、日志和错误信息均不得获得凭证原文。

自动连接失败时，正式界面 MUST 使用“桌面服务连接失败”等用户可理解的状态和恢复动作，不得暴露“控制平面”“Token”“Pairing”等内部实现术语。恢复流程 MAY 自动重新引导短期凭证，但不得要求普通用户手工复制密钥。

### FR-009：失败与恢复

当 Docker、Backend、认证或 Connector 不可用时，Electron MUST 保持可打开，并展示具体失败阶段、可执行恢复动作和必要诊断入口。服务不可用时 MUST 停止领取新的外部动作，不得以界面缓存显示“可运行”。

### FR-010：兼容现有数据和安全边界

升级后的桌面入口 MUST 继续使用现有 PostgreSQL 数据、自动化设置、BOSS Session 和加密沟通记录；不得要求用户为了界面统一重新创建业务数据。

现有 Session 是否可直接迁移 MUST 由 Technical Plan 验证；若无法安全迁移，产品 MUST 明确提示重新登录，而不是静默丢失或复制凭证。

### FR-011：桌面与后台生命周期

用户关闭 Electron 主窗口时，应用 MUST 隐藏主窗口并继续在 Windows 系统托盘运行；计划任务、通知、Backend 连接和已启用的受控自动化继续按既有规则工作。首次发生该行为时 SHOULD 明确提示“JobPilot 正在后台运行”，避免用户误以为应用已经退出。

托盘 MUST 提供“打开 JobPilot”“打开/返回 BOSS 工作区”“紧急停止”和“退出 JobPilot”等明确动作。“退出 JobPilot” MUST 是结束整个产品运行的唯一普通入口，并按以下顺序执行：

1. 停止领取新的外部动作和计划任务；
2. 对正在执行的外部动作按 Spec 002 结果协议安全收口，不得因退出自动重试或重复提交；
3. 关闭 BOSS 子窗口并撤销本次 Electron 主进程持有的 Backend 认证连接；
4. 停止且仅停止 JobPilot 自有 Docker Compose 服务；
5. 保留 PostgreSQL 命名 Volume、BOSS 专用 Session 和用户配置，不执行 `down -v`、清除 Session 或数据删除。

若存在无法立即安全收口的外部动作，应用 MUST 告知用户当前阶段并等待其进入成功、失败或 `unknown`；不得通过强制退出把未确认动作标记为成功。Windows 注销、关机或进程异常终止后的恢复仍 MUST 遵守既有幂等和遗留任务恢复规则。

## 非功能需求

### NFR-001：安全隔离

JobPilot 本地产品界面与 BOSS 页面 MUST 保持独立 WebContents、安全配置和权限边界。BOSS 内容 MUST 继续启用沙箱、关闭 Node Integration，并且不得获得业务核心或文件系统的通用访问能力。

### NFR-002：单一事实来源

Backend/PostgreSQL MUST 继续作为业务状态事实来源。Electron 渲染层不得复制一套可能漂移的业务状态机。

### NFR-003：可诊断性

正式界面 MUST 提供面向用户的错误摘要和恢复动作；开发者模式 MAY 提供脱敏错误代码和诊断报告。两者均不得记录真实消息、JD、联系方式、Cookie、Token 或账号凭证。

### NFR-004：可测试性

自动化测试 MUST 覆盖正式模式和开发者模式的可见性边界，且不得依赖正式界面中存在测试按钮。真实 BOSS 写动作不得进入普通回归测试。

### NFR-005：发布兼容性

本 Spec 的首个交付平台仍为 Windows 11 x64。现有 Docker 数据卷和已实现 API 契约 SHOULD 尽量保持兼容；任何不兼容变更 MUST 在 Technical Plan 中列出迁移和回滚方案。

## 验收标准

### AC-001：单入口访问完整产品

- Given：业务核心可用且用户启动正式版 JobPilot Electron；
- When：主窗口完成加载；
- Then：用户可在 Electron 内访问全部正式 Vue 页面，过程中不打开外部浏览器，也不需要点击“打开 JobPilot Web”。

### AC-002：正式界面无测试按钮

- Given：应用以正式模式启动；
- When：用户遍历主导航、自动化设置和 BOSS 工作区入口；
- Then：界面中不存在只读诊断、结构检查、值解析检查、手动同步或测试报告路径控件。

### AC-003：开发者诊断隔离

- Given：应用未启用开发者模式；
- When：用户检查所有正式页面和菜单；
- Then：诊断控件不可见且不可通过普通导航访问；
- Given：维护者通过批准的本地方式启用开发者模式；
- When：打开诊断入口；
- Then：只读诊断能力可用，并显示持续可见的开发者模式标识，所有写动作权限保持不变。

### AC-004：正常流程不依赖手动同步

- Given：用户已完成首次引导、BOSS 已登录且 Connector 可运行；
- When：系统执行一次合成的搜索 → 详情 → 沟通弹窗流程；
- Then：岗位和会话状态按既有契约同步，用户未操作检查或同步按钮。

### AC-005：安全边界未弱化

- Given：JobPilot 主界面与 BOSS 工作区均已打开；
- When：独立检查两个渲染上下文的 Session、沙箱、Node Integration、Preload 和导航限制；
- Then：BOSS 页面无法调用 JobPilot 业务 IPC、文件系统或通用网络代理，JobPilot 页面无法读取 BOSS Cookie 或 Storage。

### AC-006：后端不可用时可恢复

- Given：Docker 未启动或 Backend 不可达；
- When：用户启动 Electron；
- Then：主窗口保持可用，明确显示失败阶段和恢复动作，且 Connector 不领取新动作；
- When：业务核心恢复并由用户或既定策略重试；
- Then：界面进入可用状态，不需要重启整个应用。

### AC-007：首次使用引导

- Given：全新安装且尚未完成连接和 BOSS 登录；
- When：用户启动 Electron；
- Then：界面按顺序引导业务核心、Companion、风险确认和 BOSS 登录，不展示相互竞争的测试入口；
- When：用户中途退出后再次启动；
- Then：已完成步骤根据真实持久状态恢复，未完成步骤继续等待。

### AC-008：现有用户升级

- Given：用户已有 Spec 002 数据库、配置和加密沟通记录；
- When：升级到本 Spec 候选并启动；
- Then：既有业务数据继续可见；若 BOSS Session 无法安全复用，界面明确要求重新登录且不复制或泄露凭证。

### AC-009：按钮用途审计

- Given：实施候选已完成；
- When：验收方审查 Web 与 Electron 所有可见按钮；
- Then：每个按钮均能映射到本 Spec、既有已批准需求或明确的风险/恢复能力，且不存在仅供测试夹具驱动的正式控件。

### AC-010：关闭、托盘与显式退出

- Given：JobPilot 主窗口已打开且业务核心可用；
- When：用户点击主窗口关闭按钮；
- Then：主窗口隐藏、托盘入口仍可用、计划任务与受控自动化状态不被重置，JobPilot 容器继续运行；
- When：用户从托盘点击“退出 JobPilot”且没有未收口外部动作；
- Then：系统停止领取动作、关闭 Electron 窗口、撤销本次认证连接并停止且仅停止 JobPilot 自有容器；
- And：PostgreSQL Volume、业务数据、用户配置和 BOSS Session 均被保留。

## 边界与失败场景

- Electron 能启动但 Docker Desktop 未安装、未运行或 Compose 启动失败；
- Backend 启动较慢、迁移失败或健康检查超时；
- Web 静态页面可加载但 API 不可用，界面不得误报整体就绪；
- Companion 凭证过期、首次连接未完成或 Backend 重建后需要重新连接；
- BOSS 未登录、出现验证码/风控、页面结构变化或用户主动接管；
- 开发者模式被误启用时必须清楚标识，关闭后诊断控件立即退出普通导航；
- 主界面刷新、Electron 重启或 Docker 重启不得造成外部动作重复领取；
- 统一窗口不得让 BOSS 页面覆盖、导航或注入 JobPilot 本地产品界面。
- 用户在外部动作执行中请求退出，必须先按结果协议收口或进入 `unknown`，不得重复提交；
- Windows 强制关机或 Electron 崩溃时，下次启动必须恢复遗留状态且不得把“进程消失”解释为外部动作成功。

## 开放问题

- [x] Q-001：采用自动启动。Electron 启动时自动检测并启动本项目 Docker Compose；失败时保持界面可用并提供恢复操作。（用户于 2026-08-28 选择 A）
- [x] Q-002：JobPilot Vue 界面承载于 Electron 主窗口；BOSS 使用同一应用管理但保持独立安全边界的子窗口。（用户于 2026-08-28 选择 A）
- [x] Q-003：正式界面完全移除外部 Web 入口；浏览器访问仅保留给开发、故障恢复和自动化测试。（用户于 2026-08-28 选择 A）
- [x] Q-004：取消用户可见的配对步骤，由 Electron 主进程与 Backend 自动建立短期、仅限本机的认证连接；失败时提供不暴露内部术语的恢复流程。（用户于 2026-08-28 确认）
- [x] Q-005：仅通过 Electron 启动参数 `--developer-mode` 启用，当次运行有效；正式设置页不提供开关。（用户于 2026-08-28 选择 A）
- [x] Q-006：关闭主窗口进入托盘并继续运行；托盘“退出 JobPilot”安全停止自动化和本项目 Compose 服务，保留数据库 Volume、配置及 BOSS Session。（用户于 2026-08-28 选择 A）

## 批准记录

- 批准人：用户；
- 批准日期：2026-08-28；
- 批准范围：Spec 003 全部功能需求、非功能需求、验收标准及 Q-001～Q-006 的已确认选择；
- 备注：用户于 2026-08-28 明确回复“批准”。Spec 可以进入 Technical Plan，行为范围变更仍需先回到 Spec 并重新确认。

## 实施要点与维护入口

- 源码开发运行 `npm start` 时，如果根目录缺少 `.env`，从 `.env.example` 创建仅当前用户可读写的副本。已有配置直接复用，通过校验后启动 Electron Forge。

- Electron 管理主窗口、独立 BOSS Session、认证、托盘和自有服务。启动先核对服务身份与端口，再显示产品；失败提供恢复动作。
- Preload 仅提供受控桥接，IPC核对可信主窗口和来源；开发者模式只在当次启动开放只读诊断。退出先停止新动作、收口在途动作、撤销连接，再关闭自有服务，保留数据和Session。
- 下列入口针对本规格的历史 Windows/Docker 运行方式；当前独立桌面见 Spec006。

| 用途 | 命令 |
| --- | --- |
| 环境预检 | `pwsh -NoProfile -File scripts/preflight-spec003.ps1 -Role implementation -ProjectName jobpilot-spec003-impl` |
| 定向检查 | `pwsh -NoProfile -File scripts/test-spec003.ps1 -Gate runtime`；同入口支持`auth`、`ui`、`lifecycle`，认证检查带隔离`-ProjectName` |
| 相关组件/构建 | `scripts/test-spec003.ps1 -Gate components`或`-Gate contract-build`，带隔离`-ProjectName` |
| 安装包流程 | `pwsh -NoProfile -File scripts/accept-spec003.ps1 -ProjectName jobpilot-spec003-acceptance -CandidatePath <absolute-path>` |

按改动风险选择检查，不把此表当作每次必跑清单。

## 交付结果

2026-08-30 最终 **PASS**，AC-001～010覆盖主入口、开发者模式、隔离、端口冲突恢复、首次引导、旧数据/密钥升级、托盘与安全退出。Windows 11 x64安装包的7次启动、11个合成场景通过；合成写入3次，真实BOSS写入0。错误密钥失败关闭，正确密钥升级保留旧数据。

2026-11-19 源码启动预检独立验收 **PASS**（S1）。在隔离目录并发执行六次预检，生成的 `.env` 与模板逐字节一致，权限为 `0600`。再次启动复用自定义配置，无效配置原样保留并报错，验收模式跳过创建。

前序独立验收提供缺陷与有效证据；用户随后明确授权协调者直接修复简单验收脚本，最终固定组合由协调者执行规范端到端入口。这一角色例外保留，不能将最后运行称为新的独立验收。Windows 包未签名。
