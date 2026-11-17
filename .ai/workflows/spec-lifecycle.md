# Spec 生命周期

每个功能目录始终只维护 `spec.md`。Plan 是其中的“实施要点”，最终结论写入“交付结果”；交接和过程反馈通过消息传递，不生成独立过程文件。

## 状态流转

```text
Draft → Approved → In Implementation → In Acceptance → Implemented
  └──────────────────────────────────────────────→ Superseded
```

只有用户可以批准 `Draft`。协调开发 Agent 可以在实施和验收证据充分时维护其余状态，但不得把失败或未验证的任务标记为 `Implemented`。

## 1. 需求沟通

协调开发 Agent：

1. 识别用户问题、目标用户、范围和非目标；
2. 找出会改变实现结果的关键歧义；
3. 通过必要的问题让用户作出决定；
4. 将重要决定写入 `/.ai/decisions/` 或当前 Spec；
5. 不为了达到固定轮数而机械提问。

## 2. Draft Spec

在 `/specs/spec-NNN-short-name/spec.md` 中定义：

- 问题、目标、非目标；
- 用户故事；
- `FR-*` 和 `NFR-*`；
- `AC-*` 验收标准；
- 边界、失败场景和开放问题。

开放问题影响实施时，Spec 必须保持 `Draft`。

## 3. 用户批准

用户明确表达批准后：

- 更新 Spec 状态和批准记录；
- 将批准范围与仍未解决但不阻塞的问题区分；
- 在当前 `spec.md` 中补充“实施要点”；
- 尚未批准时不得创建实施 Agent。

## 4. 实施要点（Plan 阶段）

在同一 `spec.md` 中说明涉及模块、必要的数据或接口变化、检查、风险和回滚，并映射需求与 AC。只记录与本次范围相关的内容，验证规模以 AGENTS 的 S0～S3 规则为准。

按实际风险和运行方式，适用时按照 `/.ai/rules/execution-efficiency.md` 定义：

- G0 环境预检和环境所有权；
- G1 至 G4 的唯一规范命令；
- Docker 构建上下文、缓存和测试隔离策略；
- 验证账本以及代码、配置和环境变化的证据失效边界。

对高风险行为，Plan 还必须按照 `/.ai/rules/defect-closure.md` 定义核心不变量和最小对抗性矩阵；阻塞性 G1 通过前不得升级到 G2/G3/G4。

Plan 中出现新的产品决策时返回用户，不得由协调或子 Agent 猜测。

## 5. 实施与验收

- 按 `implementation.md` 创建一个实施 Agent；
- 实施结束后按 `acceptance.md` 创建新的独立验收 Agent；
- `FAIL` 时按 `rework.md` 返工并重新独立验收；
- 最新验收 `PASS` 后才可标记 `Implemented`。

## 6. 同步

执行中只同步 Spec 的当前状态、阻塞与必要证据索引，以及 `PROJECT_MEMORY.md` 的任务摘要；过程反馈通过消息传递。不得在 `In Implementation` 与 `In Acceptance` 之间反复改写 README、路线图、技术栈和索引。

最新验收 `PASS`、真实范围变化或运行时交接时，再统一同步一次：

- 当前 Spec 的实施要点和交付结果，收敛为最终结论，不追加逐轮日志；
- `/constitution/` 中受影响的长期方向；
- `/.ai/PROJECT_MEMORY.md`；
- README 或外部文档；
- 未解决风险和后续 Spec。
