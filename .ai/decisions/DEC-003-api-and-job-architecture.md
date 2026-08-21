---
id: DEC-003
title: 模块化单体、API 契约与异步任务架构
status: Accepted
date: 2026-08-21
deciders:
  - user
supersedes: null
superseded_by: null
related_specs:
  - spec-001
---

# DEC-003：模块化单体、API 契约与异步任务架构

## 背景

岗位评估会包含耗时且可能失败的模型调用。需要在不引入分布式基础设施的情况下确定代码边界、前后端契约、任务执行与进度读取方式。

## 可选方案

### 代码组织

- 按业务功能组织的模块化单体；
- 全局技术分层；
- MVP 扁平结构或微服务。

### 任务执行

- PostgreSQL 持久化任务并由前端轮询；
- SSE 实时推送；
- 保持一个同步 HTTP 请求直到评估完成。

## 决定

- 后端采用按业务能力组织的模块化单体；
- Pydantic API Schema 是 HTTP 契约事实来源；
- FastAPI 导出并提交 OpenAPI 快照，`openapi-typescript` 生成并提交 TypeScript 类型，CI 检查漂移；
- 创建评估返回 `202 Accepted` 与任务 ID；任务状态和结果保存在 PostgreSQL；前端通过 Vue Query 轮询；
- 后端使用受控的进程内异步队列，不引入 Redis、Celery 或外部消息队列；
- 默认单 Worker，允许通过 `.env` 在安全上限内调整并发。

## 影响

- 模块边界应与业务能力、Spec 和 Agent 任务对应，模块内部不创建空层；
- 生成的 API 文件禁止手工修改；
- 任务领取与状态转换必须受数据库事务保护；
- 后端重启后应识别遗留运行中任务，标记中断并提供重试路径；
- MVP 不实现 SSE，但 API 不应阻断后续增加事件流；
- 普通 API 不得被单 Worker 的评估执行阻塞。

## 证据与批准

- 用户批准：选择按业务功能组织、OpenAPI 类型生成、持久化异步任务轮询和默认单 Worker；
- 日期：2026-08-21；
- 相关 Spec：`spec-001`。本决定约束未来 Technical Plan，不批准当前 Draft Spec。
