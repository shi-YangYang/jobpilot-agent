---
id: spec-004
title: 应用目录重组与项目入口文档
status: Implemented
workflow: SDD
created: 2026-11-16
updated: 2026-11-16
related_decisions:
  - DEC-001
  - DEC-002
  - DEC-003
  - DEC-005
  - DEC-017
  - DEC-018
---

# Spec 004：应用目录重组与项目入口文档

## 背景与目标

用户要求修改 README，并已明确选择“重组实际业务目录，并同步相关配置”。现有前端、后端和 Electron 应用分散在根目录；README 仍描述 Spec 002 未完成和手动配对，与 Spec 003 的桌面体验不符。

本次统一应用目录、修正使用入口和维护指引。迁移只改变源码组织及其路径引用，保持产品行为、数据、安全边界、依赖和发布身份不变。

## 当前与目标结构

| 当前路径 | 目标路径 | 职责 |
| --- | --- | --- |
| `backend/` | `apps/api/` | FastAPI、领域逻辑、迁移、后端测试与 uv 锁文件 |
| `frontend/` | `apps/web/` | Vue 产品界面、OpenAPI 快照、生成类型、前端测试与 pnpm 锁文件 |
| `companion/` | `apps/desktop/` | Electron、BOSS Connector、桌面测试、Forge 配置与 pnpm 锁文件 |

根目录继续保留 Compose 文件、Runtime Manifest、环境模板、版本文件、`scripts/`、`tests/e2e/`、`docs/`、`AGENTS.md`、`constitution/`、`specs/` 和 `.ai/`。只迁移这三个应用目录，不同时迁移运维入口或治理结构。

## 非目标

- 不拆分业务模块、不更换技术栈、不升级依赖、不合并锁文件，也不新增 Nx/Turborepo 或统一 Python/Node 包管理器。
- 不改变 API、数据库 Schema、匹配规则、BOSS 选择器、授权、发送、认证或加密协议。
- 不变更 Compose project/service/Volume 名、镜像名称、端口、Electron app/product/executable 名、userData 或 Session partition。
- 不新增 macOS/Linux 桌面交付、自动更新、代码签名或公开发布。
- 不重写 Spec 001～003 的历史路径、候选哈希或验收证据；历史文档通过新旧路径映射阅读。

## 功能与工程需求

### FR-001：应用目录迁移

三个应用完整迁移到目标路径，保留内部模块结构、测试、Dockerfile、构建配置和锁文件。已跟踪源码应可由 Git 识别为移动，业务内容只允许为修正路径而变化。迁移前检查未跟踪和忽略文件；真实配置、缓存、构建产物不得误入提交，不删除用户文件。

### FR-002：运行与构建入口兼容

仓库根目录的 `docker compose` 入口继续有效；同步基础、开发及 Spec 002/003 测试 Compose 的构建上下文与宿主挂载。容器内 `/app`、`/frontend` 等契约不得与宿主迁移机械混改。

同步 CI 的 working-directory、镜像 context、OpenAPI 漂移目标及上传产物路径。发布镜像与安装包身份、Tag 触发方式不变，`compose.desktop.yaml` 继续只引用发布镜像，不依赖源码目录。

### FR-003：桌面资源与契约路径

同步 Electron 源码模式的仓库根目录定位、Forge 发布资源拷贝，以及引用根目录资源的测试。打包模式继续从 `resources/runtime` 读取固定清单，保持路径白名单和 Session 隔离。

OpenAPI 导出在本地目录和既有容器挂载布局下均指向唯一的 `apps/web/openapi.json` 对应文件；生成 TypeScript 契约内容不应因目录移动发生漂移。

### FR-004：脚本与测试路径

同步 `scripts/` 的预检、测试、验收脚本及应用测试中的路径引用。使用既有规范入口，保持隔离 Compose project、单 Worker、合成数据和零真实 BOSS 写入。

只修正因迁移失效的路径断言；不能删除安全断言、降低测试标准或重建一套平行验证框架。

