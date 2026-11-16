# Spec 004 实施计划

依据已批准 [Spec](spec.md)。风险级别 S3：跨三个应用及构建/发布路径，验证以路径、资源、契约和必要闭环为主。

## 迁移顺序

1. G0 检查工作区、忽略文件、Docker/端口/镜像、工具链及测试所有权；记录基线与锁文件摘要。
2. 将 `backend`、`frontend`、`companion` 分别迁移到 `apps/api`、`apps/web`、`apps/desktop`，保留内部结构和用户文件。
3. 同步 Compose 宿主路径、CI、PowerShell 脚本、OpenAPI 导出与测试/构建引用。容器内路径、服务/镜像/Volume 名不机械改名。
4. 同步 Electron 源码根目录定位和 Forge 的根资源路径；打包模式固定的 `resources/runtime`、应用身份、userData 与 Session 不变。
5. 更新活动 README、AGENTS 路径表、技术栈和测试说明；历史 Spec 001～003、验收及旧 Decision 原文不改。
6. G1 通过后运行受影响 G2/G3；形成实施报告，由新独立验收 Agent 负责 G4。

## 直接影响文件

- 根 `compose.yaml`、`compose.dev.yaml`、`compose.spec002.yaml`、`compose.spec003.yaml`；发行 Compose 和 Runtime Manifest 只有确有源路径才调整，身份字段保持。
- `.github/workflows/ci.yml` 的 working-directory、contexts、OpenAPI drift paths、artifact paths。
- `scripts/*spec002*.ps1`、`scripts/*spec003*.ps1` 的源码、契约、产物定位。
- `apps/api/scripts/export_openapi.py`：区分本地仓库布局与容器 `/app` + `/frontend`，不引入通用路径代理。
- `apps/desktop/src/main.ts`、`forge.config.cjs`、资源/manifest/安全/脚本测试中依赖目录深度的路径；搜索其余实际相对路径。
- 根 README、各应用 README、tests/README、AGENTS、constitution/tech-stack 以及当前项目记忆。无需批量改写历史报告。

## 不变量

| 不变量 | 关键检查 |
| --- | --- |
| APP-PATH | 三个应用各有唯一位置；所有运行、构建、测试路径可解析，无旧目录兼容副本 |
| IDENTITY | Compose project/services/Volume、镜像、端口、Electron app/product/executable、Session 标识与基线相同 |
| CONTRACT | 容器/本地 OpenAPI 输出均到迁移后的 Web 契约文件，API Schema 和生成类型不发生语义变化 |
| RESOURCES | source 模式可找到根 manifest/env/compose，packaged 模式使用包内 runtime；白名单及失败关闭不变 |
| DATA | 用户 .env、数据库、备份、Session 不变；全部验证隔离、Fake、零真实 BOSS 写入 |

## 检查入口与所有权

实施环境 `jobpilot-spec004-impl`；验收环境 `jobpilot-spec004-acceptance`。本机为 macOS，未承诺运行 Windows 产物；不得把旧 Windows PASS 复用为新目录候选证明。

G0 只读检查 Docker/Compose、可用端口、现有 image、工具链版本与忽略目录。容器命令显式指定 project 和 `--env-file .env.example`，合成加密密钥只通过测试环境变量提供，不写入用户 .env。

| Gate | 规范入口/等价命令 | 范围 |
| --- | --- | --- |
| G1 | 根目录 `docker compose ... config --format json`，覆盖 base/dev/spec002/spec003 | 路径存在、构建上下文、挂载、身份不变 |
| G1 desktop | `pnpm --dir apps/desktop exec vitest run tests/resources.spec.ts tests/runtime-manifest.spec.ts tests/desktop-runtime.spec.ts tests/desktop-security.spec.ts tests/spec003-scripts.spec.ts`；按实际受影响文件精简或补充 | 根定位、资源、manifest、脚本与安全断言 |
| G2/G3 desktop | `pnpm --dir apps/desktop build`；若迁移触及其他测试路径，运行对应测试或单次组件 test | TypeScript、资源打包输入；不强行在 macOS 执行 Windows 安装器 |
| G3 API/Web | 隔离 Compose build 后使用一次性 dev Backend `uv run python -m scripts.export_openapi`；Frontend `pnpm openapi:generate`、`pnpm build` | 两种路径、契约无漂移、受影响构建 |
| G3 scripts/CI | 有 PowerShell 时执行规范解析检查；否则记录平台缺口并使用已有脚本路径探针及独立静态审阅 | 工作目录、上下文、打包资源和上传路径 |
| G4 | 新独立验收 Agent 使用既有 `tests/e2e` 和隔离生产栈，运行一次关键岗位评估流程 | 镜像、API、Web 路径闭环；零真实模型/平台动作 |

Plan 入口因平台差异需要等价调整时，必须记录具体命令、理由和结果；不能只声明静态检查通过即视为构建/运行通过。无须对纯移动且未变业务规则重复全量后端与全部自动化历史用例。

如果 Docker/依赖外部访问受阻，先记录根因和尝试的安全替代（缓存、本地工具）；没有变化不重复同一失败。无法得到的运行证据列为未验证，不补造 PASS。只清理本轮精确拥有的容器和临时合成数据，不触碰用户 project。

## 交付与回滚

实施报告记录实际命令、输入摘要、保留证据、未验证平台和环境状态。验收只补独立路径/身份探针和必要 G4，不重跑有效组件检查。回滚仅恢复 Git 路径及配置，无数据库或 Session 操作。最终按用户授权本地 commit，不 push。

实际 G4 使用 Playwright 1.62.1 和本机已安装 Chromium 1243 连接隔离生产栈，复用原有用例与断言；此环境等价调整及未完成的 CI runner 下载见[验收记录](acceptance.md)。Windows、PowerShell 和精确 Chromium 1234 未实跑。
