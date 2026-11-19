# 决策记录

本目录保存会影响产品范围、架构、数据、安全、开发流程或后续实施的重要决定。

## 当前记录

| ID | 状态 | 主题 |
| --- | --- | --- |
| [DEC-001](DEC-001-local-container-runtime.md) | Accepted | 本地单用户与全容器运行形态 |
| [DEC-002](DEC-002-runtime-and-dependencies.md) | Accepted | 前后端运行时与依赖工具链 |
| [DEC-003](DEC-003-api-and-job-architecture.md) | Accepted | 模块化单体、API 契约与异步任务架构 |
| [DEC-004](DEC-004-llm-workflow-boundaries.md) | Accepted | LLM Provider、LangGraph 持久化与结构化输出边界 |
| [DEC-005](DEC-005-quality-testing-and-release.md) | Accepted | 工程质量、测试与容器发布门禁 |
| [DEC-006](DEC-006-direct-git-submission.md) | Accepted | 用户授权后的直接 Git 提交与推送 |
| [DEC-007](DEC-007-initial-user-scope.md) | Accepted | 首批用户覆盖软件工程与 AI 工程岗位 |
| [DEC-008](DEC-008-match-v0-1-baseline.md) | Accepted | 接受 match-v0.1 评分基线 |
| [DEC-009](DEC-009-structured-profile-input.md) | Accepted | V0.1 仅使用结构化画像表单 |
| [DEC-010](DEC-010-performance-baseline.md) | Accepted | Spec 001 分层性能基线 |
| [DEC-011](DEC-011-provider-selection-deferred-to-plan.md) | Accepted | 具体模型与预算延后到 Technical Plan |
| [DEC-012](DEC-012-evidence-driven-execution-efficiency.md) | Accepted | 使用证据失效边界优化 SDD 执行效率 |
| [DEC-013](DEC-013-invariant-driven-defect-closure.md) | Accepted | 使用不变量与对抗性矩阵闭环缺陷 |
| [DEC-014](DEC-014-controlled-recruiting-automation.md) | Accepted | 采用规则授权的受控求职自动化 |
| [DEC-015](DEC-015-electron-companion-runtime.md) | Accepted | 使用 Electron Companion 扩展本地 Docker 核心 |
| [DEC-016](DEC-016-boss-same-origin-readonly-api.md) | Accepted | 允许 BOSS 同源只读数据接口 |
| [DEC-017](DEC-017-unified-electron-desktop-shell.md) | Accepted | 使用 Electron 统一桌面入口并管理 Docker 业务核心 |
| [DEC-018](DEC-018-applications-directory-layout.md) | Accepted | 按应用职责统一源码目录 |
| [DEC-019](DEC-019-standalone-sqlite-desktop.md) | Accepted | 桌面内置 Python/FastAPI 并使用 SQLite，Mac 优先交付 |
| [DEC-020](DEC-020-local-record-storage.md) | Accepted | 本地业务记录直接存储，升级时清除旧加密记录 |
| [DEC-021](DEC-021-direct-job-requests.md) | Accepted | 聊天按用户指令直接找岗，岗位分析按需执行 |

## 何时创建

- 用户对存在多个合理方案的问题作出选择；
- 已批准 Spec 无法完整表达的跨功能约束；
- 技术架构或依赖发生重要变化；
- 原有决策被替代或撤销。

普通实现细节、临时猜测和聊天摘录不创建决策记录。

## 命名

```text
DEC-001-short-name.md
DEC-002-short-name.md
```

从 `/_template.md` 复制模板。编号递增，不复用。

## 状态

- `Proposed`：等待用户决定；
- `Accepted`：已经确认并生效；
- `Superseded`：被新决策替代；
- `Rejected`：明确不采用。

Accepted 决策应在 `/.ai/PROJECT_MEMORY.md` 留下摘要或索引。变更决策时创建新记录，并在旧记录中标明替代关系，不静默改写历史结论。
