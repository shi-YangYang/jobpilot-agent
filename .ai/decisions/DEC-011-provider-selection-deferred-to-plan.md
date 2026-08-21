---
id: DEC-011
title: 具体模型与预算延后到 Technical Plan
status: Accepted
date: 2026-08-21
deciders:
  - user
supersedes: null
superseded_by: null
related_specs:
  - spec-001
---

# DEC-011：具体模型与预算延后到 Technical Plan

## 背景

Spec 001 需要规定用户可感知的岗位评估行为，但当前尚未进入 Technical Plan，缺少可复现的模型基准、成本测量和运行配置。过早绑定某个商业供应商或具体模型会把可变的实施参数固化为产品需求。

## 决定

Spec 001 保持模型供应商中立，不指定具体商业 Provider、模型或单次分析预算。

首个 Technical Plan 必须在实施开始前确定：

- 用于开发、性能基准和手动 Smoke Test 的参考 Provider 与模型；
- 与既有 OpenAI-compatible 适配器基线的兼容方式；
- 单次分析的 Token 或成本预算、超限处理和记录口径；
- `base_url`、模型名、API Key、超时等后端 `.env` 配置；
- Fake Provider 与真实 Provider 的测试边界。

协调开发所使用的 Codex/GPT 或 OpenCode/DeepSeek 运行时与产品运行时的模型 Provider 相互独立，不得混为同一配置或决策。

## 影响

- Spec 验收只验证可替换边界、结构化结果、可追溯元数据和失败语义，不绑定厂商名称；
- Technical Plan 未固定参考 Provider、模型与预算前，不得开始 Spec 001 的业务实施；
- 后续更换 Provider 或模型通常属于配置或 Plan 变更；若改变用户可感知行为、数据或验收标准，必须先更新 Spec。

## 证据与批准

- 用户批准：在 Spec 001 审阅中选择将具体 Provider、模型和预算延后到 Technical Plan；
- 日期：2026-08-21；
- 相关 Spec：`spec-001`，当前仍为 `Draft`。
