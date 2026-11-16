# JobPilot-Agent

面向中文软件工程与 AI 工程岗位求职者的本地求职助手：用证据分析岗位，在用户授权范围内执行 BOSS 求职流程，并跟踪沟通、投递和面试。

## 能做什么

- **评估岗位**：填写结构化画像、粘贴 JD，获得职责分析、匹配依据、信息缺口、投递建议和面试准备。
- **受控求职自动化**：按搜索范围、时间、门槛、预算和批准模板发现岗位、发起联系、有限回复及跟进。
- **管理求职过程**：统一查看岗位进度、加密沟通记录、待审批事项、日历、通知和统计。
- **桌面统一入口**：Electron 启动并管理本项目 Docker 服务，提供独立 BOSS 工作区、托盘和紧急停止。

分数是决策辅助，不是录用概率；信息未知不等于能力不足。薪资、面试、Offer、拒绝及个人资料等高风险动作需要用户确认，发送结果不确定时停止自动重试。

## 从源码启动

桌面交付范围为 **Windows 11 x64**。准备 Docker Desktop、Node.js `24.13.0` 和 pnpm `11.20.0`，先启动 Docker Desktop。仓库中的桌面候选未签名；macOS/Linux 尚未纳入桌面交付范围。

在 PowerShell 中执行：

```powershell
git clone https://github.com/shi-YangYang/jobpilot-agent.git
Set-Location jobpilot-agent
Copy-Item .env.example .env
```

首次配置时生成一个本地加密密钥：

```powershell
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))"
```

把输出填入根目录 `.env` 的 `AUTOMATION_MASTER_KEY`。已有数据的安装应继续使用原密钥，不能重新生成后覆盖。

安装桌面依赖并启动：

```powershell
Set-Location apps/desktop
corepack pnpm install --frozen-lockfile
corepack pnpm start
```

应用会检查并启动 Docker 业务核心、自动连接桌面服务，然后在主窗口显示产品界面，无需手动配对。启动失败时按窗口提示恢复 Docker、端口或配置。

默认 `LLM_PROVIDER=fake` 使用合成分析结果，适合演示。真实评估需在根目录 `.env` 配置 `LLM_PROVIDER=openai-compatible`、`LLM_BASE_URL`、`LLM_MODEL` 和 `LLM_API_KEY`，模型名以所选服务支持的名称为准。配置和密钥不要提交到 Git。

## 首次使用

1. 打开“我的画像”，填写已确认的经历、技能和偏好，未确定的信息保持为空。
2. 在岗位页粘贴 JD，查看分析、证据和建议；可以保存进度、修正信息并重新评估。
3. 如需自动化，在设置中确认风险，配置搜索任务、时段、预算和模板，再进入 BOSS 工作区自行登录并启用 Connector。

Connector 默认关闭，不绕过验证码、风控或平台限制。关闭主窗口会进入托盘；从托盘选择“退出 JobPilot”才会停止本项目服务，数据库、配置和 BOSS 登录 Session 会保留。

## 开发与维护

前端使用 Vue 3、TypeScript 和 Vite；后端使用 FastAPI、PostgreSQL 和单一 LangGraph Workflow；Electron 负责桌面生命周期与可见浏览器。业务状态保存在后端，模型通过 OpenAI-compatible 适配器接入。

| 目录 | 内容 |
| --- | --- |
| `apps/web/` | Vue 产品界面、API 类型与前端测试 |
| `apps/api/` | API、评估、自动化规则、数据库迁移与后端测试 |
| `apps/desktop/` | Electron、BOSS Connector、桌面资源与测试 |
| `tests/e2e/` | Web 端到端测试 |
| `scripts/` | 备份恢复、预检、测试与验收入口 |
| `specs/`、`constitution/`、`.ai/` | 规格、技术约定、决策与协作规则 |

在仓库根目录可运行以下命令。先完成上述 `.env` 配置；Web 入口用于开发和故障恢复：

```sh
docker compose up -d --build
docker compose ps
docker compose logs -f backend
```

Web 默认位于 [127.0.0.1:8080](http://127.0.0.1:8080)。热更新使用 `docker compose -f compose.yaml -f compose.dev.yaml up -d --build`；测试必须使用隔离环境，具体入口见 [测试说明](tests/README.md) 和对应 Spec 的 Plan。

备份及恢复入口为 `scripts/backup.sh` 和 `scripts/restore.sh`，文件放在 `backups/`；恢复会要求确认。开发约定见 [AGENTS.md](AGENTS.md)，技术细节见 [技术栈](constitution/tech-stack.md)。

## 项目状态

[Spec 001～003](specs/README.md) 已完成岗位评估、受控自动化和统一桌面体验。仓库保留真实 BOSS 只读验证与单动作授权 Smoke 的历史证据；平台页面可能变化，历史通过不代表当前兼容性已重新验证。Windows 安装包仍未签名，公开发布前需要新的发布候选验证。

## 贡献与许可证

欢迎通过 [Issues](https://github.com/shi-YangYang/jobpilot-agent/issues) 提交问题和建议。行为变化先明确 Spec，验证范围与改动风险相称。项目采用 [MIT License](LICENSE)。
