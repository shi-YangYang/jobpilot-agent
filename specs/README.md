# Spec 索引

Spec 定义已批准的产品行为，Plan 描述实现方案，验收记录说明实际验证范围。Spec 001～004 均已完成；下列 PASS 是历史交付结论，不代表当前代码、环境或外部平台已经重新验证。

| Spec | 能力 | 交付证据 |
| --- | --- | --- |
| [001 岗位评估 MVP](spec-001-job-evaluation-mvp/spec.md) | 画像、JD 分析、证据评分、跟踪、修正与面试准备 | [验收](spec-001-job-evaluation-mvp/acceptance.md)：2026-08-21 第 5 轮独立 PASS；后续 Provider 修复另有用户确认及单次真实 Smoke |
| [002 受控求职自动化](spec-002-controlled-recruiting-automation/spec.md) | BOSS Connector、规则授权、沟通审批、Pipeline、日历与通知 | [验收](spec-002-controlled-recruiting-automation/acceptance.md)：2026-08-26 独立 PASS；包含历史 G5 只读和经单次授权的 G6 证据 |
| [003 统一桌面体验](spec-003-unified-desktop-experience/spec.md) | Electron 单入口、Docker 自动管理、引导、托盘与安全退出 | [验收](spec-003-unified-desktop-experience/acceptance.md)：2026-08-30 最终 PASS；7 次启动、11 个合成场景、真实写入 0；最终执行角色见报告 |
| [004 应用目录重组](spec-004-repository-layout/spec.md) | 迁移到 apps/api、apps/web、apps/desktop，并同步构建与文档 | [验收](spec-004-repository-layout/acceptance.md)：2026-11-16 独立 PASS；构建、契约、路径及隔离 Web 流程通过，Windows/PowerShell/CI runner 未实跑 |

Spec 003 扩展 Spec 002 的桌面入口、自动连接与生命周期；Spec 001/002 中的旧 Web/控制页与配对流程应结合 Spec 003 阅读。已有授权、安全及证据边界继续有效，不能用旧计划恢复已移除的正式入口。

## 每个 Spec 的文件

| 文件 | 内容 |
| --- | --- |
| `spec.md` | 需求、非目标、FR/NFR/AC、开放问题与用户批准记录 |
| `plan.md` | 模块、接口、数据、迁移、验证与回滚方案；完成后的计划保留历史上下文 |
| `implementation-report.md` | 最终实现、返工摘要、工程证据与限制 |
| `acceptance.md` | 最终结论、逐项验收、关键历史缺陷与证据边界 |

已完成交接和返工记录合并到实施/验收报告，原始过程可从 Git 历史追溯。进行中的任务可使用必要的交接与 `rework-N.md`，收口后不保留职责重复的记录。Spec 001～003 的目录和已批准需求保持不变。

## 新 Spec 与状态

目录使用 `spec-NNN-short-name/`，编号递增且不复用；Draft 阶段只要求 `spec.md`，不预写实施或验收结果。模板见 [_template](_template/)。

状态依次为 `Draft → Approved → In Implementation → In Acceptance → Implemented`，被新规格替代时才标记 `Superseded`。只有用户可以批准 Draft；FAIL 返回返工，BLOCKED 说明外部依赖，不冒充完成。文档维护和简单问题按根 [AGENTS.md](../AGENTS.md) 的例外及风险规则执行。

详细流程见 [SDD 生命周期](../.ai/workflows/spec-lifecycle.md)。产品需求、技术计划和历史证据分别维护，不因整理文档重新验收或改写批准范围。
