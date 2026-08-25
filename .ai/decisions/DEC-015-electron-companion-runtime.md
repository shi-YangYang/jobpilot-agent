---
id: DEC-015
title: 使用 Electron Companion 扩展本地 Docker 核心
status: Accepted
date: 2026-08-22
deciders:
  - user
supersedes: null
superseded_by: null
related_specs:
  - spec-002
---

# DEC-015：使用 Electron Companion 扩展本地 Docker 核心

## 背景

Spec 001 的 Vue、FastAPI 和 PostgreSQL 已形成稳定的本地 Docker 核心。Spec 002 需要控制宿主机上的可见浏览器、保存隔离登录态、执行每日调度并发送操作系统通知。纯 Docker 容器不能可靠承担这些宿主机职责；现在迁移整个应用又会无必要地重写已验证的运行、数据库和发布边界。

Electron 自带统一 Chromium、持久浏览器 Session、系统托盘和通知能力，更适合首版 BOSS 可见浏览器自动化。Tauri 使用系统 WebView，若为自动化再携带 Playwright/Chromium Sidecar，会增加跨运行时复杂度并削弱其轻量优势。

## 决定

采用 Electron Companion + Docker 业务核心的混合运行形态：

- Vue、FastAPI、PostgreSQL 和现有 LLM Workflow 继续由 Docker Compose 运行；
- Electron Companion 运行在 Windows 11 宿主机，负责专用 BOSS 浏览器、持久隔离 Session、每日调度、系统托盘、系统通知和紧急停止；
- Electron 与 FastAPI 只通过监听 `127.0.0.1` 的认证 API 通信，不直接连接 PostgreSQL；
- BOSS 页面运行在启用沙箱、关闭 Node Integration 的独立窗口中；Preload 只暴露最小化、显式允许的消息接口；
- BOSS 登录态使用专用持久分区，不读取用户日常浏览器数据；用户可一键清除；
- Companion 停止、认证失效或后端不可用时，所有浏览器自动化必须停止；
- Spec 002 完整支持 Windows 11；macOS 和 Linux 只保持架构可移植性，不作为本轮交付承诺；
- 本轮不把整个系统迁移为 Electron 或 Tauri 桌面应用。

## 与既有决策的关系

本决策扩展但不废止 `DEC-001`：本地单用户、Docker 业务核心、内部网络和 PostgreSQL 命名 Volume 继续有效；只有必须访问宿主机能力的 Companion 运行在 Docker 外。

## 影响

- 仓库将新增独立 Companion 工程、Windows 构建与安装产物；
- CI 需要增加 Companion 的格式、Lint、类型、单元测试和 Windows 构建门禁；
- Technical Plan 必须固定 Electron 版本、进程边界、IPC 权限、后端认证、密钥存储、更新策略和可恢复故障模型；
- Companion 与 BOSS Connector 必须可以独立停用和卸载，不影响现有 Web 功能。

## 未选择方案

- 纯 Docker：无法可靠提供宿主机可见浏览器、开机调度和系统通知；
- Tauri Companion：自动化仍需额外浏览器 Sidecar，首版复杂度更高；
- 完整 Electron/Tauri 迁移：当前收益不足以覆盖迁移和发布风险。
