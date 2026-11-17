---
id: DEC-001
title: 本地单用户与全容器运行形态
status: Accepted
date: 2026-08-21
deciders:
  - user
supersedes: null
superseded_by: null
related_specs:
  - spec-001
---

# DEC-001：本地单用户与全容器运行形态

> 适用更新（2026-11-17）：[DEC-019](DEC-019-standalone-sqlite-desktop.md) 和 [Spec 006](../../specs/spec-006-standalone-desktop/spec.md) 已将正式桌面改为内置 Python/FastAPI + SQLite。本文件保留最初 MVP 决策；本地单用户边界继续有效，Docker/PostgreSQL 仍用于开发、既有 CI 与旧数据迁移。

## 背景

项目尚未开发，需要先确定 MVP 是本地工具还是带账号的服务，并为开源用户提供一致、可复现的运行环境。

## 可选方案

### 方案 A：本地单用户，全服务 Docker 化

- 不实现账号和多租户；
- 前端、后端和 PostgreSQL 都由 Docker Compose 管理；
- 使用 Nginx 提供唯一入口。

### 方案 B：本地单用户，应用运行在宿主机

- 只将 PostgreSQL 放入 Docker；
- 开发者自行安装 Python 和 Node.js 工具链。

### 方案 C：公网 SaaS

- 从首版引入账号、多租户、公开部署与更复杂的安全边界。

## 决定

采用方案 A。开发环境使用 Bind Mount 和热更新；生产式运行使用多阶段构建镜像。只把 Nginx 映射到 `127.0.0.1`，FastAPI 和 PostgreSQL 只存在于内部 Docker 网络。MVP 不包含注册、登录和多租户。

PostgreSQL 数据使用命名 Volume。仓库提供手动 `pg_dump`/`pg_restore` 备份与恢复入口，不运行自动备份服务。

## 影响

- 开源用户只需 Docker 与 Docker Compose，不需要在宿主机安装 Python、Node.js、uv 或 pnpm；
- 开发和运行配置需要分别优化热更新与不可变镜像，同时保持相同的环境变量契约；
- 未来如转为账号系统或公网 SaaS，必须创建新 Spec 和新决策记录；
- 备份恢复属于基础运维能力，恢复操作必须显式指定文件并二次确认。

## 证据与批准

- 用户批准：选择本地单用户、PostgreSQL Docker 方案，随后明确要求前端、后端和数据库全部使用 Docker，并选择 Nginx 单入口和手动备份；
- 日期：2026-08-21；
- 相关 Spec：`spec-001`。本决定只同步运行形态，不改变该 Spec 的 `Draft` 状态。
