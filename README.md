# JobPilot-Agent

面向中文软件工程与 AI 工程岗位求职者的本地求职助手：用证据分析岗位，在用户授权范围内执行 BOSS 求职流程，并跟踪沟通、投递和面试。

## 能做什么

- **评估岗位**：填写经历和技能、粘贴 JD，获得匹配依据、信息缺口、投递建议和面试准备。
- **受控求职自动化**：按搜索范围、时间、门槛、预算和批准模板发现岗位、发起联系、有限回复及跟进。
- **管理求职过程**：通过岗位、消息、日程、我的资料和设置五个入口处理日常求职。
- **桌面统一入口**：安装包内置网页、Python 后端和 SQLite，提供独立 BOSS 工作区、托盘和紧急停止，无需 Docker。

分数是决策辅助，不是录用概率；信息未知不等于能力不足。薪资、面试、Offer、拒绝及个人资料等高风险动作需要用户确认，发送结果不确定时停止自动重试。

## 安装与配置

当前提供 **macOS Apple Silicon（arm64）DMG**。打开 `JobPilotCompanion.dmg`，将应用拖入“应用程序”后启动；无需另外安装 Docker、Python、Node.js 或数据库。应用会自动启动内置服务并打开首页。

本机构建产物位于 `apps/desktop/out/make/JobPilotCompanion.dmg`，约 159 MB，App 约 369 MB，尚未公开发布。当前安装包未进行 Developer ID 签名和公证；已在本机 macOS 26.4 验证，其他 Mac 尚未实测。Windows 独立版后续单独交付。

首次启动会创建本地配置和加密密钥。默认 `LLM_PROVIDER=fake` 返回合成分析，适合演示。要使用真实模型，先从托盘完全退出，再编辑：

```text
~/Library/Application Support/JobPilot Companion/runtime/standalone.json
```

保留原有 `schema` 和 `AUTOMATION_MASTER_KEY`，设置 `LLM_PROVIDER` 为 `openai-compatible`，并填写 `LLM_BASE_URL`、`LLM_MODEL` 和 `LLM_API_KEY`，然后重新启动。模型名以服务商实际支持为准；配置文件不要分享或提交到 Git。

## 首次使用

1. 打开“我的资料”，填写目标岗位、经历和技能；项目、教育和偏好按需补充，未确定的信息保持为空。
2. 在“岗位”中添加职位描述并分析，查看建议和依据。收藏与归档单独管理，投递只分为已投递、已约面、已获 Offer、未通过四个阶段。
3. 在“消息”处理聊天和待确认事项，在“日程”查看近期面试与待办。
4. 如需自动找岗，在“设置”填写岗位条件、城市、运行时间和每日联系上限，再选择“开始求职助手”。首次使用按提示确认规则和首条消息，需要时进入 BOSS 工作区自行登录。

不启用求职助手也可以分析岗位。桌面端发送附件时选择文件并核对接收对象，再确认本次发送；选择文件本身不会发送。浏览器与桌面共用业务页面，本地文件和 BOSS 工作区等能力需要桌面应用。

求职助手默认关闭，不绕过验证码、风控或平台限制。关闭主窗口会进入托盘；从托盘选择“退出 JobPilot”才会停止内置服务，数据库、配置和 BOSS 登录 Session 会保留。

## 数据与备份

数据保存在 `~/Library/Application Support/JobPilot Companion/`；`runtime/` 内是业务数据库、工作流检查点和配置，BOSS Session 单独保存。升级应用不要删除此目录或更换加密密钥。

旧 Docker 版需要先备份并迁移 PostgreSQL 数据，新版检测到旧配置时会提示迁移，不会静默创建空库。本机旧数据已经迁入 SQLite；旧数据库卷、配置和备份保留，迁入后求职助手暂停。

安装包内置导出工具。完全退出后，可用以下命令生成一个新的私有备份文件：

```sh
"/Applications/JobPilotCompanion.app/Contents/Resources/runtime/backend/jobpilot-backend" \
  --migrate export \
  --config "$HOME/Library/Application Support/JobPilot Companion/runtime/standalone.json" \
  --bundle "$HOME/jobpilot-backup.json" --source-stopped
```

备份包含密钥，应私密保存；每次使用新文件名。迁移和回滚步骤见 [Spec 006](specs/spec-006-standalone-desktop/spec.md#数据迁移与回滚)。旧 PostgreSQL 的 `scripts/backup.sh`、`scripts/restore.sh` 不用于 SQLite。

## 开发与维护

前端使用 Vue 3、TypeScript 和 Vite；桌面内置 FastAPI、SQLite 和单一 LangGraph Workflow；Electron 负责桌面生命周期与可见浏览器。网页与 API 由内置后端在 `127.0.0.1:8080` 同源提供，模型通过 OpenAI-compatible 适配器接入。

| 目录 | 内容 |
| --- | --- |
| `apps/web/` | Vue 产品界面、API 类型与前端测试 |
| `apps/api/` | API、评估、自动化规则、数据库迁移与后端测试 |
| `apps/desktop/` | Electron、BOSS Connector、桌面资源与测试 |
| `tests/e2e/` | Web 端到端测试 |
| `scripts/` | 备份恢复、预检、测试与验收入口 |
| `specs/`、`constitution/`、`.ai/` | 规格、技术约定、决策与协作规则 |

源码工具链为 Node.js `24.13.0`、pnpm `11.20.0`、Python `3.13` 和 uv，依赖以锁文件为准。独立桌面构建与隔离验证入口为 `scripts/spec006.py`，通过 `--python` 指定已安装项目依赖的 Python 环境；详细命令见 [Spec 006 构建与维护](specs/spec-006-standalone-desktop/spec.md#构建与维护)。

Docker/PostgreSQL 保留用于开发、既有 CI 和旧数据迁移。开发者可复制 `.env.example` 为 `.env`，配置独立加密密钥和模型后，在仓库根目录运行：

```sh
docker compose up -d --build
docker compose ps
docker compose logs -f backend
```

Web 默认位于 [127.0.0.1:8080](http://127.0.0.1:8080)，与正常桌面共用端口，不能同时启动。热更新使用 `docker compose -f compose.yaml -f compose.dev.yaml up -d --build`；测试使用隔离环境，入口见 [测试说明](tests/README.md) 和对应 Spec 的实施要点。

开发约定见 [AGENTS.md](AGENTS.md)，技术细节见 [技术栈](constitution/tech-stack.md)。

## 项目状态

[Spec 001～006](specs/README.md) 已完成岗位评估、受控自动化、统一桌面体验、目录重组、产品瘦身和无 Docker 的 Mac 独立桌面。[Spec 006 交付结果](specs/spec-006-standalone-desktop/spec.md#交付结果) 包含 SQLite 迁移、源码外受限环境中的安装包运行、消息与日程及生命周期；正式本机数据迁移和启动已完成。

仓库保留真实 BOSS 只读验证与单动作授权 Smoke 的历史证据；平台页面可能变化，历史通过不代表当前兼容性已重新验证。本次独立桌面验收使用合成数据，没有真实发送。

## 贡献与许可证

欢迎通过 [Issues](https://github.com/shi-YangYang/jobpilot-agent/issues) 提交问题和建议。行为变化先明确 Spec，验证范围与改动风险相称。项目采用 [MIT License](LICENSE)。
