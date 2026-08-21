---
id: spec-001-rework-4
spec: spec-001
status: Completed
date: 2026-08-21
owner: coordinator-direct-implementation
---

# Spec 001 第 4 轮返工：通用 OpenAI-compatible 结构化输出

## 触发与授权

用户在使用基元律动 `deepseek-v4-flash` 进行真实验收时，任务连续三次收到 HTTP 200，
但最终以 `schema_validation_failed` 结束。用户要求修复为面向多数 OpenAI-compatible
平台的通用适配器，并明确授权协调 Agent 直接修改业务代码、不得创建子 Agent。

本轮映射 `DEC-004`、Spec 001 的模型结构化输出 MUST 和 AC-013；没有新增基元律动专用分支。
用户检查真实结果后确认本轮修改并要求提交、推送，Spec 状态恢复为 `Implemented`。

## 不变量与根因

- 每个结构化请求必须把实际 Pydantic JSON Schema 交给模型，不能只要求“符合 Schema”；
- HTTP 200 只代表请求被接受，只有输出通过 Pydantic 校验后才能缓存能力；
- 原生 `json_schema`、`json_object` 或 `response_format` 缺失时必须安全降级；
- 思考模型必须尽量把预算留给最终 `content`，不读取、记录或暴露 `reasoning_content`；
- Schema 修复最多两次，必须在内存中携带上一轮无效输出和脱敏错误路径；
- 未通过 Schema 和证据校验的结果不得写入业务结果表。

真实调用依次证实了五个相邻根因：

1. 旧适配器从未把约 3 KB 的真实 Schema 放入请求；
2. `response_format=json_object` 只保证 JSON 形态，不保证领域 Schema；
3. DeepSeek 双模式默认思考会占用输出，可能让最终 `content` 为空；
4. 自定义 Pydantic validator 的证据语义不会自动出现在 JSON Schema 中；
5. 旧修复请求没有携带上一轮无效输出，实际上是重新生成，不是真正修复。

## 实现范围

- `backend/app/providers/openai_compatible.py`
  - 完整发送 Pydantic JSON Schema；
  - 自动探测并缓存 `json_schema → json_object → prompt` 能力；
  - 对 `400/422` 兼容性拒绝降级；
  - 结构化结果未通过校验时继续降级，不把 HTTP 200 当作能力成功；
  - 自动尝试关闭思考模式，不支持该扩展时移除参数继续降级；
  - 支持紧凑 JSON、围栏 JSON、常见 Token 用量字段；
  - 修复请求只在内存中回传上一轮无效输出，并附最多 8 条脱敏字段错误；
  - 最终错误只保存字段路径、错误类型、finish reason 和长度，不保存原始响应。
- `backend/app/evaluation/workflow.py`
  - 明确 `extracted/unknown`、`profile_evidence` 和未提及信息的语义约束。
- `backend/app/evaluation/worker.py`
  - 未预期异常记录任务 ID、异常类型和堆栈，不记录 JD、画像、密钥或原始模型输出。
- `backend/tests/test_openai_compatible.py`、`backend/tests/test_workflow.py`
  - 覆盖 Schema 传递、400/422 降级、思考参数降级、能力缓存、围栏 JSON、空正文、
    截断响应、真实修复上下文、有限重试、网络/鉴权边界及领域提示约束。

## 验证账本

| Gate | 结果 |
| --- | --- |
| 原始复现 | 修复前新增的 3 个定向测试均失败，分别证明缺失 Schema、无能力降级和无校验反馈 |
| 定向 G1/G2 | `pytest tests/test_openai_compatible.py tests/test_workflow.py -q`：19/19 |
| Backend 质量 | Ruff format/check PASS；Pyright strict `0 errors, 0 warnings` |
| 隔离 PostgreSQL 全量 | 独立 Compose project、Fake Provider、真实 PostgreSQL：34/34 |
| 容器 | production Backend 镜像构建成功；db/backend/frontend 全部 healthy |
| 真实 Smoke | 基元律动 `deepseek-v4-flash`：`succeeded`，2 次请求，输入 2750、输出 1977 Tokens，执行 15.787s |
| 结果边界 | 10 个解析字段、8 个证据项、8 个面试问题；证据项通过定位校验，结果已持久化 |
| Hygiene | `.env` 为 `!!` ignored；`git diff --check` PASS；未输出或写入 API Key/原始响应 |

没有运行 Frontend/E2E G4，因为本轮未修改 API Schema、Frontend、Compose 或浏览器关键路径；
production Backend 已构建，真实 Provider 闭环比 Fake E2E 更直接覆盖原始失败。

## 成本与执行效率记录

- 从用户首次真实失败到首次成功的数据库墙钟为 2301 秒；
- 数据库可计量的整个岗位链共 24 次 Provider 请求、29901 输入 Tokens、33650 输出 Tokens；
  其中包含用户最初的 3 次请求。另有一个 `workflow_failed` 任务未能保存用量，以及一次极小的
  合成 Schema 探针；费用必须以基元律动后台为准；
- 定向测试运行 8 轮，完整 Backend 测试 1 轮；每轮均对应新的根因证据或代码变化；
- production Backend 重建 8 次，G4 为 0，临时文件型测试框架为 0；
- 重复 production 重建是本轮明确的执行低效。后续真实 Provider 调试应使用 dev Bind Mount 或
  一次性直接 Provider 探针收敛根因，稳定后只构建一次 production 镜像。

## 最终验收

- 用户已检查真实结果并确认本轮修改；
- 当前没有新的独立验收 Agent，这是用户明确要求的例外；
- 用户已明确要求 commit/push，Spec 恢复为 `Implemented`。
