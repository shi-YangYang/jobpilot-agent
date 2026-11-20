# JobPilot-Agent

面向中文软件工程与 AI 工程岗位求职者的本地求职助手：用证据分析岗位，在用户授权范围内执行 BOSS 求职流程，并跟踪沟通、投递和面试。

## 能做什么

- **评估岗位**：填写经历和技能、粘贴 JD，获得匹配依据、信息缺口、投递建议和面试准备。
- **受控求职自动化**：按搜索范围、时间、门槛、预算和批准模板发现岗位、发起联系、有限回复及跟进。
- **管理求职过程**：通过聊天、岗位、消息、日程、我的资料和设置处理日常求职。
- **桌面统一入口**：安装包内置网页、Python 后端和 SQLite，提供独立 BOSS 工作区、托盘和紧急停止，无需 Docker。

分数是决策辅助，不是录用概率；信息未知不等于能力不足。薪资、面试、Offer、拒绝及个人资料等高风险动作需要用户确认，发送结果不确定时停止自动重试。

## 安装与配置

当前提供 **macOS Apple Silicon（arm64）DMG**。打开 `JobPilotCompanion.dmg`，将应用拖入“应用程序”后启动；无需另外安装 Docker、Python、Node.js 或数据库。应用会自动启动内置服务并打开首页。

本机构建产物位于 `apps/desktop/out/make/JobPilotCompanion.dmg`，约 156 MB，App 约 359 MB，尚未公开发布。当前安装包未进行 Developer ID 签名和公证；已在本机 macOS 26.4 验证，其他 Mac 尚未实测。Windows 独立版后续单独交付。

首次启动使用本地规则生成回复。要在独立桌面版接入模型，进入「设置 → 模型」，选择 OpenAI-compatible 服务，填写服务地址和 API Key。点击「获取模型」并选择模型 ID，测试连接后保存，再从托盘退出并重新启动。

模型列表来自当前服务，也可直接输入 ID。密钥仅保存在本机私有配置中，不会回显；同一服务下留空保留已存密钥，更换地址需要重新填写。获取模型和测试连接都不会自动保存；测试使用最小请求，不包含求职资料。

## 首次使用

1. 打开“我的资料”，填写目标岗位、经历和技能；项目、教育和偏好按需补充，未确定的信息保持为空。
2. 在“聊天”输入“帮我找上海的后端岗位”，助手会直接搜索并列出岗位。条件没说全时，在对话里补充即可。想分析某个岗位，可以点输入框底部的“＋ → 分析岗位”并选择岗位。聊天记录和进度会在重启后保留。
3. 在“消息”处理聊天和待确认事项，在“日程”查看近期面试与待办。
4. 如需按规则联系招聘者，在“设置 → 求职助手”填写条件、运行时间和每日联系上限，再选择“开始求职助手”。设置好首联消息模板，需要登录时打开 BOSS 工作区。Agent 的联系、回复和跟进建议进入现有待确认流程；消息模板和通用桌面操作分别位于设置子菜单。

也可手动添加职位描述并分析，查看建议和依据。收藏与归档单独管理，投递分为已投递、已约面、已获 Offer、未通过四个阶段。桌面端发送附件时选择文件并核对接收对象，再确认本次发送；选择文件本身不会发送。浏览器与桌面共用业务页面，本地文件和 BOSS 工作区等能力需要桌面应用。

求职助手默认关闭，不绕过验证码、风控或平台限制。关闭主窗口会进入托盘；从托盘选择“退出 JobPilot”才会停止内置服务，数据库、配置和 BOSS 登录 Session 会保留。

## 数据与备份

数据保存在 `~/Library/Application Support/JobPilot Companion/`。业务数据库、工作流检查点和配置位于 `runtime/`，BOSS 登录会话单独保存。新版直接在本地数据库保存聊天和岗位内容，能够读取数据库或备份的人也能读取这些记录。

从此前的试用版首次升级时，程序会删除旧版按业务主密钥加密的聊天、自动化记录及相关依赖，保留可以独立使用的岗位、个人资料和设置。以后重启会保留新版写入的记录。

旧 Docker 版需要先备份并迁移 PostgreSQL 数据，新版检测到旧配置时会提示迁移，不会静默创建空库。本机旧数据已经迁入 SQLite；旧数据库卷、配置和备份保留，迁入后求职助手暂停。

安装包内置导出工具。完全退出后，可用以下命令生成一个新的私有备份文件：

