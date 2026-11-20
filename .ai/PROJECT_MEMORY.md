# JobPilot-Agent 项目记忆

> Codex/GPT、OpenCode/DeepSeek 和维护者共享的仓库级长期上下文。只记录稳定事实，不保存聊天流水、模型推理或敏感数据。

| 字段 | 当前值 |
| --- | --- |
| 最后更新 | 2026-11-20 |
| 项目阶段 | Mac 独立桌面、目标 Agent、设置导航与独立聊天已交付 |
| 代码状态 | Spec 001～011 均已实现。Spec 011 独立验收通过，本机 App/DMG 已更新。Git 状态以当前工作区为准。 |
| Git 仓库 | `origin = git@github.com:shi-YangYang/jobpilot-agent.git`，默认分支 `main` |
| 当前 Spec | [Spec 011 按指令直接找岗](../specs/spec-011-remove-risk-acknowledgement/spec.md) |
| 当前任务 | 用户确认只保留真实无头浏览器：登录与验证使用可见 BOSS 专用窗口，关闭后由独立 Chromium/Chrome headless 进程只读搜索并渲染完整 JD；纯协议实现、请求模板捕获与回退路径已删除。每次最多读取 15 个岗位，详情间隔至少 4 秒，搜索任务领取间隔至少 45 秒，单任务串行且失败不自动重试。2026-11-20 真实站连续验证后出现 BOSS `code=32` 访问限制，页面提示当日 19:13 前勿频繁刷新；已关闭窗口并停止访问。用户要求本轮不再运行测试或真实站验证，App/DMG 未更新。CI/CD 已调整为 Windows 源码检查、macOS arm64 独立 DMG 构建审计及版本标签容器发布门禁；流水线不公开发布 DMG。 |
| 当前协调运行时 | Codex 下的 GPT |
| 备用协调运行时 | OpenCode 下的 DeepSeek |

## 当前无头搜岗证据

- 实际 Chromium + 回环合成站/API：关闭 BOSS 窗口时原入口不领取任务；新入口领取一次，读取当次 2 条列表及 2 份渲染完整 JD，发送为 0；同词再次搜索使用新响应。初始验证码/风控阻断后续搜索，截断正文不发布。6 项相关检查、返工定向检查及独立复验通过。随后真实 FastAPI/文件 SQLite 链路通过：聊天 API 创建任务，主入口调用无头读取，岗位及完整 JD 入库各 2 条，SQLite 独立查询一致，发送 0；此证据不代表真实 BOSS 已验收。实际 Electron 主入口、专用 Session、真实关窗及自然轮询也已验证：窗口 1→0，关窗后仍取得 2 份完整 JD 并入库；默认 Session 无合成 Cookie，轮换 Cookie 仅写回专用 Session。程序退出且后端凭据已撤销；Playwright 退出包装出现对象已销毁异常，保留退出码 1，不伪写为整条 harness 通过。
- 代码入口：`apps/desktop/src/headless-search.ts`、`apps/desktop/src/connectors/boss/headless-browser.ts`；浏览器复用本机 Chrome/Edge 或已安装的匹配 Chromium，不回退有头窗口或纯协议。观察到登录、验证码、风控、访问限制或浏览器基础设施失败时直接停止。
- 原始本地证据：`/private/tmp/jobpilot-search-stop.aOilz0jg/headless/`；既有合成与独立复验证据只覆盖调整前候选。最新的协议删除与节奏收敛按用户要求未运行测试或真实站验证，不以旧证据替代。当前仅本地提交，不推送。

## 已完成状态

- 2026-11-19 [Spec 010](../specs/spec-010-remove-automation-master-key/spec.md) 取消业务主密钥，本机两套业务库均已按 [DEC-020](decisions/DEC-020-local-record-storage.md) 升级。在根目录执行 `npm start` 已实测可打开开发版聊天页。

- 2026-11-18 完成Spec009：目标面板移入独立聊天，会话与加号四功能共用LangGraph Agent。完整聊天G4与最终独立布局通过，遗忘条件、只读意图和会话草稿边界已闭环；实际本机菜单可见。升级前私有备份为 `~/Library/Application Support/JobPilot Companion/backups/spec009-20261117T155824Z/runtime-before`，配置字节保持，正式包更新，10个临时二进制目录清理。当前演示模式，真实模型/BOSS写入0；未commit/push。

