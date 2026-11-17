---
id: DEC-017
title: 使用 Electron 统一桌面入口并管理 Docker 业务核心
status: Accepted
date: 2026-08-28
deciders:
  - user
supersedes: null
superseded_by: null
related_specs:
  - spec-003
---

# DEC-017：使用 Electron 统一桌面入口并管理 Docker 业务核心

> 适用更新（2026-11-17）：[DEC-019](DEC-019-standalone-sqlite-desktop.md) 和 [Spec 006](../../specs/spec-006-standalone-desktop/spec.md) 取代本文的正式 Docker/PostgreSQL 运行边界，改用内置 Python/FastAPI + SQLite；本轮交付 Mac arm64，Windows 独立版后续完成。Electron、认证、BOSS 隔离及安全退出约束保留，以下内容记录原方案。

> 适用更新（2026-11-16）：用户已批准 [Spec 005](../../specs/spec-005-product-simplification/spec.md)。其五项统一导航、后台启动检查和按需提示取代本文及 Spec 003 中的常驻桌面状态/首次分步引导设计；Electron、Docker、认证、BOSS 隔离及安全退出决定继续有效。新交互的实施与验收状态以 Spec 005 为准。

## 背景

Spec 002 采用 Vue Web、Docker 业务核心和 Electron Companion 的混合形态，验证了 BOSS 专用浏览器、受控自动化、托盘和系统通知，但普通用户必须在 Web、Companion 控制页和 BOSS 窗口之间切换。控制页还保留了适配期的只读检查、结构诊断和手动同步入口，导致产品流程与维护流程混在一起。

完整地把 FastAPI、PostgreSQL 和任务工作流迁入 Electron 会重写已经验收的业务核心；继续保留独立 Web 主入口又无法解决使用混乱。

## 决定

- Electron 成为 Windows 正式产品的唯一日常入口；
- Electron 主窗口在业务核心就绪前显示打包内置的安全启动页，就绪后加载现有 Vue 产品界面；
- Electron 自动检测并启动且只管理 `jobpilot` Compose project，不重写 FastAPI、PostgreSQL、LLM Workflow 或业务事实；
- BOSS 继续使用独立、受管的安全子窗口和既有持久 Session，不嵌入 JobPilot 主 WebContents；
- 正式界面移除外部 Web 入口、手动配对和适配期测试按钮；只读诊断仅在当次进程带 `--developer-mode` 时可见；
- Electron 主进程通过受信任的本机管理通道自动建立 Backend 凭证，渲染层和 BOSS 页面不得获得配对码、刷新凭证或访问凭证；
- 关闭主窗口进入托盘，显式退出才停止自动化和 JobPilot 自有 Compose 服务；数据 Volume、用户配置和 BOSS Session 保留。

## 与既有决策的关系

本决策扩展 `DEC-001` 和 `DEC-015`，但不废止 Docker 业务核心或 Electron/BOSS 安全隔离。`DEC-015` 中“不把整个系统迁移为 Electron”的结论继续成立：本轮只统一用户入口和运行编排，业务服务仍在 Docker 中。

`DEC-016` 的 BOSS 同源只读接口、Origin allowlist、零通用代理和失败关闭边界保持不变。

## 影响

- Companion 控制窗口将升级为 JobPilot 主窗口，并加载现有 Vue 应用；
- 安装包需要携带桌面运行清单和不依赖源码构建上下文的发布 Compose 文件；
- Electron 主进程新增 Docker 生命周期、健康状态、自动凭证、退出收口和可信 IPC 管理；
- Vue 新增桌面状态、首次引导和 BOSS 工作区入口，并删除用户可见的配对和诊断流程；
- CI 与独立验收需要覆盖打包 Electron、真实 Docker 生命周期、正式/开发者模式隔离及旧数据兼容；
- Windows 代码签名仍是公开分发前的独立待决事项，不在本决策中解决。

## 未选择方案

- 继续保留独立 Web 与 Companion 控制页：无法解决入口和状态分散；
- 把 BOSS 与 JobPilot 放入同一 WebContents：削弱 Origin、Session、Preload 和导航隔离；
- 把 Backend/PostgreSQL 迁入 Electron：重构范围大且没有新增用户价值；
- 移除 Backend 认证：任何本机进程或可访问回环地址的恶意内容都可能调用高风险 Companion API；
- 永久保留用户可见的六位配对码：把内部信任建立暴露为日常产品步骤。
