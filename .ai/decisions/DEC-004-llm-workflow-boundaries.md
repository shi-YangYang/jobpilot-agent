---
id: DEC-004
title: LLM Provider、LangGraph 持久化与结构化输出边界
status: Accepted
date: 2026-08-21
deciders:
  - user
supersedes: null
superseded_by: null
related_specs:
  - spec-001
---

# DEC-004：LLM Provider、LangGraph 持久化与结构化输出边界

## 背景

项目需要兼容不同模型服务，同时确保输出可校验、调用可恢复、证据可追踪，并避免第三方 SDK 类型污染业务层。

## 可选方案

- 项目自有精简 Provider Protocol，并在基础设施层实现厂商适配器；
- 使用 LiteLLM 或 LangChain 的通用模型抽象；
- 业务代码直接调用厂商 SDK。

工作流状态比较了 PostgreSQL Checkpointer、只保存最终结果以及自行实现 Checkpointer。

## 决定

- MVP 保持单一 LangGraph Workflow；
- 领域层只依赖项目自有 `LLMProvider` Protocol；首个适配器使用 OpenAI-compatible API；
- `base_url`、模型、超时和 API Key 通过后端 `.env` 注入；
- 使用 PostgreSQL Checkpointer 保存工作流恢复状态，业务表独立保存用户可见任务、证据和最终结果；
- Provider 支持时使用原生 JSON Schema，不支持时使用严格 JSON 提示；所有输出最终由同一 Pydantic Schema 校验；
- Schema 修复最多两次；可恢复网络错误最多总尝试三次，按错误类别退避重试。

## 影响

- SDK、LangChain 和 LangGraph 消息对象不得越过 Provider Adapter 边界；
- Checkpointer 状态不得直接作为 API 业务结果；
- 未通过 Schema 校验的输出不能进入业务表或显示为正式结果；
- 默认记录 Provider、模型、模板版本、耗时、Token、请求标识、错误分类、校验结果和来源证据；
- 默认不保存完整 Prompt 或原始响应，日志必须对敏感内容脱敏；
- MVP 密钥仅存在于真实 `.env` 或进程环境，前端只能查询是否已配置；独立桌面的后续配置方式见下文。

## 独立桌面与目标 Agent 的演进

2026-11-17 用户批准 [Spec 006](../../specs/spec-006-standalone-desktop/spec.md) 与 [Spec 007](../../specs/spec-007-goal-driven-agent/spec.md)：独立桌面改用持久 SQLite Checkpointer；一个 LangGraph 主 Agent 根据目标、观察和反馈选择受控工具，原评估工作流作为领域工具保留。业务层持续校验授权、预算、版本与停止状态，不引入 Deep Agents 或产品内 Multi-Agent。

用户明确要求在桌面设置中配置 DeepSeek V4.1 Flash。模型配置原子写入本机私有 runtime JSON（0600），重启生效；密钥不回显，留空保留，清除须显式操作。Provider 与结构化输出边界继续有效，开发容器保留 `.env`。本次通过本机兼容服务验证配置链路，DeepSeek 在线调用待用户自行配置密钥。

## 证据与批准

- 用户批准：选择项目自有 Provider、PostgreSQL Checkpointer、能力感知的结构化输出方案、`.env` 密钥和最小化模型调用记录；
- 日期：2026-08-21；
- 相关 Spec：`spec-001`。本决定是跨功能模型与数据安全边界，不改变其 `Draft` 状态。