- Spec 001 岗位评估 MVP 已完成实施、返工和独立验收，第 5 轮验收为 `PASS`；
- 通用 OpenAI-compatible Provider 已支持能力感知的 JSON Schema、JSON Object 和提示词降级，并以 Pydantic 作为统一结构化输出门禁；
- Spec 002 已实现 Docker 业务核心、Vue 产品界面、Windows Electron Companion、BOSS Connector、Pipeline、项目内日历、通知、加密沟通、审批、跟进和紧急停止；
- Spec 002 最终独立验收于 2026-08-26 签发 `PASS`：Backend、Frontend、Companion G1/G2，Contract/Build G3，packaged Electron G4，真实只读 G5 和单动作真实 G6 均有有效证据；
- Spec 003 于 2026-08-30 完成统一桌面入口、Docker 核心自动管理、BOSS 独立窗口、开发者模式隔离、首次引导、托盘生命周期和旧数据升级；最终 packaged G4 以合成数据完成 7 次 Electron 启动和 11 个场景，真实 BOSS 写入为 0；
- Spec 002 最终 G4 墙钟 71.99s；Spec 003 最终固定组合 G4 完整入口墙钟 150.82s、7 次 packaged 启动与 11 个合成场景。Spec 003 最终由协调 Agent 按用户批准的简单 harness 修复例外执行；两者均未在最终回归中新增真实 BOSS 写入；
- Windows package 仍为 unsigned；正式公开分发前需要代码签名决策和新的发布候选验收；
- 2026-08-26 已将 Spec 002 的 49 份中间交接、返工和真实验证 Markdown 合并进最终实施/验收记录，并清理约 2.14 GiB 工作区可再生产物、四个未使用的 Spec 002 验收镜像以及约 454.5 MiB Docker 依赖缓存卷；`.env`、固定 Node 工具链、备份、PostgreSQL 数据卷和主项目镜像均保留；
- GitHub 远程已经配置，项目采用 MIT License。

- 2026-11-17 按用户最新要求将 Spec 001～006 统一为每个功能目录一个 `spec.md`，保留已批准需求、关键实施要点、最终结果和限制；不再生成独立 Plan、报告、验收或交接文件。Spec 001 的第 5 轮独立 PASS、后续 Provider 用户确认与单次真实 Smoke 保留，30 样本 P95 仍未执行。仅整理文档，未重跑历史验收。

- 2026-11-16 完成 Spec 004：backend/frontend/companion 迁入 apps/api、apps/web、apps/desktop；锁文件、契约、服务/数据卷及 Session 身份不变。独立验收 PASS，关键 Web 流程使用隔离生产栈和本机 Chromium；平台限制见本轮验收。

- 2026-11-16 按用户后续要求完成界面统一与 macOS arm64 本机预览 DMG，均独立验收 PASS。真实打包应用已启动至新版产品界面；本机候选依赖独立本地 Docker 镜像，不作为可直接跨机器安装的公开发行版。原 Windows 交付边界及真实 BOSS 验收结论不因此扩大；记录见 `/.ai/ui-redesign.md`。

- 2026-11-17 完成 Spec 005：五入口、四投递阶段、后台启动、任务导向页面、按需助手及原生附件逐次确认。独立实际packaged验收通过，停止/unknown恢复闭环修复；正式8080与arm64 DMG已更新，未进行新的真实BOSS写入或公开签名分发。

- 2026-11-17 完成 Spec 006：Electron内置Python/FastAPI与Vue，SQLite业务/检查点持久化；独立PASS覆盖源码外隔离运行、合成消息→待确认日程、生命周期和迁移边界，真实发送0。修复FakeProvider空地点和同频消息轮询饥饿。正式PG已备份、导入并切换，首页可见且原密钥/配置/Session保持；助手暂停。备份位于`~/Library/Application Support/JobPilot Companion/backups/spec006-20261117T010727Z`，旧runtime存于其中`runtime-before`，旧PG卷`jobpilot_postgres_data`保留。回滚安装包后来按用户明确要求删除，迁移备份仍保留。旧三个正式容器及空网络已删除，原历史11个测试容器/4个空网络也已清理；未删用户数据或其他项目资源。Mac未签名/公证，Windows独立版后续。

- Spec 006 打包修复已独立 PASS，当时交付 DMG 159.36MB、App 368.72MB。按用户要求删除18份临时/回滚App、5个旧或重复安装包及二进制中间产物，约12.74GB；仅保留 `apps/desktop/out/` 的当前 App/DMG。数据、备份、原始验证证据和工具链保留，详情见 Spec 006 交付结果。

## 稳定产品与工程边界

