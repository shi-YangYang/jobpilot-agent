---
id: DEC-010
title: Spec 001 分层性能基线
status: Accepted
date: 2026-08-21
deciders:
  - user
supersedes: null
superseded_by: null
related_specs:
  - spec-001
---

# DEC-010：Spec 001 分层性能基线

## 背景

Draft Spec 原先将常规 JD 的端到端目标设为 15 秒，但评估由异步多步 LLM 工作流完成，单一阈值无法区分本地 API、排队、Provider 延迟和重试。

## 决定

在已经启动并就绪的本地容器环境中采用以下 V0.1 性能目标：

- 创建评估任务并返回 `202 Accepted`：P95 不超过 1 秒；
- 查询任务状态或已生成结果：P95 不超过 500 毫秒；
- 常规长度 JD 在不发生网络或 Schema 重试、Provider 正常可用时，从 `running` 到 `succeeded`：P95 目标不超过 60 秒。

## 约束

- 排队时间、实际执行时间和重试耗时必须分别记录或展示；
- Provider 故障、限流或显式重试不能被伪装为本地应用性能回归；
- Technical Plan 必须定义常规 JD 长度、测试硬件、Provider、模型和样本集合；
- 60 秒是首版校准目标，不影响有限重试和明确失败语义。

## 影响

- 前端必须快速获得任务 ID 和可轮询状态，不保持长时间同步请求；
- 性能测试需要分别覆盖本地 API 与外部模型执行；
- 后续调整目标必须保留测试条件和历史基线。

## 证据与批准

- 用户批准：在 Spec 001 审阅中选择分层性能指标和 60 秒评估目标；
- 日期：2026-08-21；
- 相关 Spec：`spec-001`，当前仍为 `Draft`。
