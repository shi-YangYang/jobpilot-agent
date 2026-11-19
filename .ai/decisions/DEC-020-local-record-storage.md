---
id: DEC-020
title: 第一版本地业务数据存储
status: Accepted
date: 2026-11-19
deciders: [user]
related_specs: [spec-010]
---

# 第一版本地业务数据存储

用户决定移除 `AUTOMATION_MASTER_KEY`，旧版用它加密的记录可以删除。开发 PostgreSQL 和桌面 SQLite 直接保存供产品读取的内容。数据库与备份按包含个人资料的文件管理。

首次升级清除依赖旧密钥的业务记录及失去关联的数据，保留独立的明文资料、岗位和设置。所有后续升级以数据库版本识别这次清理。桌面访问认证、模型配置、自动化授权和日志脱敏各自独立。

本决定替代 DEC-014、DEC-019 中有关业务字段加密和保留旧业务密钥的条款。范围及验收以 [Spec 010](../../specs/spec-010-remove-automation-master-key/spec.md) 为准。
