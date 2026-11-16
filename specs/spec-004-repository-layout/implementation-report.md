# Spec 004 实施报告

2026-11-16，唯一实施 Agent，基线 `main@532a177`。风险级别 **S3**。实施及适用 G1～G3 已完成；最终独立 PASS 及平台边界见[验收记录](acceptance.md)，本文只记录实施阶段证据。未 commit、push、切换分支或修改实际暂存区。

## 实际变更

- 160 个跟踪文件从 backend/frontend/companion 完整移动到 apps/api、apps/web、apps/desktop。151 个文件逐字节不变；其余 9 个为两个应用 README、OpenAPI 导出、桌面源码/Forge 资源路径和相关测试。临时索引识别 159 个 rename，API README 因命令修订较多显示为删除/新增。
- 根 Compose 的构建上下文和宿主挂载、CI 的工作目录/上传目录/发布 context、六个 Spec002/003 PowerShell 脚本同步到新路径。容器 `/app`、`/frontend` 和运行身份保持。
- OpenAPI 导出显式区分 `/app` 容器目录与源码 `apps/api`：前者写 `/frontend/openapi.json`，后者写同级 `apps/web/openapi.json`。
- 桌面 source 模式通过 `resolveRuntimeDirectory` 从 apps/desktop 向上两级定位仓库根；packaged 模式继续固定使用 `resources/runtime`。Forge 的三个资源输入向上两级，实际复制探针覆盖两个输出目录、内容一致及没有额外配置文件。
- README、应用 README、tests/README、AGENTS、技术栈和三个活动 Agent 规则/提示同步路径；PROJECT_MEMORY 增加布局映射。测试说明使用独立 project、合成配置、Fake Provider，并保留失败退出码。历史 Spec001～003、旧 Decision/验收证据未改写。

## 不变量与证据

| 不变量 | 实际证据 |
| --- | --- |
| APP-PATH | 三个旧目录不存在；160 个原跟踪文件均有新位置；活动源码路径搜索无遗留。临时索引 diff/check 通过，真实 index 未改 |
| IDENTITY | base/dev/spec002/spec003 的 Compose JSON 与移动前快照比较，只允许宿主路径映射；其余所有字段完全相同，包括服务、镜像、Volume、端口和 project。Electron package/lock、runtime-manifest、compose.desktop、Session 代码不变 |
| CONTRACT | 两种实际目录布局运行导出后生成 TS；OpenAPI 与 schema.d.ts 均与基线逐字节相同，三个锁文件未变 |
| RESOURCES | 40 项桌面资源、manifest、运行时、安全、规范脚本测试通过；Forge 实际复制读取根资源，source/packaged 资源定位通过；已有白名单/失败关闭和 Session 断言保留 |
| DATA | 仅使用 jobpilot-spec004-impl 与一次性合成环境；未读取用户 .env，未启动真实 BOSS 或模型调用，未启动主数据库或 Worker，未动备份、用户数据或 Session |

原始风险是目录深度与宿主路径改变，而非业务逻辑缺陷。正常与边界覆盖 source/packaged 模式、两个 package 输出路径、固定资源清单、非法 manifest/服务/路径失败关闭及原有桌面安全断言。同类路径检索范围为 Compose、CI、scripts、apps 的源码/测试和活动文档。数据库写入与发送行为不变，未重跑其全部历史用例。

## G0 环境

macOS arm64；Docker 29.7.2、Compose 5.5.1；Docker 10 CPU、约 7.75 GiB RAM，宿主可用磁盘约 483 GiB。开始时无运行容器；8080/8000/5432/5173 未被占用。本阶段不映射宿主端口。

首次检查时三个应用无未跟踪/忽略文件，协调者已有文档修改全部保留。四组 Compose 配置与各构建上下文的 `.dockerignore` 均存在；固定 uv 0.11.2、Python 3.13.12、Node 24.13.0、nginx 1.29.5、PostgreSQL 17.8 基础镜像已成功拉取。API/Web 原始构建上下文约 550/644 kB。

宿主默认 Node 24.20.0、pnpm 12.17.0 与声明不同，因此验证改用 `/tmp/jobpilot-spec004-impl/toolchain` 的 **Node 24.13.0、pnpm 11.20.0**；容器使用 Dockerfile 的锁定版本。未改 engines、依赖或锁文件。宿主缺少 pwsh/uv；uv 使用 dev 容器，PowerShell 运行验证未执行。

