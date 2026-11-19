# Spec 索引

每个功能目录只保留一个 `spec.md`，包含需求、用户批准、必要的实施要点和最终交付结果。Spec 001～011 均已完成；以下 PASS 均为历史结论，只覆盖当时的候选与验证范围。

| Spec | 能力 | 交付证据 |
| --- | --- | --- |
| [001 岗位评估 MVP](spec-001-job-evaluation-mvp/spec.md) | 画像、JD 分析、证据评分、跟踪、修正与面试准备 | 2026-08-21 第 5 轮独立 PASS；后续 Provider 修复有用户确认及单次真实 Smoke，30 样本模型 P95 未执行 |
| [002 受控求职自动化](spec-002-controlled-recruiting-automation/spec.md) | BOSS Connector、规则授权、沟通审批、Pipeline、日历与通知 | 2026-08-26 独立 PASS；包含历史只读验证和经单次授权的真实发送 |
| [003 统一桌面体验](spec-003-unified-desktop-experience/spec.md) | Electron 单入口、Docker 自动管理、引导、托盘与安全退出 | 2026-08-30 最终 PASS；7 次启动、11 个合成场景；执行角色及授权例外见正文 |
| [004 应用目录重组](spec-004-repository-layout/spec.md) | 迁移到 apps/api、apps/web、apps/desktop，并同步构建与文档 | 2026-11-16 独立 PASS；Windows、PowerShell 和 CI runner 未实跑 |
| [005 产品瘦身](spec-005-product-simplification/spec.md) | 统一 Web/桌面、静默启动、四阶段投递与任务导向页面 | 2026-11-17 独立 PASS；停止恢复、原生附件、两端布局及本机 arm64 DMG 通过 |
| [006 独立桌面](spec-006-standalone-desktop/spec.md) | 内置 Python/FastAPI、SQLite 和网页，安装及启动无需 Docker | 2026-11-17 Mac arm64 独立 PASS；正式本机已迁移并启动，精简后的 DMG 已交付；Windows 后续 |
| [007 目标驱动 Agent](spec-007-goal-driven-agent/spec.md) | LangGraph 动态决策、目标与反馈、受控搜索评估、暂停恢复、桌面模型设置 | 2026-11-17 独立 PASS，Mac App/DMG已更新；本机模型桩通过，DeepSeek真实调用待用户配置 |
| [008 设置导航与模型配置](spec-008-settings-navigation/spec.md) | 设置子菜单与独立页面、获取模型列表、极简配置 | 2026-11-17 独立 PASS；四页导航与模型获取/测试/保存、1440/390px布局通过，Mac App/DMG已更新 |
| [009 独立求职聊天](spec-009-agent-chat/spec.md) | 会话历史、多轮Agent对话、加号功能与自然语言双入口 | 2026-11-18 交付；聊天完整流程、重启、安全边界及宽窄布局独立PASS，Mac App/DMG已更新 |
| [010 移除自动化数据主密钥](spec-010-remove-automation-master-key/spec.md) | 本地业务直接存储，首次升级清除旧密文 | 2026-11-19 双数据库升级、桌面鉴权与隔离聊天独立 PASS，本机开发版及 Mac 包已更新 |
| [011 按指令直接找岗](spec-011-remove-risk-acknowledgement/spec.md) | 移除通用风险知悉和二次启动，按需搜索和分析 | 交付与独立验收见当前 Spec |

Spec 003 扩展 Spec 002 的桌面入口、自动连接与生命周期；Spec 001/002 中的旧 Web/控制页与配对流程应结合 Spec 003 阅读。已有授权、安全及证据边界继续有效，不能用旧计划恢复已移除的正式入口。

Spec 005 取代旧导航、常驻技术状态和首次四步引导，采用五个主入口与四阶段投递；原授权、安全及证据边界保留。

Spec 006 取代正式桌面的 Docker/PostgreSQL 依赖；独立桌面使用 SQLite，旧 PostgreSQL 仅保留开发、既有 CI 和迁移用途。Mac 本机验证不代表其他平台、签名、公证或公开发布已经完成。

Spec 008 将设置拆为四个子页面，以服务返回的模型列表取代 Spec 007 的 DeepSeek 预设按钮；原目标 Agent、授权和模型配置安全边界继续有效。

Spec 009 将目标入口从岗位页移至独立“聊天”，采用六项主导航；新增会话与消息历史，加号功能和自然语言共用原Agent。原授权、预算、停止及模型配置边界继续有效。

Spec 011 取代 Spec 002、003、007、009 中的通用风险知悉与找岗前计划确认流程。找岗和岗位分析由用户分别发起。

## 文件约定

- 每个功能目录在所有阶段都只维护一个 `spec.md`。不生成独立的 plan、report、acceptance、handoff、rework 等过程文件，也不将这些文档搬到别的目录继续累积。
- 批准后补充简短的“实施要点”；完成后更新“交付结果”，保留结论、关键证据和限制，不追加逐轮日志。
- 交接、实施和验收反馈通过 Agent 消息传递；中断前将当前状态、未解决问题和有效证据索引写回 Spec。原始日志、截图和机器可读账本保留在既有证据位置，历史过程由 Git 和会话记录追溯。

## 新 Spec 与状态

目录使用 `spec-NNN-short-name/`，编号递增且不复用；Draft 阶段不预写实施或验收结果。模板见 [_template/spec.md](_template/spec.md)。

状态依次为 `Draft → Approved → In Implementation → In Acceptance → Implemented`，被新规格替代时才标记 `Superseded`。只有用户可以批准 Draft；FAIL 返回返工，BLOCKED 说明外部依赖，不冒充完成。文档维护和简单问题按根 [AGENTS.md](../AGENTS.md) 的例外及风险规则执行。

详细流程见 [SDD 生命周期](../.ai/workflows/spec-lifecycle.md)。文件合并不改变批准和独立验收职责，不因整理文档重新验收或改写批准范围。
