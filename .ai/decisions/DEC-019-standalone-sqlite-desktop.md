---
id: DEC-019
title: 独立桌面内置 Python 后端并使用 SQLite
status: Accepted
date: 2026-11-17
deciders:
  - user
related_specs:
  - spec-006
amended_by: [DEC-020]
---

# DEC-019：独立桌面运行

用户要求安装者不依赖 Docker，并在 PostgreSQL/SQLite 比较后于 2026-11-17 明确批准 **Electron + 内置 Python/FastAPI + SQLite**。

- Electron、Vue、FastAPI 和单一 LangGraph 业务保留；桌面安装包内置解释器、依赖和网页资源，不依赖 Docker、Nginx 或 PostgreSQL 服务。
- SQLite 成为桌面业务与工作流持久化来源，迁移包含类型/索引、原子领取、并发停止/审批、检查点及旧 PG 数据转换；不能仅替换连接串或退化为内存存储。
- 开发/CI 和旧数据导出可使用隔离 Docker/PostgreSQL，不能成为新用户安装或日常启动的前提。
- 用户明确本轮先交付 macOS arm64，Windows 安装包及 Windows 11 x64 实机验证另行完成；不把既有 Windows Docker 版证据当作独立桌面版证据。
- 保留授权、AES-GCM、BOSS 隔离、unknown 不重试、数据备份回滚与安全退出要求；不授权真实发送、数据删除或公开发布。
- 本决定取代 DEC-001/DEC-017 中正式桌面的 Docker/PostgreSQL 运行边界；其他安全与产品决定继续有效。具体交付状态以 Spec006 验收为准。
