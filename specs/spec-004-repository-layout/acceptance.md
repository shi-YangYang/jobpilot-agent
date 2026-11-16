# Spec 004 独立验收

**结论：PASS。** 2026-11-16，独立验收 Agent；风险级别 **S3**。验收对象为 `main@532a177` 之上的已暂存迁移候选，未 commit/push。本轮只写本文件，未修改业务代码、配置或测试。

通过范围是批准的应用目录迁移、活动入口与文档，以及隔离生产栈的关键 Web 流程。**未生成或运行 Windows 安装包，未实跑 PowerShell/Windows CI；不代表这些平台已重新通过。**

## AC 与证据

| AC | 结论 | 独立证据与复用范围 |
| --- | --- | --- |
| AC-001 | PASS | 独立逐文件比较 HEAD 旧路径与当前新路径：160 个文件全部到位，151 个逐字节不变；其余 9 个仅涉及 README、导出目标、桌面资源定位和对应测试。三个旧目录均不存在，根入口保留。三个锁文件与 Electron package 逐字节不变。 |
| AC-002 | PASS | 审阅四组 Compose 差异，仅调整宿主 build context/bind source；容器路径、服务、镜像、Volume 和端口字段未改。复用实施阶段四组配置逐字段对比证据。本轮生产配置实际解析、上下文与 `.dockerignore` 检查通过，并一次启动至三个服务 Healthy。 |
| AC-003 | PASS | 独立比较 OpenAPI 与生成 TS 均与 HEAD 对应旧路径逐字节相同；导出代码正确区分 `/app` + `/frontend` 与 `apps/api` + `apps/web`。复用两种实际布局导出、契约生成及 API/Web 构建结果；本轮核对并使用报告最终 runtime 镜像，未重建。 |
| AC-004 | PASS | 审阅源码根定位、Forge 三个固定资源输入、packaged `resources/runtime` 和新增资源测试；白名单、失败关闭、Session 隔离未削弱。复用 5 文件/40 项资源、安全及脚本探针和桌面 TS build，已核阅原日志。本轮修改的 6 个桌面 TS/CJS 文件定向 Prettier 检查通过。 |
| AC-005 | PASS | 独立审阅 CI working-directory、契约漂移目标、构建 context、上传路径和六个 PowerShell 脚本；活动路径检索未发现旧源码入口遗留。服务/API 中的 backend/frontend/companion 标识按兼容性要求保留。PowerShell parser 和 Windows workflow 未实跑，按已批准宿主边界披露。 |
| AC-006 | PASS | 单 Worker 执行既有岗位评估完整场景，1 passed；覆盖画像、岗位创建、证据分类、非法修正拒绝及零修正副作用、进度日期保留、人工修正、重评与历史结果保留、删除。桌面路径证据复用 AC-004；Windows packaged 未验证，未使用历史包哈希作本次证明。 |
| AC-007 | PASS | 审阅根及应用 README、测试说明和活动规则；源码启动、自动连接、目录说明使用新路径，所检查活动文档本地链接均可解析。暂存差异未改写 Spec 001～003 及旧 Decision/验收原文，Spec 004 提供映射。 |
| AC-008 | PASS | 本轮只使用 `jobpilot-spec004-acceptance`、独立 PostgreSQL Volume、Fake Provider、空 API Key、合成画像/JD/密钥和单 Worker。未读取真实 `.env`，未启动 BOSS/真实模型；临时 override 移除用户 backups 挂载。自有容器、Volume、网络及下载进程已清理，未修改用户配置、Session 或其他项目资源。 |

## 实际验证与平台等价调整

独立证据保存在 `/tmp/jobpilot-spec004-acceptance/`。最早保存的格式检查日志为 17:05:42；G4 环境准备始于 17:06:52，清理于 17:17:33 完成（北京时间）。最初上下文读取和差异审阅未单独计时；报告整理在清理之后完成。