```sh
"/Applications/JobPilotCompanion.app/Contents/Resources/runtime/backend/jobpilot-backend" \
  --migrate export \
  --config "$HOME/Library/Application Support/JobPilot Companion/runtime/standalone.json" \
  --bundle "$HOME/jobpilot-backup.json" --source-stopped
```

备份可能包含聊天正文、个人资料和模型凭证，请私密保存并使用新的文件名。旧 PostgreSQL 的 `scripts/backup.sh`、`scripts/restore.sh` 仅适用于 PostgreSQL。

## 开发与维护

前端使用 Vue 3、TypeScript 和 Vite；桌面内置 FastAPI、SQLite 和 LangGraph。一个主 Agent 根据目标、工具结果和反馈选择下一步，岗位评估沿用原工作流；Electron 负责桌面生命周期与可见浏览器。网页与 API 由内置后端在 `127.0.0.1:8080` 同源提供，模型通过 OpenAI-compatible 适配器接入。

| 目录 | 内容 |
| --- | --- |
| `apps/web/` | Vue 产品界面、API 类型与前端测试 |
| `apps/api/` | API、目标 Agent、评估、自动化规则、数据库迁移与后端测试 |
| `apps/desktop/` | Electron、BOSS Connector、桌面资源与测试 |
| `tests/e2e/` | Web 端到端测试 |
| `scripts/` | 备份恢复、预检、测试与验收入口 |
| `specs/`、`constitution/`、`.ai/` | 规格、技术约定、决策与协作规则 |

源码工具链为 Node.js `24.13.0`、pnpm `11.20.0`、Python `3.13` 和 uv，依赖以锁文件为准。独立桌面构建与隔离验证入口为 `scripts/spec006.py`，通过 `--python` 指定已安装项目依赖的 Python 环境；详细命令见 [Spec 006 构建与维护](specs/spec-006-standalone-desktop/spec.md#构建与维护)。

GitHub Actions 会在 Pull Request 和 `main` 上执行容器质量门禁与 Windows 桌面源码检查；`main` 推送及版本标签还会在 macOS arm64 Runner 上构建、审计独立 DMG，并保留 14 天的未签名候选和 SHA-256 清单。版本标签在上述门禁通过后发布版本化后端、前端容器镜像。流水线不会公开发布 DMG；Windows 独立安装包、macOS 签名与公证仍待后续完成。

桌面开发版使用 Docker Desktop。安装 `apps/desktop` 的依赖并启动 Docker Desktop 后，在项目根目录运行 `npm start`。首次启动会从 `.env.example` 创建 `.env`。已有 `.env` 时直接使用其中的配置，包括自定义的 PostgreSQL 连接。

源码中的只读搜岗已接入无头浏览器：在专用 BOSS 窗口登录并关闭后，新搜索任务无需保持该窗口可见。运行时需本机安装 Chrome／Edge，或已有匹配的 Playwright Chromium；不会自动下载浏览器，也不会回退为纯协议读取。此路径仍待真实 BOSS 兼容性验证，现有 App／DMG 尚未更新。

单独开发 Web 和后端时，可在项目根目录管理 Docker Compose 服务：

```sh
docker compose up -d --build
docker compose ps
docker compose logs -f backend
```

Web 默认位于 [127.0.0.1:8080](http://127.0.0.1:8080)，与正常桌面共用端口，不能同时启动。热更新使用 `docker compose -f compose.yaml -f compose.dev.yaml up -d --build`；测试使用隔离环境，入口见 [测试说明](tests/README.md) 和对应 Spec 的实施要点。

开发约定见 [AGENTS.md](AGENTS.md)，技术细节见 [技术栈](constitution/tech-stack.md)。

## 项目状态

[功能规格](specs/README.md) 收录岗位评估、受控自动化、独立桌面和 Agent 聊天等已交付功能。当前版本已移除业务主密钥，本机 App 和 DMG 已更新。[数据升级说明](specs/spec-010-remove-automation-master-key/spec.md#交付结果)

仓库保留真实 BOSS 只读验证与单动作授权 Smoke 的历史证据；平台页面可能变化，历史通过不代表当前兼容性已重新验证。本次 Agent 与模型设置验收使用合成数据及本机兼容模型服务，没有真实 BOSS 发送或 DeepSeek 在线调用。

## 贡献与许可证

欢迎通过 [Issues](https://github.com/shi-YangYang/jobpilot-agent/issues) 提交问题和建议。行为变化先明确 Spec，验证范围与改动风险相称。项目采用 [MIT License](LICENSE)。
