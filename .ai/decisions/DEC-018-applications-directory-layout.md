---
id: DEC-018
title: 按应用职责统一源码目录
status: Accepted
date: 2026-11-16
deciders:
  - user
related_specs:
  - spec-004
---

# DEC-018：按应用职责统一源码目录

用户明确要求重组实际业务目录，并于 2026-11-16 批准 Spec 004。

- backend 移到 apps/api，frontend 移到 apps/web，companion 移到 apps/desktop。
- 保留应用内部结构、独立锁文件和现有工具链；不引入新的工作区管理器。
- 根 Compose、Runtime Manifest、环境模板、scripts、tests/e2e 和治理目录保持位置。
- 同步源码定位、挂载、CI、契约、Forge、测试和活动文档；服务/镜像/Volume/安装与 Session 身份不变。
- 历史 Spec 和验收保留原路径语境，迁移映射由 Spec 004 提供。

此决定只改变源码组织，不改变 DEC-001/002/003/005/017 的运行、安全、数据或发布边界。回滚恢复源码路径和配置，不操作数据库和用户 Session。