## 验证账本

日志目录为 `/tmp/jobpilot-spec004-impl/`，均为本轮非敏感临时证据。时间为北京时间；上下文读取未单独计时，最早保存的 G0 配置时间为 16:47:43，实施工程检查和清理截至 16:58:45。下表耗时是命令墙钟或日志写入区间，短命令没有独立计时的明确标注。

| Gate | 实际命令/输入 | 结果与证据 | 墙钟 | 失效条件 |
| --- | --- | --- | --- | --- |
| G0/G1 Compose | `docker compose --project-name jobpilot-spec004-impl --env-file .env.example -f compose.yaml [-f compose.dev/spec002/spec003.yaml] config --format json` | 四组均可解析；before/after JSON 只存在批准的路径差异；上下文/挂载存在 | 比较约 0.24s；16:51:17 | Compose 或目录布局变化 |
| G1 desktop | 精确工具链 `pnpm --dir apps/desktop exec vitest run tests/resources.spec.ts tests/runtime-manifest.spec.ts tests/desktop-runtime.spec.ts tests/desktop-security.spec.ts tests/spec003-scripts.spec.ts` | 5 文件、40 项通过；desktop-g1.log | 约 1.4s；16:55:37–39 | 桌面路径/资源/脚本或相关测试变化 |
| G2 API exporter | dev Backend 的 `uv run ruff check scripts/export_openapi.py` 和 `uv run ruff format --check scripts/export_openapi.py` | 均通过，仅检查修改文件 | 两命令约 0.75s | exporter 变化 |
| G2/G3 desktop | 精确工具链 `pnpm --dir apps/desktop build` | `tsc -p tsconfig.json` exit 0；desktop-build.log | 工具调用约 1s；16:56:26 | 桌面 TS/配置变化 |
| G3 dev images | base + spec003 + 临时独立镜像 override，`build backend frontend` | 两镜像成功；dev-build.log | 约 71.9s；16:51:44–16:52:56 | Dockerfile/锁文件/构建输入变化 |
| G3 OpenAPI 容器布局 | 相同 dev Compose，`run --rm --no-deps --entrypoint uv backend run python -m scripts.export_openapi` | `/app` + `/frontend` 实际成功；openapi-container.log | 约 3s；16:53:23–27 | exporter/Schema/挂载变化 |
| G3 OpenAPI 源码布局 | `docker run --rm --name jobpilot-spec004-impl-openapi-source --entrypoint /app/.venv/bin/python`，API 只读挂载 `/source/apps/api`，Web 挂载 `/source/apps/web`，workdir `/source/apps/api`，同一 dev image 执行 `-m scripts.export_openapi` | 实际源码目录关系成功；openapi-source.log。使用容器解释器是因宿主没有 uv，不依赖 `/app` 源码位置 | 小于 1s；16:53:27 | 同上 |
| G3 Web contract | dev Compose `run --rm --no-deps --entrypoint pnpm frontend openapi:generate` | 成功；web-contract.log；生成文件与 HEAD 对应旧路径逐字节相同 | 约 41.3s，含依赖恢复；16:53:25–16:54:06 | Schema/生成器/锁文件变化 |
| G3 runtime images | base + 独立镜像 override，`build backend frontend`；清理本轮 Web 缓存后仅 `build frontend` | API runtime 与最终 Web runtime 成功；runtime-build.log、runtime-web-clean-build.log。Web build 包含 vue-tsc 和 Vite；仅有既有 bundle size 提示 | 初次约 10.7s；最终 Web 5.55s，16:58:39–45 | 构建输入变化 |
| G3 scripts/CI | 既有 spec003-scripts 探针、活动路径搜索、CI/PS 差异审阅 | 路径与新目录一致；未执行 PowerShell parser/Windows 工作流 | 包含在 G1 与 diff 审阅中，未单独计时 | scripts/CI 变化 |
| 最终 diff/身份 | 临时 GIT_INDEX_FILE 的 rename/diff-check、原文件映射逐字节比较、锁文件/契约哈希比较 | 通过；rename-review.txt、diff-check.log；历史 Spec 未改 | 约 2s，不含首次缓存误入临时索引的检查 | 文件变化 |
| G4 | 独立验收 Agent 所有 | 实施阶段未执行；后续独立 G4 结果见验收记录 | 0 | 验收自行取证 |