### FR-005：文档与规则同步

README 优先说明产品用途、源码启动、首次使用、配置与目录职责，按 Spec 003 描述统一桌面入口和自动连接，移除过期手动配对与未实现状态。

更新应用 README、测试说明、AGENTS、技术栈目录映射及当前项目记忆中的活动路径，记录本次迁移决策。旧 Spec 与验收原文保持历史含义，不批量替换历史证据。只修改和本次迁移直接相关的文档，不重排整个治理体系。

## 兼容性与回滚

- 既有 `jobpilot_postgres_data`、根目录 `.env`、备份和 Electron userData 原位保留；不进行数据迁移或密钥轮换。
- 数据库、服务、镜像、包名及安装路径身份保持不变，用户无需重新录入资料或登录。
- 新的源码命令使用 `apps/*`；不保留旧目录副本或依赖符号链接维持两套入口。
- 回滚通过恢复本次源码路径和配套配置实现，不操作数据库 Volume、登录 Session 或用户文件。

## 验收标准

- [x] AC-001：三个应用位于目标目录，锁文件和业务逻辑未发生无关变化；根目录保留约定入口。
- [x] AC-002：基础、开发与隔离测试 Compose 可解析，构建上下文、挂载来源和 `.dockerignore` 存在且正确；project/service/Volume/端口身份不变。
- [x] AC-003：OpenAPI 导出和前端生成类型指向正确文件，契约内容无语义漂移；API/Web 受影响构建通过。
- [x] AC-004：Electron 源码资源定位、Forge 资源输入和打包内资源布局检查通过；桌面 TypeScript 构建及相关路径/资源测试通过，不削弱安全检查。
- [x] AC-005：PowerShell 规范脚本、CI 工作目录/构建上下文/产物路径与新目录一致，活动配置不再引用旧源码位置。
- [x] AC-006：在隔离环境中运行必要的关键 Web 闭环；桌面路径用规范资源与运行时探针取证。Windows 打包或运行验证若受宿主限制，明确列为未验证，不能沿用旧候选哈希声称新包通过。
- [x] AC-007：README 命令、模块说明和活动规则使用新路径；历史 Spec 的旧路径通过本 Spec 映射可追溯。
- [x] AC-008：本轮不使用真实账号、真实模型付费调用或 BOSS 写动作；不修改用户配置、数据库、Session 或其他项目资源。

## 验证范围

本次涉及三套应用、构建和发布路径，按 **S3** 处理。批准后由 Plan 固定检查入口和隔离环境，按“路径/资源探针 → 受影响构建与契约 → 必要关键闭环”验证，不为了目录移动机械重跑全部历史门禁。

实施宿主为macOS；Windows/PowerShell边界见下方交付结果。

## 批准记录

- 用户于 2026-11-16 明确回复：“批准 Spec 004，按此方案实施”。
- 批准目录映射、FR-001～FR-005、AC-001～AC-008、兼容性及验证边界；无剩余关键产品问题。
- 实施完成后独立验收；本地 commit 已获本轮任务授权，不推送远端。

## 实施要点

源码迁到`apps/api`、`apps/web`、`apps/desktop`；同步Compose构建上下文与挂载、OpenAPI生成目标、桌面资源定位、脚本和CI工作目录。容器内路径、服务名、端口、数据卷、API及Session身份保持；旧规格中的backend/frontend/companion源码路径按本规格映射阅读。回滚目录和配置必须成组进行，不能只回退源码路径。

## 交付结果

2026-11-16 独立验收 **PASS**，AC-001～008覆盖目录、配置、契约、桌面资源、脚本/CI和文档。160个文件完成迁移，锁文件及契约保持；相关API/Web构建、桌面路径检查、隔离生产栈及关键Web流程通过。

端到端使用macOS本机Chromium访问迁移后生产镜像，不等同CI runner镜像或Windows packaged验证。Windows安装包、PowerShell parser和CI runner未实跑。未读取真实配置或使用真实BOSS；本次文档整理不重跑历史验收。
