---
id: DEC-002
title: 前后端运行时与依赖工具链
status: Accepted
date: 2026-08-21
deciders:
  - user
supersedes: null
superseded_by: null
related_specs: []
---

# DEC-002：前后端运行时与依赖工具链

## 背景

开发前需要固定语言版本线、依赖管理、Web 框架、数据库访问方式和前端基础组件，避免实施阶段重复选型或产生多套锁文件。

## 可选方案

评审比较了 Vue SPA 与其他前端形态、pnpm 与其他 Node 包管理器、uv 与传统 Python 依赖文件、SQLAlchemy 与其他 ORM、同步与异步数据库访问，以及多种 UI 组件库。

## 决定

前端采用：

- Node.js 24 LTS、pnpm、Vue 3 SPA、Vite、Vue Router；
- TypeScript strict、Composition API 和 `<script setup>`；
- Pinia、TanStack Vue Query、Element Plus；
- `openapi-typescript` 与 `openapi-fetch`，不引入 Axios。

后端采用：

- Python 3.13、uv、`pyproject.toml` 和 `uv.lock`；
- FastAPI、Pydantic、`pydantic-settings`；
- PostgreSQL、SQLAlchemy 2.0、Alembic、asyncpg；
- FastAPI、工作流与数据库访问端到端异步。

Node.js 与 Python 的精确补丁版本在初始化工程时固定到版本文件、容器镜像和 CI。TypeScript 保留 `strict: true`，初期不额外启用一组更激进的可选标志。

## 影响

- 只提交 `pnpm-lock.yaml` 和 `uv.lock`，不得并存其他 JavaScript 锁文件或重复维护 `requirements.txt`；
- 每个请求或任务使用独立 `AsyncSession`，禁止跨任务共享；
- ORM 模型、Pydantic API Schema 与领域/应用逻辑分离；
- 数据库 Schema 变化必须通过 Alembic 迁移；
- Element Plus 按需引入，项目自行维护统一设计 Token，不为所有组件创建包装层。

## 证据与批准

- 用户批准：逐项选择并确认以上运行时、框架、包管理器、ORM、异步模式、状态管理、UI 与 API 客户端方案；
- 日期：2026-08-21；
- 相关 Spec：无。本决定是开发前跨功能技术基线。