## 环境问题与处理

1. Desktop install 首次停在公开 electron/node-gyp 的 SSH clone。按 CI 做进程级 HTTPS rewrite 后，直连 GitHub 返回 HTTP2 framing error，curl 也确认直连超时。使用已配置的 macOS 系统代理 `127.0.0.1:7897`，仅对此进程增加 Git `http.proxy` 和 `http.version=HTTP/1.1` 后 frozen install 在 5.1s 完成。未改全局 Git/网络配置；下载失败后的重试均有连接方式变化。一次过早执行格式命令触发自动 install，发现后立即取消，未将其作为检查结果。
2. Web 契约命令绕过正常 entrypoint 后，pnpm 在宿主挂载生成 `.pnpm-store`（263 MiB），使首次 Web runtime context 达 223 MB，并导致临时索引 whitespace 检查失败。确认全部是本轮生成缓存后已删除；真实 index 未受影响。只重建受影响的 Web runtime，最后采用下表新摘要；API/desktop/契约检查没有因此重跑。规范 entrypoint 的 `--store-dir /tmp/pnpm-store` 不存在该问题，后续应沿用该入口或显式指定临时 store。

## 可复用镜像与资源清理

| 镜像 | 本轮最终 ID |
| --- | --- |
| jobpilot-spec004-api-dev:local | sha256:b8de203730f47437c41eecee0f3b568e60d73a01738fb4acc950bfbafc84de25 |
| jobpilot-spec004-web-dev:local | sha256:e7bcfdf9af2b1f5faac83bc79995b71fa4a2705a0275ff8095b7c13179630d8f |
| jobpilot-spec004-api-runtime:local | sha256:a919c2024f405b5a70e8faf62bcdd3b68045e5a52b919493cb16efb5e37f639e |
| jobpilot-spec004-web-runtime:local | sha256:991957ddcf56561b93b1bc160408ea201c9b727630cba62ba7a201e990c361fd |

验收使用 `jobpilot-spec004-acceptance`，复用两个 runtime 镜像，启动时不重建；E2E runner 尚未构建，由验收使用既有 `tests/e2e` Dockerfile。临时 runtime override 位于上述日志目录，只改变 image 标签。产品 image 标签未覆盖。

已执行本轮 project 的 `down --volumes --remove-orphans`（约 0.6s）；确认本轮容器和 Volume 列表为空。删除的三个 Volume 仅为本轮空 PostgreSQL 卷与两套依赖缓存；未启动数据库。Forge 测试的合成输出目录由 finally 清理。保留用于验收的镜像、忽略的 desktop node_modules/dist、临时工具链和日志；未删除用户文件或其他项目资源。

## AC 对应与限制

| AC | 实施证据/剩余项 |
| --- | --- |
| AC-001 | 160 个文件迁移到唯一位置；业务模块、三个锁文件不变，根入口保留 |
| AC-002 | 四组 Compose G1、上下文及挂载检查通过；非路径配置逐字段相同 |
| AC-003 | 两种导出布局、契约字节比较、API/Web dev/runtime 构建通过 |
| AC-004 | source/packaged 资源定位、Forge 复制、安全探针及桌面 TS 构建通过 |
| AC-005 | CI/脚本路径已改，规范脚本探针通过；pwsh/Windows CI 未实跑 |
| AC-006 | 桌面路径探针完成；关键 Web G4 由后续独立验收完成。macOS 未生成或运行新的 Windows 安装包，不复用历史包哈希声称通过 |
| AC-007 | README/活动规则使用新路径；历史文档保持原文并由 Spec004 映射 |
| AC-008 | 隔离、Fake、零真实平台/模型动作；自有资源已清理 |

不执行全量历史后端/前端/Connector 测试，不执行真实 G5/G6、Windows 打包/运行、发布、commit 或 push。未变的业务逻辑无需因纯移动重复全量回归；后续独立验收已补齐批准的关键 Web 闭环和独立审阅证据，范围与平台限制见验收记录。
