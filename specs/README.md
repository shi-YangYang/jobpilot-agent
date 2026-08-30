# SDD Spec 目录

本目录是 JobPilot-Agent 可实现、可测试行为的事实来源。产品使命与长期边界由 `/constitution/` 定义。

## 目录命名

```text
specs/spec-001-short-name/
specs/spec-002-short-name/
```

编号递增且不复用，名称使用 kebab-case。

## 单个 Spec 的文件

```text
spec-NNN-short-name/
├── spec.md                   # 需求和验收标准
├── plan.md                   # Spec 批准后的技术计划
├── implementation-report.md  # 实施 Agent 结果，实施后创建
├── acceptance.md             # 独立验收记录，验收时创建
└── rework-N.md               # 需要返工时按轮次创建
```

Draft 阶段只要求 `spec.md`。初始化时不得为了填满目录提前伪造 Plan、实施或验收记录。

## 生命周期

```text
需求沟通
   ↓
Draft Spec
   │ 用户明确批准
   ↓
Approved Spec → Plan → 单一实施 Agent → 独立验收 Agent
                                      │
                           PASS ───────┴────── FAIL
                             │                  │
                       Implemented        新返工 Agent
                                                │
                                         新独立验收
```

详细流程见 `/.ai/workflows/`。

## 状态

- `Draft`：仍有待确认内容，不得实施；
- `Approved`：用户已明确批准，可以创建 Plan；
- `In Implementation`：实施 Agent 正在工作；
- `In Acceptance`：独立验收正在进行；
- `Implemented`：最新独立验收为 `PASS`；
- `Superseded`：已被新 Spec 明确替代。

智能体不得自行将 `Draft` 改为 `Approved`。

## 编号与追踪

- 功能需求：`FR-001`；
- 非功能需求：`NFR-001`；
- 验收标准：`AC-001`；
- 决策：`DEC-001`。

Plan、实施报告和验收记录必须引用相关需求与 AC。

## 当前 Spec

- [`spec-001-job-evaluation-mvp/spec.md`](spec-001-job-evaluation-mvp/spec.md)：`Implemented`，第 5 轮独立验收已签发 `PASS`。
- [`spec-002-controlled-recruiting-automation/spec.md`](spec-002-controlled-recruiting-automation/spec.md)：`Implemented`，最终独立验收已签发 `PASS`；G1～G4、真实只读 G5 和单动作真实 Smoke G6 均有有效证据，Windows 候选仍为 unsigned。
- [`spec-003-unified-desktop-experience/spec.md`](spec-003-unified-desktop-experience/spec.md)：`Implemented`，统一 Electron/Web 使用入口、自动管理 Docker 核心并清理正式界面的测试性控件；最终 packaged G4 已覆盖 7 次 Electron 启动与 11 个合成场景并通过，真实 BOSS 写入为 0。
