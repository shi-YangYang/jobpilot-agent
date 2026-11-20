---
id: DEC-005
title: 工程质量、测试与容器发布门禁
status: Accepted
date: 2026-08-21
deciders:
  - user
supersedes: null
superseded_by: null
related_specs: []
---

# DEC-005：工程质量、测试与容器发布门禁

## 背景

项目将由不同运行时下的协调 Agent 和实施 Agent 维护，并在 GitHub 开源，需要确定可重复执行的格式、类型、测试、集成和发布门禁。

## 可选方案

评审比较了 Ruff/Pyright 与其他 Python 工具组合、类型感知与非类型感知的前端 ESLint、真实 PostgreSQL 与 SQLite 集成测试、Vitest/Playwright 与只依赖单层测试，以及不同容器发布频率。

## 决定

- 后端：Ruff 格式化与 Lint，Pyright 类型检查；
- 前端：ESLint Flat Config、`eslint-plugin-vue`、`typescript-eslint/recommendedTypeChecked`、Prettier 和 `vue-tsc --noEmit`；
- 后端测试：pytest、AnyIO、HTTPX 和真实 PostgreSQL；常规测试使用 Fake `LLMProvider`；
- 前端测试：Vitest、Vue Test Utils 和 MSW；
- 端到端：Playwright 启动完整容器栈，使用合成数据和 Fake Provider；首版 CI 运行 Chromium；
- CI 通过 Docker 构建目标或 Docker Compose 执行项目工具链，不依赖 Runner 预装项目 Python/Node.js 环境；
- GitHub Actions 在 Pull Request 和 `main` 执行全部质量门禁；
- 只有版本 Tag 在门禁通过后发布版本化容器镜像到 GitHub Container Registry。

## 影响

- 禁止用 SQLite 冒充 PostgreSQL 集成测试；
- 真实 LLM 调用只允许作为手动启用的 Smoke Test，不进入普通 CI；
- OpenAPI 漂移、迁移、容器构建和 E2E 都属于发布前门禁；
- 第三方 GitHub Action 固定到完整提交 SHA，依赖使用锁文件安装；
- E2E 失败产物只能包含合成数据；
- 普通分支不发布 `latest`，当前不自动部署到公网环境。

## 证据与批准

- 用户批准：逐项选择上述静态检查、前后端测试、Playwright、GitHub Actions 和 Tag 发布策略；
- 日期：2026-08-21；
- 相关 Spec：无。本决定是仓库级工程与发布基线。

## 独立桌面流水线补充（2026-11-20）

- Pull Request 和 `main` 继续执行既有容器质量门禁；Windows Runner 只检查桌面格式、Lint、类型、合成测试和 TypeScript 构建，不再生成已过时的 Docker 版 Windows 安装包；
- `main` 推送及版本标签使用 macOS arm64 Runner，按锁文件安装工具链，通过 `scripts/spec006.py` 构建并审计独立 DMG，输出 `artifacts.json` 和 `SHA256SUMS.txt`，候选仅作为限期保留的内部流水线产物；
- 版本标签须等待容器质量门禁、Windows 桌面检查和 macOS 独立候选构建通过，之后才发布版本化容器镜像；普通分支仍不发布镜像；
- 流水线不创建公开 DMG Release，不改变未签名、未公证和 Windows 独立版尚未交付的边界。