| 检查 | 命令或输入 | 实际结果、耗时与证据 | 失效条件 |
| --- | --- | --- | --- |
| 差异及身份 | `git diff --cached -M`、`git diff --cached --check`；Python 比较 HEAD 原路径字节、根模板和活动文档链接 | 通过；身份核对约 1.2s，差异审阅未单独计时。根 `compose.desktop.yaml`、`runtime-manifest.json` 和两个环境模板逐字节未变 | 迁移文件、Compose、身份字段或文档变化 |
| 定向 formatter | Node 24.13.0 / pnpm 11.20.0，`pnpm --dir apps/desktop exec prettier --check forge.config.cjs src/main.ts src/resources.ts tests/resources.spec.ts tests/runtime-manifest.spec.ts tests/spec003-scripts.spec.ts`；另检查 `src/runtime-manifest.ts` | 两次调用约 0.5s，全部通过；首次命令额外包含未变的 resources.ts，补充命令未重复已通过文件。`desktop-format.log` 及验收工具输出 | 对应文件或格式配置变化 |
| G4 预检 | `compose.sh --profile test config --format json`；镜像 inspect、端口与资源所有权检查 | 通过；配置含 Fake、1 Worker、独立 Volume，DB 不暴露宿主端口。18080 空闲，原 project 无容器/卷，构建上下文和 ignore 存在。`config.json` | 环境、镜像、端口或编排变化 |
| 生产栈启动 | `compose.sh up -d --no-build --wait db backend frontend` | 一次成功，约 14s；三个服务 Healthy。`stack-up.log`、`healthy-stack.txt` | runtime 镜像或运行配置变化 |
| Web G4 | 既有 `tests/e2e/job-evaluation.spec.ts` 的 `complete evaluation, evidence, tracking, correction, reevaluation and deletion`，`--workers=1` | **1 passed**；完整调用约 6s，Playwright 5.1s、场景 4.7s。`web-g4.log`、`runner/playwright-report/` | 用例、业务、契约、运行镜像或浏览器环境变化 |
| 清理 | `compose.sh down --volumes --remove-orphans`，随后按 project label 查询容器和卷；确认自有下载进程退出 | 约 0.7s；容器/卷列表为空，独立网络已删除；两个下载进程退出码 130，均由本轮主动取消。`cleanup.log` | 后续启动本 project |

`compose.sh` 只包装仓库根 `compose.yaml`，显式指定 `--project-name jobpilot-spec004-acceptance --env-file .env.example` 和临时 override；固定合成数据库连接、Fake、空模型 Key、合成加密密钥、单 Worker 与 18080 端口。override 仅选择隔离镜像/报告目录，并排除用户 backups 挂载。

复用镜像实际 ID：

- API：`jobpilot-spec004-api-runtime:local`，`sha256:a919c2024f405b5a70e8faf62bcdd3b68045e5a52b919493cb16efb5e37f639e`。
- Web：`jobpilot-spec004-web-runtime:local`，`sha256:991957ddcf56561b93b1bc160408ea201c9b727630cba62ba7a201e990c361fd`。

原计划构建既有 E2E Docker runner，首次 Playwright 基础层约 821 MB 下载持续缓慢；宿主 Playwright 1.62.1 要求的 Chromium revision 1234 未缓存，随后尝试只下载精确 headless shell，也较慢。协调者明确允许采用现有 Chromium 执行此次迁移 smoke：最终使用 **Playwright 1.62.1 + Chromium revision 1243（Google Chrome for Testing 153.0.8010.12）**，连接同一隔离生产栈。临时目录中的原 config/spec/package 与仓库逐字节一致，仅增加一份 config 指定浏览器 executablePath；使用 Playwright 新临时 profile，未读取日常浏览器登录态。

宿主入口为临时 runner 目录内：

```sh
CI=true PLAYWRIGHT_BASE_URL=http://127.0.0.1:18080 \
  /tmp/jobpilot-spec004-impl/toolchain/node_modules/node/bin/node \
  /Users/yang/project/jobpilot-agent/apps/desktop/node_modules/playwright/cli.js \
  test -c host.config.ts job-evaluation.spec.ts \
  --grep 'complete evaluation, evidence, tracking, correction, reevaluation and deletion' \
  --workers=1
```

首次宿主选择命令因 grep 首尾锚点不匹配 Playwright 完整标题而报 `No tests found`，没有运行测试；浏览器文件名也在启动前由目录列表纠正。记录原因后，仅修正临时选择参数/可执行路径，再执行上面的唯一实际场景。详情为 `host-selection-preflight.log` 和 `host-selection-note.txt`。没有产品失败、没有重跑已通过场景。

此 G4 证明 macOS Chromium 经 HTTP 访问迁移后生产镜像的关键 Web 闭环，**不等同 CI runner 镜像构建/运行、精确 revision 1234 或 Windows packaged 验证**。两条未完成下载在通过后均取消，没有把下载或构建未完成项计为 PASS。

## 停止与限制

所有阻塞性 AC 在批准范围内满足，无本次迁移直接相关的未解决缺陷。未重复有效的 API/Web 构建、组件全量检查、桌面 TS build 或 40 项探针；未执行全历史回归、真实 G5/G6、Windows 打包/运行、PowerShell parser、发布、commit 或 push。保留日志、测试报告与可复用镜像；验收自有运行资源已清理，完成后停止。
