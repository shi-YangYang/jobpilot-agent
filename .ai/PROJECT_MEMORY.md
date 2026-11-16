# JobPilot-Agent 项目记忆

> Codex/GPT、OpenCode/DeepSeek 和维护者共享的仓库级长期上下文。只记录稳定事实，不保存聊天流水、模型推理或敏感数据。

| 字段 | 当前值 |
| --- | --- |
| 最后更新 | 2026-11-16 |
| 项目阶段 | V0.3 已交付；Spec 004 目录重组已完成 |
| 代码状态 | Spec 001～004 均已实现；Spec 004 独立验收 PASS，源码已迁入 apps/；具体提交状态以 Git 为准 |
| Git 仓库 | `origin = git@github.com:shi-YangYang/jobpilot-agent.git`，默认分支 `main` |
| 当前 Spec | `/specs/spec-004-repository-layout/spec.md`（Implemented） |
| 当前任务 | Spec 004 已完成目录、配置与 README 迁移并独立验收 PASS；构建、契约、桌面路径和关键 Web 流程通过；本轮未实跑 Windows、PowerShell 或 CI runner |
| 当前协调运行时 | Codex 下的 GPT |
| 备用协调运行时 | OpenCode 下的 DeepSeek |

## 已完成状态

- Spec 001 岗位评估 MVP 已完成实施、返工和独立验收，第 5 轮验收为 `PASS`；
- 通用 OpenAI-compatible Provider 已支持能力感知的 JSON Schema、JSON Object 和提示词降级，并以 Pydantic 作为统一结构化输出门禁；
- Spec 002 已实现 Docker 业务核心、Vue 产品界面、Windows Electron Companion、BOSS Connector、Pipeline、项目内日历、通知、加密沟通、审批、跟进和紧急停止；
- Spec 002 最终独立验收于 2026-08-26 签发 `PASS`：Backend、Frontend、Companion G1/G2，Contract/Build G3，packaged Electron G4，真实只读 G5 和单动作真实 G6 均有有效证据；
- Spec 003 于 2026-08-30 完成统一桌面入口、Docker 核心自动管理、BOSS 独立窗口、开发者模式隔离、首次引导、托盘生命周期和旧数据升级；最终 packaged G4 以合成数据完成 7 次 Electron 启动和 11 个场景，真实 BOSS 写入为 0；
- Spec 002 最终 G4 墙钟 71.99s；Spec 003 最终固定组合 G4 完整入口墙钟 150.82s、7 次 packaged 启动与 11 个合成场景。Spec 003 最终由协调 Agent 按用户批准的简单 harness 修复例外执行；两者均未在最终回归中新增真实 BOSS 写入；
- Windows package 仍为 unsigned；正式公开分发前需要代码签名决策和新的发布候选验收；
- 2026-08-26 已将 Spec 002 的 49 份中间交接、返工和真实验证 Markdown 合并进最终实施/验收记录，并清理约 2.14 GiB 工作区可再生产物、四个未使用的 Spec 002 验收镜像以及约 454.5 MiB Docker 依赖缓存卷；`.env`、固定 Node 工具链、备份、PostgreSQL 数据卷和主项目镜像均保留；
- GitHub 远程已经配置，项目采用 MIT License。

- 2026-11-16 整理已有 Spec：三个目录均保留规格、计划、最终实施报告和验收记录；Spec 001 的 10 份旧交接/返工文档已合并，保留第 5 轮独立 PASS、后续 Provider 用户确认及单次真实 Smoke，30 样本 P95 仍未执行；Spec 003 的旧待验收表述已收口。本次仅文档整理，未重跑历史验收。

- 2026-11-16 完成 Spec 004：backend/frontend/companion 迁入 apps/api、apps/web、apps/desktop；锁文件、契约、服务/数据卷及 Session 身份不变。独立验收 PASS，关键 Web 流程使用隔离生产栈和本机 Chromium；平台限制见本轮验收。

## 稳定产品与工程边界

| 范围 | 稳定结论 |
| --- | --- |
| SDD | 行为变化必须经过 Draft Spec → 用户批准 → Plan → 实施 → 独立验收；中间 Agent 不给自己的实现签发 PASS |
| 产品架构 | 本地单用户 Vue + FastAPI + PostgreSQL Docker 核心；Electron Companion 负责 Windows 可见浏览器、调度和系统通知 |
| 源码布局 | Spec 004 将 API、Web、Electron 源码统一到 `apps/api/`、`apps/web/`、`apps/desktop/`；根 Compose/scripts/tests/e2e 保留，历史 Spec 的旧路径按 Spec 004 映射阅读 |
| 产品 Agent | 使用单一 LangGraph Workflow，不采用产品内 Multi-Agent |
| 外部动作 | 规则内自动执行、规则外确认；薪资、面试、Offer、拒绝和个人资料始终需要用户确认 |
| 首联顺序 | 搜索 → 岗位详情 → 详情内“立即沟通/继续沟通”弹窗 → 单次发送；回复和跟进才进入既有聊天 |
| 发送结果 | 只允许一种提交方式和一次提交；成功需新稳定平台对象、编辑区清空并重开后持久可见；`unknown` 停止且不重试 |
| 真实验收 | G5 是真实三页只读且写动作 0；G6 是用户精确授权的单岗位单消息 Smoke，不得为回归测试重复发送 |
| 数据安全 | 消息正文应用层 AES-GCM 加密；禁止把 API Key、Cookie、真实正文、联系方式、简历或 userData 写入仓库、日志或 package |
| 测试隔离 | Backend 破坏性测试必须带隔离 Compose project 标记；dev/runtime 镜像使用不同显式 tag；主数据库不得作为测试数据库 |
| Connector | 生产适配不依赖 Fixture 专用属性；Origin、路径、结构、身份或结果不确定时进入 `incompatible`/失败关闭 |
| 发布 | Windows 11 x64 是 Spec 002 交付平台；当前安装包未签名，macOS/Linux 不在本 Spec 承诺内 |
| 简单返工 | 用户已明确：不改变产品行为的简单测试/harness/文档缺陷由协调 Agent 直接修复和风险驱动验证，不再创建子 Agent；产品行为或安全边界变化仍遵循完整 SDD |

## 事实来源

- 当前已完成任务：`/specs/spec-004-repository-layout/spec.md`，实施和独立验收见同目录 `implementation-report.md`、`acceptance.md`；已交付桌面需求：`/specs/spec-003-unified-desktop-experience/spec.md`；
- 已实现自动化边界：`/specs/spec-002-controlled-recruiting-automation/spec.md`；
- 已交付桌面技术计划与验证入口：`/specs/spec-003-unified-desktop-experience/plan.md`；Spec 004 计划见 `/specs/spec-004-repository-layout/plan.md`；
- 已交付桌面实现与验收：`/specs/spec-003-unified-desktop-experience/implementation-report.md`、`acceptance.md`；
- Spec 002 技术计划：`/specs/spec-002-controlled-recruiting-automation/plan.md`；
- 最终实现摘要：`/specs/spec-002-controlled-recruiting-automation/implementation-report.md`；
- 最终独立验收、逐项映射和压缩返工历史：`/specs/spec-002-controlled-recruiting-automation/acceptance.md`；
- 长期决策：`/.ai/decisions/DEC-001`～`DEC-018` 和 `/.ai/decisions/README.md`；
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
- 详细代码历史由 Git 承担，当前事实由 Spec、Plan、最终实施报告和最终验收记录承担。