| 范围 | 稳定结论 |
| --- | --- |
| SDD | 行为变化必须经过 Draft Spec → 用户批准 → Plan → 实施 → 独立验收；中间 Agent 不给自己的实现签发 PASS |
| Spec 文档 | 每个功能目录仅一个 spec.md；Plan 与交付结论在文内更新，过程反馈走消息，不生成独立过程文档或逐轮日志 |
| 产品架构 | 本地单用户 Electron + 内置 Vue/Python/FastAPI + SQLite；业务与持久检查点独立文件，桌面负责可见浏览器、调度和通知；Docker/PostgreSQL仅开发、既有CI和旧数据迁移 |
| 源码布局 | Spec 004 将 API、Web、Electron 源码统一到 `apps/api/`、`apps/web/`、`apps/desktop/`；根 Compose/scripts/tests/e2e 保留，历史 Spec 的旧路径按 Spec 004 映射阅读 |
| 产品 Agent | Spec007使用一个LangGraph主Agent动态选择受控工具；Spec009通过独立聊天及加号/自然语言双入口接入，原评估工作流作为工具保留；不采用Deep Agents或产品内Multi-Agent |
| 外部动作 | 规则内自动执行、规则外确认；薪资、面试、Offer、拒绝和个人资料始终需要用户确认 |
| 首联顺序 | 搜索 → 岗位详情 → 详情内“立即沟通/继续沟通”弹窗 → 单次发送；回复和跟进才进入既有聊天 |
| 发送结果 | 只允许一种提交方式和一次提交；成功需新稳定平台对象、编辑区清空并重开后持久可见；`unknown` 停止且不重试 |
| 真实验收 | G5 是真实三页只读且写动作 0；G6 是用户精确授权的单岗位单消息 Smoke，不得为回归测试重复发送 |
| 数据安全 | 本地业务记录按 [DEC-020](decisions/DEC-020-local-record-storage.md) 直接存储。禁止把 API Key、Cookie、真实正文、联系方式、简历或 userData 写入仓库、日志或安装包 |
| 测试隔离 | SQLite使用隔离真实文件目录，PostgreSQL使用隔离Compose project/Volume；dev/runtime镜像使用不同tag；主数据库不得作为测试数据库，两种方言的证据不能互相替代 |
| Connector | 生产适配不依赖 Fixture 专用属性；Origin、路径、结构、身份或结果不确定时进入 `incompatible`/失败关闭 |
| 发布 | Spec 006先交付Mac arm64独立版，Windows独立版后续；旧Windows Docker版证据保留，不覆盖新版。未签名、公证、自动更新或公开发布 |
| 简单返工 | 用户已明确：不改变产品行为的简单测试/harness/文档缺陷由协调 Agent 直接修复和风险驱动验证，不再创建子 Agent；产品行为或安全边界变化仍遵循完整 SDD |

## 事实来源

- 规格总入口：`/specs/README.md`；每个功能的需求、实施要点和交付结果均在对应 `spec.md`；
- 当前独立聊天：`/specs/spec-009-agent-chat/spec.md`；独立业务证据 `/tmp/jobpilot-spec006/spec009-acceptance2/`，最终布局及正式升级记录 `/tmp/jobpilot-spec006/spec009-responsive-acceptance/`；临时候选已清理，当前App/DMG仅保留在 `apps/desktop/out/`；
- 当前设置导航与模型列表：`/specs/spec-008-settings-navigation/spec.md`，独立验收与本机升级证据 `/tmp/jobpilot-spec006/spec008-acceptance/`；
- 目标Agent与模型配置基线：`/specs/spec-007-goal-driven-agent/spec.md`；独立验收证据 `/tmp/jobpilot-spec006/spec007-acceptance2/`。本机升级备份为 `~/Library/Application Support/JobPilot Companion/backups/spec007-20261117T065604Z/runtime-before`，旧配置、Session保持；临时App/DMG已清理；
- 独立桌面基线、构建与迁移结论：`/specs/spec-006-standalone-desktop/spec.md`，规范入口为 `scripts/spec006.py`；
- 当前产品交互：`/specs/spec-005-product-simplification/spec.md`；
- 岗位评估与受控自动化：`/specs/spec-001-job-evaluation-mvp/spec.md`、`/specs/spec-002-controlled-recruiting-automation/spec.md`；
- 旧 Docker 桌面与目录迁移：`/specs/spec-003-unified-desktop-experience/spec.md`、`/specs/spec-004-repository-layout/spec.md`；
- 长期决策：`/.ai/decisions/DEC-001`～`DEC-019` 和 `/.ai/decisions/README.md`；
- 跨功能边界：`/constitution/mission.md`、`roadmap.md`、`tech-stack.md`。

不得以对话记忆、已删除的中间报告或旧构建产物覆盖上述事实来源。

## 待用户决定

| ID | 问题 | 最晚决定时点 |
| --- | --- | --- |
| Q-002 | GitHub 仓库当前可见性及正式公开时点 | 对外发布前 |
| Q-003 | Windows 公开分发的代码签名证书与发布流程 | 首次公开安装包前 |

## Codex → OpenCode 交接约定

运行时从 Codex/GPT 切换到 OpenCode/DeepSeek 时：

1. 交出方更新本文件的当前状态和任务；
2. 接手方按 `/AGENTS.md`、宪章、本文件、当前 Spec 的顺序恢复；
3. 只读取当前任务需要的规范文件，不恢复已合并删除的中间交接文档；
4. 模型切换不改变角色、权限、已批准需求或验收门禁；
5. 外部消息、投递、账号和数据修改仍需用户授权。

## 记忆卫生

- 不写入 API Key、Cookie、访问令牌、账号、真实消息、简历、联系方式、薪资或面试隐私；
- 不保存临时猜测、逐步调试流水或已被后续候选替换的哈希账本；
- 详细代码历史由 Git 承担；当前需求、实施要点和交付结果集中在 Spec，临时过程由会话消息承载。
