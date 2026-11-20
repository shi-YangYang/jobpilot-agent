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
- 2026-11-20：关闭 BOSS 专用窗口会销毁页面并停止依赖该页的任务，不等于退出登录；重新打开仍使用同一分区。JobPilot 主窗口关闭到托盘的行为不变。
- Companion 停止、认证失效或后端不可用时，所有浏览器自动化必须停止；
- Spec 002 完整支持 Windows 11；macOS 和 Linux 只保持架构可移植性，不作为本轮交付承诺；
- 本轮不把整个系统迁移为 Electron 或 Tauri 桌面应用。

## 无头搜岗修订（2026-11-20）

用户明确要求保留现有界面及专用登录入口，将登录后的搜岗改为无头浏览器，不提供纯协议兜底。关闭 BOSS 窗口仍销毁该页面，但不再要求新搜索任务依赖可见窗口；新任务使用独立 Chromium/Chrome headless 进程，完成后销毁，不将隐藏的 Electron 窗口称为无头浏览器。

只复用 JobPilot 专用 Session：同域 Cookie 在本机进程内交给临时浏览器上下文，当前成功任务的轮换 Cookie 可写回同一 Session；不输出、导出或交给业务后端，不读取日常浏览器资料。保留浏览器默认请求头；显式接管、清除 Session、紧急停止和退出均取消无头任务。登录失效或验证出现时停止，不能切换浏览器模式或自动重试绕过。每次最多处理 15 个岗位，详情读取间隔至少 4 秒，搜索任务领取间隔至少 45 秒，同一时刻只运行一个任务。

本次先接入用户明确发起的只读搜索与完整岗位详情，不扩展消息发送权限。代码及本地集成验证不等于真实 BOSS 已验证可用；当前证据与缺项见 PROJECT_MEMORY。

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
