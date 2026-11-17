# UI 重新设计

状态：**完成，独立验收 PASS**（2026-11-16）。用户要求遵循 AGENTS 的 UI/UX 原则，界面简洁清楚、优先组件库，完成后实际截图检查使用体验。

本轮沿用 Element Plus 与已批准 Spec 001～003 的业务及安全边界，按 AGENTS 的界面维护例外执行。覆盖10个Vue页面、导航、桌面状态/引导及启动页视觉，未改API、数据库、依赖或锁文件。基线 main@146c97c，本轮未commit/push。

采用浅色中性主题、统一中文控件、桌面侧栏与窄屏抽屉。详情和设置按任务分组，必要风险、四类证据与恢复操作保留；标准控件由现有库提供。Electron初始化HTML保留原生轻量控件与既有CSP/绑定，未为视觉调整增加打包体系。

## 完成标准

- UI-01：所有上述页面已统一设计，Element Plus 承担标准交互组件，布局清晰且没有重复装饰/说明。
- UI-02：用户可见状态与主要操作使用清晰中文，必要风险、四类证据、授权和恢复能力完整保留。
- UI-03：桌面与窄屏截图经过实际视觉审阅；主要内容、输入和操作没有裁切/重叠/全页横向溢出，长列表和空态均可用。
- UI-04：导航、创建评估、画像保存、详情修正/跟踪、审批/自动化配置的受影响组件回归通过，相关页面构建成功；至少一个关键实际 Web 闭环通过。
- UI-05：协调者亲自查看最终截图；新独立验收 Agent 给出有证据的 PASS 或具体返工项，不把浏览器截图当成 Windows 安装包运行证明。
- UI-06：不触碰用户数据/配置，不运行真实平台动作；完成后清理自有测试资源，交付实际改动与限制。当前任务没有新的 commit/push 授权。

## 实施结果


已完成 S2 界面维护，未修改 API、数据库、授权、Connector 发送或重试语义。实现覆盖全部 10 个 Vue 页面及两份桌面 HTML：

- `App.vue`、`AppNavigation.vue`、`styles.css`：Element Plus 侧栏/窄屏抽屉、中文 ConfigProvider、统一浅色主题、可见键盘焦点；正式 BOSS 入口只保留状态栏中的一个，引导允许稍后继续。`main.ts` 引入库样式，补齐程序式消息/确认框样式。
- 岗位页区分加载、失败、空态；无岗位名称时使用“未命名岗位”，避免失败记录误报解析中。详情摘要常显，评估结果/求职进度（含人工修正）/面试准备/历史改用库页签，四类证据及来源保持可见。
- 设置拆成运行策略、搜索任务、消息模板、桌面；风险、启用条件和每日额度持续可见，单次限制可展开。适配版本放次级详情，状态只使用现有真实字段。
- 求职进度在窄屏改为库卡片，岗位、状态及详情操作不依赖横向滚动。月历日期格内滚动，多条事件不会跨入下一日期。通知、日历、审批、统计指标等统一中文；统计口径保留在可聚焦 tooltip 中。
- 沟通的个人资料表单默认折叠，使用 `ElUpload` 且 `auto-upload=false`；选择仅进入原有本地路径处理，发送仍需原有逐次批准。320px 展开状态已重新截图检查。
- `bootstrap.html` 仅改视觉；`control.html` 经 `main.ts` 确认为 ACCEPTANCE_MODE 保留资源，只统一基础样式，未重新接入正式导航或修改 ID/CSP/脚本绑定。
- `components.d.ts` 为现有 Vite 插件生成。现有组件测试同步中文及库控件变化；既有 E2E 仅增加详情页签导航、把日历 `pending` 可见文案断言改为“待确认”，业务及安全断言不变。

### 验证账本

命令前缀 `C = docker compose -p jobpilot-ui-review --env-file .env.example -f /tmp/jobpilot-ui-review/compose.yaml`。环境与日志均为本任务自有合成数据。

| 检查 | 实际执行与结果 | 证据及失效条件 |
| --- | --- | --- |
| G0 | Docker Desktop 已启动，Compose 5.5.1；隔离 project、独立数据库/依赖 Volume；5177、18880 无既有占用；复用本地已构建镜像，不构建后端。宿主 node_modules 为空，改用镜像依赖；合成密钥初始格式错误已修为32字节标准Base64，随后真实 ready=ok。 | `/tmp/jobpilot-ui-review/compose.yaml`、`services.json`；环境/镜像变化则重核对。未读取真实 `.env`。 |
| 前端组件 | 首次前端17项中4项因旧文案断言及一处译名拼接错误失败，已修正。实施阶段报告17项；最终可直接核实15项业务组件日志（画像2、详情7、自动化6），另2项MSW缺少独立日志，不计入最终核证数量。后续页签/附件改动重跑受影响13项；补充禁止自动上传和本地路径绑定断言后自动化6项通过；最终窄屏进度卡片只重跑相关1项通过（约2秒）。 | `component-tests.log`、`component-tests-v2.log`、`attachment-tests.log`、`pipeline-final.log`；仅受影响源码/断言变化使对应证据失效。现有部分无router挂载测试仍有 Vue router-link warning。 |
| Web构建 | `C exec -T frontend pnpm build`，最终候选类型检查与 Vite build 成功，产物 `index-CgS2eNFt.js` / `index-BjvC4gI1.css`。中间ElUpload回调隐式any已补UploadFile类型；后续视觉修复改变构建输入后才重建。 | `build-candidate.log`；Vite阶段2.06秒，含类型检查的命令约4秒。依赖PURE注释和大于500kB chunk提示保留，未扩任务改分包。源码/构建输入变化后失效。 |
| 视觉与交互 | 本机 Chromium 1243；真实API提供画像、岗位、Fake评估、进度、设置、统计；只为日历/通知/审批/聊天、请求错误和桌面bridge使用受控展示fixture。覆盖1440桌面、1280首页和320/390/768关键页；抽屉导航、详情/设置页签、展开附件、月历、键盘焦点已实际操作并截图。v2共39张，文档宽度检查无全页横向溢出、Web pageerror为0；实施Agent已亲自读取代表截图及全页拼图。 | `capture.cjs`、`capture-v2.cjs`、`visual-observations-v2.json`；视觉状态或样式改变后相关截图失效。首轮静态file预览的control脚本报exports缺失，属于浏览器无Electron运行时，未当成真实桌面运行证据。 |
| Diff | `git diff --check` 成功；无依赖/锁文件/API变更，无commit/push。 | 最后代码修改后已检查；当前仅追加本实施记录。 |
| G4 | 实施阶段未运行；随后独立验收已用既有 `tests/e2e/job-evaluation.spec.ts` 完成2项，见下文。 | 不把截图、API合成播种或历史验收当作本轮G4。 |


### 截图索引

全部文件在 `/tmp/jobpilot-ui-review/screenshots/`。优先查看 `*-v2.png`；未改动的画像、设置策略/搜索任务、通知等沿用 `final-*.png`。首次基线已在工具记录中实际看过；基线脚本曾误覆盖 `baseline-*.png`，这些文件不能再充当原始设计证据。后续 final 与 v2 均分开保存。

- `final-home-v2.png`、`final-empty-v2.png`、`final-create-dialog-v2.png`、`final-request-error.png`：列表、空态、创建和错误恢复。
- `final-position-v2.png`、`final-position-tracking-v2.png`、`final-position-interview-v2.png`、`final-position-history-v2.png`、`final-failed-evaluation.png`：详情各任务区与失败状态。
- `final-profile.png`、`final-settings.png`、`final-settings-tasks.png`、`final-template-form-v2.png`、`final-settings-desktop.png`：画像与长表单。
- `final-pipeline-320-v2.png`、`final-conversations-v2.png`、`final-attachment-expanded-320-v2.png`、`final-calendar-month-v2.png`、`final-notifications.png`、`final-stats-v2.png`：进度、沟通审批、日历与统计。
- 对应 `*-320-v2.png`、`*-390-v2.png`、`*-768-v2.png`，以及 `final-home-1280-v2.png`、`final-keyboard-focus-1280-v2.png`：响应布局与焦点；画像沿用无v2的窄屏截图。
- `final-desktop-guide-developer-v2.png`、`final-desktop-guide-390-v2.png`：受控bridge fixture的恢复/登录/紧急停止/开发者标识；`final-desktop-bootstrap.png`、`final-desktop-control.png`：静态HTML视觉，不代表Windows安装包实测。

## 协调者截图复查

协调者亲自查看多轮桌面/窄屏截图，反馈并复查了导航裁切、重复文案、设置混组、详情操作过深、附件裸控件/裁切、月历跨格、移动进度操作不可见、内部状态文案、重复BOSS入口及无名岗位误报。最终v2已解决这些具体问题。

协调者还独立运行浏览器，实际点击移动抽屉→画像、打开创建对话框、切换详情进度页签，并查看生成的图片。最终证据为截图目录中的 `coordinator-home-desktop.png`、`coordinator-profile-390-settled.png`、`coordinator-tracking-1280-settled.png`、`coordinator-create-390-settled.png`。最初截图捕捉到组件过渡帧，等待抽屉关闭并禁用截图动画后重新取证；过渡帧不作最终证据。

## 独立验收（2026-11-16）

结论：**PASS（本轮界面范围）**。风险级别 S2；验收 Agent 独立于实施者，未修改业务代码、测试或断言，未创建子 Agent。UI-06 的环境清理由协调者按本次交接收尾，下面不将其写成已完成。

| 标准 | 结论与证据 |
| --- | --- |
| UI-01 | PASS。审阅 Vue 导航/页面及桌面 HTML diff，实际查看全部产品路由的桌面代表图。Element Plus 导航、抽屉、表单、页签、对话框、上传控件承担标准交互；内容分组、字号、留白与状态样式一致。桌面 HTML 仅样式/标题变更，CSP、ID 与脚本绑定未变；control.html 仍仅为既有 ACCEPTANCE_MODE 资源。 |
| UI-02 | PASS。真实评估图显示匹配、明确缺失、偏好冲突、信息未知及 JD/画像来源；未知不等于零分、分数不是录用概率提示保留。设置风险和缺少启用条件可见。附件选择零写请求、缺项零批准请求；完整合成表单只提交对应会话的 attachment-approval，准确携带文件路径/版本/接收者；薪资拒绝只提交对应 decision。以上附件/审批网络响应使用 fixture，不代表实际平台发送。普通 Web 无开发者菜单且直接诊断路由不渲染工具；bridge fixture 下仅一个 BOSS 入口，恢复/登录/紧急停止持续可见，“稍后继续”只隐藏引导。 |
| UI-03 | PASS。独立截图并通过 view_image 实际查看桌面、320/390/768/1280px 代表图：390px 抽屉可跳转画像并收起，创建弹窗输入/底部操作完整；320px 进度卡片可进入详情，附件展开后全部输入和按钮可用；六条同日事件在日期格内部滚动，未跨入下一日期。检查截图页面无全页横向溢出，Tab 焦点可见。抽屉与状态标签首图捕捉到过渡帧，已改用稳定截图，不作为产品缺陷或最终证据。 |
| UI-04 | PASS。复用可直接核实日志的15项业务组件检查（画像2、详情7、自动化6）及后续受影响定向结果；实施记录另列MSW2项，本轮未找到独立日志，不新增复跑、不纳入独立核证数量。复用最终类型检查+Web构建成功证据。既有 job-evaluation.spec.ts 原样执行2项，单Worker，2 passed（9.9s）：完整创建→证据→进度→人工修正→重评→删除，以及失败→新尝试重试；同时保留非法修正422及无持久化副作用、UTC时间不被局部更新覆盖、历史结果保留断言。 |
| UI-05 | PASS。协调者的实际看图记录已在上节；独立验收另行截图并实际看图后签发本结论。Windows packaged Electron、签名、真实 BOSS 动作均未执行，不把浏览器/静态HTML/bridge fixture升级为Windows运行证明。 |
| UI-06 | 验收阶段满足隔离与授权边界：仅 jobpilot-ui-review 的真实PostgreSQL、Fake Provider、合成画像/JD；未读取真实.env、用户Session或用户数据；无真实平台动作、commit/push。按交接暂留三个容器及两个自有Volume，交回协调者清理，尚不能表述为“已清理”。 |

### 实际执行及证据

- G0：复核本轮 Compose、运行容器及 `http://127.0.0.1:18880/api/health/ready`，返回 `status=ok`；没有重建后端、下载浏览器或启动第二个Worker。预览仍为 `http://127.0.0.1:5177/`。
- 关键 E2E：`node apps/desktop/node_modules/@playwright/test/cli.js test -c /tmp/jobpilot-ui-review/acceptance-runner/host.config.ts job-evaluation.spec.ts --workers=1`。本轮 runner 原样复制仓库测试及标准配置，链接既有依赖，仅覆盖预览URL、Chromium1243路径和证据输出目录；`cmp` 确认测试文件完全相同。日志 `/tmp/jobpilot-ui-review/acceptance-e2e.log`，结构化结果 `acceptance-e2e.json`。最初从仓库直接运行时因宿主 ESM 找不到 @playwright/test 而未收集测试；修正依赖解析方式后只执行了一次实际 E2E。
- 独立浏览器检查复用现有 Playwright。记录为 `/tmp/jobpilot-ui-review/acceptance-visual*.cjs`、相应 `.log` 及 `acceptance-settled-tags.log`。人工脚本最初错用弹窗/链接名称、对 Element Plus 隐藏radio直接check，以及只等待5秒未覆盖Vue Query错误重试；依据实际DOM修正后从失败处继续，没有修改产品或放宽业务断言，也没有重跑通过的E2E/组件/build。
- 独立截图目录 `/tmp/jobpilot-ui-review/screenshots/`。已实际看图的关键文件：`acceptance-home.png`、`acceptance-profile.png`、`acceptance-position.png`、`acceptance-settings.png`、`acceptance-stats.png`、`acceptance-navigation-390-settled.png`、`acceptance-profile-390.png`、`acceptance-create-390.png`、`acceptance-pipeline-320-settled.png`、`acceptance-tracking-320.png`、`acceptance-attachment-320.png`、`acceptance-calendar-populated-settled.png`、`acceptance-calendar-month.png`、`acceptance-calendar-768.png`、`acceptance-settings-768.png`、`acceptance-keyboard-1280.png`、`acceptance-request-error.png`、`acceptance-developer-desktop.png`、`acceptance-desktop-state-390.png`。另查看实施者通知内容图及两张桌面静态HTML图。
- 实际API覆盖画像、岗位、评估、进度、设置、统计及空态；日历多事件、聊天/审批、错误响应、桌面bridge为合成fixture。列表错误可显示“重新加载”，移除失败fixture后重新加载真实API成功。没有将fixture声称为后端或外部平台运行证据。
- 验收约21:03～21:15（北京时间）；上下文与环境核对约3分钟，关键E2E约10秒，截图/探针及实际看图约8分钟，记录约1分钟；未重跑组件/build。未进行Windows安装包及全量后端测试，原因是本次UI范围且相关后端/契约未变。验收结束，后续仅由协调者完成自有资源清理与交付。

## 最终收口

协调者完成UI-06：执行 `docker compose -p jobpilot-ui-review --env-file .env.example -f /tmp/jobpilot-ui-review/compose.yaml down --volumes`，三个自有容器、`postgres_data`/`web_modules`两卷及本项目网络均已删除；预览5177/API18880已停止。没有清理其他项目资源，截图/日志与忽略的构建产物保留。

最终证据为可核实的15项业务组件检查、Web类型检查与构建、独立E2E 2/2、独立视觉/交互探针和协调者实际看图。UI-01～06全部完成；Windows安装包、真实BOSS与真实模型调用未执行。当前仅保留本轮源码、直接相关测试和本记录/PROJECT_MEMORY修改，未提交或推送。

## 后续请求：启动预览与 macOS DMG（2026-11-16）

用户明确要求“启动一下，我看看，你也要同步打dmg”。这授权在本机 Apple Silicon 上补充并生成 macOS DMG；此前 Windows-only 是原交付边界，不阻止这次明确请求。沿用当前应用能力，不新增外部平台行为或公开发布，不 commit/push。本机未签名/未公证预览包不等同正式全平台发布。

协调者已重新启动 jobpilot-ui-review 隔离预览（5177 / 18880），在新建测试卷中写入明确的合成演示数据并打开浏览器，需保留供用户查看。不要清理此预览或在其上做破坏性测试。

唯一实施 Agent 负责 macOS 包：读取 AGENTS、当前记录与相关桌面资源/运行时；用户已明确要求产出 DMG，无需再次询问同一授权。可适配 Forge darwin maker、macOS Resources 布局、Finder 环境下 Docker CLI 定位和必要平台兼容点。优先保持 Electron43.4.1/Forge7.11.2，不为缓存升级 Electron。新增 maker 如必要，使用同版官方包并精确更新锁文件，不重建无关依赖。

要求生成真正包含 JobPilot .app 的 arm64 DMG，挂载核对布局并实际启动本机 app。UI 内容来自当前未提交新版，不能仍加载远端旧0.3.0 Web镜像；应明确、可复现地构建本机当前API/Web镜像供该候选使用，不能伪称DMG已内含Docker业务核心。原发行manifest/镜像身份原则上保留；若本机候选需要隔离清单，保持严格白名单，不绕过资源或认证校验。不得推送镜像/安装包或修改远端。

G0 已知：macOS arm64，Docker运行，root .env不存在，Electron43.4.1本机二进制尚未下载；缓存仅有44.x，不能冒充同版本。Node24.13.0/pnpm11.20.0临时工具链和现有node_modules可复用。GitHub直连曾失败，现有系统代理127.0.0.1:7897可只对下载进程使用，不修改全局网络/Git配置。

特别核对：forge.postPackage 目前硬编码 output/resources/runtime，macOS 应位于 .app/Contents/Resources/runtime；校验和仅列Windows43.4.1，需验证darwin文件；SpawnProcessRunner当前直接spawn docker，Finder PATH可能缺少Docker CLI。不要读取/输出用户密钥。可运行本机jobpilot产品服务供用户实际查看，若已有数据库/Session须保留；测试仅使用独立环境，不连接真实BOSS或模型。

风险 S3（打包及本机启动）。实施运行受影响路径/运行时检查和build/package/make，保存命令、hash、产物路径与可验证启动证据；新的独立验收 Agent 只补安装包结构、候选启动及必要平台边界检查，不机械重跑所有UI测试。交付DMG绝对路径、应用入口、依赖与未签名状态，并保留用户请求的运行预览。所有结果继续更新本记录，不另建重复文档。

### macOS DMG 实施结果（待独立验收）

本轮 21:29～21:49（北京时间），风险 S3（平台打包/启动），未 commit/push。保留此前全部 UI 修改和 `jobpilot-ui-review` 5177/18880 演示。实现后已在本机普通桌面模式实际进入新版主界面，未使用 ACCEPTANCE_MODE、桌面 bridge fixture 或开发者模式。

- `apps/desktop/forge.config.cjs`：新增 darwin DMG maker；macOS runtime 资源进入 `.app/Contents/Resources/runtime`，Windows 路径不变；仅复制原有三个固定文件。`JOBPILOT_RUNTIME_SOURCE_DIR` 仅在打包时选择本机候选资源，不作为运行时环境入口。保留 manifest、project、Origin、认证和安全白名单校验。
- `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`：新增官方 `@electron-forge/maker-dmg@7.11.2` 和两项 maker 原生依赖构建许可。锁文件仅新增 maker 所需32个 package/snapshot 节点，原有依赖版本未变。Electron 仍为43.4.1，Forge仍为7.11.2。
- `src/desktop-runtime.ts`：macOS 优先定位 Docker Desktop 标准安装路径，兼容用户 Applications、`.docker/bin` 和常见 CLI 目录；为 Docker 子进程补齐其同目录 credential helper PATH。保持 shell:false、固定参数和敏感输出处理；非macOS行为不变。
- `src/bootstrap.ts`：真实包首次失败时发现顶层 type import 让 tsc 输出 CommonJS `exports`，沙箱页面因此无法显示错误/绑定重试。改为纯类型 import 表达式，使该文件按浏览器脚本输出，未开放 Node、修改CSP或放松权限。

#### 候选与使用限制

- DMG：`/Users/yang/project/jobpilot-agent/apps/desktop/out/make/JobPilotCompanion.dmg`（约114 MiB，arm64）。SHA256：`42b72864020d7ad2a915da4df540a90be2a9cf7a1134e67d23e11197973603a1`。
- 实际启动入口：`/Users/yang/project/jobpilot-agent/apps/desktop/out/JobPilotCompanion-darwin-arm64/JobPilotCompanion.app`。窗口已保留；当前显示空数据的新版岗位评估首页和“业务核心可用 / 桌面服务已连接 / 自动化未启用 / BOSS：未打开”。与含合成演示数据的5177浏览器预览相互独立。
- DMG 已只读挂载到 `/tmp/jobpilot-dmg/mounted`，内有 `.app` 和指向 `/Applications` 的安装链接。挂载版与启动版的 app.asar、三个runtime文件逐字节一致；主程序为 Mach-O arm64。
- 这是本机预览候选，无 Developer ID 签名/公证（Mach-O保留adhoc链接签名，无TeamIdentifier）。不宣称公开可分发版、Intel支持或真实BOSS验收。
- **DMG不含Docker、数据库或业务镜像。** 本机已构建 `jobpilot-local-20261116-backend:0.3.0` 和 `jobpilot-local-20261116-frontend:0.3.0`，候选Compose使用 `pull_policy: never`，因此不会回退拉取远端旧UI。另一台机器必须先安装/启动Docker Desktop并构建或显式导入这些同名arm64镜像，不能仅复制DMG即运行。生产发行manifest/Compose未修改。
- 本机候选API image ID为 `sha256:767fd03200216c34e2dce84c6c40ca8e7d03fb9c3c18ba4ba5994af4b28f49d0`，Web为 `sha256:ca8c3c0b18adf5c0979130f2d52c8f9becc53a535298f184d21957cb14f903f3`；完整hash及源码逐文件索引位于 `/tmp/jobpilot-dmg/final-evidence.json`、`source-hashes.json`。当前Web资产仍为已验收新版 `index-CgS2eNFt.js` / `index-BjvC4gI1.css`。

#### 本机复现入口

在仓库根目录、Node24.13.0/pnpm11.20.0、已启动Docker Desktop及macOS Command Line Tools环境下执行；该方案保留版本0.3.0，仅使用独立本机镜像名称：

```sh
docker build --target runtime -t jobpilot-local-20261116-backend:0.3.0 apps/api
docker build --target runtime -t jobpilot-local-20261116-frontend:0.3.0 apps/web
python3 - <<'PY'
from pathlib import Path
import json
root = Path.cwd()
out = Path('/tmp/jobpilot-dmg/runtime')
out.mkdir(parents=True, exist_ok=True)
manifest = json.loads((root / 'runtime-manifest.json').read_text())
compose = (root / 'compose.desktop.yaml').read_text()
manifest['image_tag'] = '0.3.0'
for key, service in [('backend_image', 'backend'), ('frontend_image', 'frontend')]:
    old = manifest[key]
    manifest[key] = f'jobpilot-local-20261116-{service}:0.3.0'
    compose = compose.replace(f'image: {old}', f'image: {manifest[key]}\n    pull_policy: never')
(out / 'runtime-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
(out / 'compose.desktop.yaml').write_text(compose)
(out / '.env.desktop.example').write_bytes((root / '.env.desktop.example').read_bytes())
PY
cd apps/desktop
pnpm install --frozen-lockfile
pnpm build
node -e 'require("./dist/src/runtime-manifest").loadRuntimeManifest("/tmp/jobpilot-dmg/runtime")'
JOBPILOT_RUNTIME_SOURCE_DIR=/tmp/jobpilot-dmg/runtime pnpm exec electron-forge make --platform=darwin --arch=arm64
```

本次下载使用官方43.4.1 arm64 ZIP，并以官方 SHASUMS256 校验 `fe3cac8cbfd9ba1739fac6c69166cf30848741f93cbe251d800ae6ef7cebb64b`；构建时额外设置 `JOBPILOT_ELECTRON_ZIP_DIR=/tmp/jobpilot-dmg/electron` 复用已验证文件。代理仅用于下载进程，没有改全局网络配置。初次依赖安装用了 `--ignore-scripts`，随后使用pnpm随附node-gyp分别在 `node_modules/fs-xattr`、`node_modules/macos-alias` 执行host rebuild；正常安装需允许这两项构建（已写入workspace配置）。

#### 验证账本与直接失败修复

| 检查 | 实际结果 | 证据/失效条件 |
| --- | --- | --- |
| G0 | main，暂存区空，保留前轮修改；Docker29.7.2 / Compose5.5.1；8080空闲，无既有jobpilot volume或app userData；API/Web上下文已有dockerignore，基础镜像本机可用，构建未拉主项目数据。 | 开始状态及容器清单在工具记录。当前已创建普通本机jobpilot数据，后续不得清理。 |
| G1 runtime/资源/manifest | `vitest run tests/desktop-runtime.spec.ts tests/resources.spec.ts tests/runtime-manifest.spec.ts`，28/28通过。覆盖macOS CLI解析、Windows路径不变、固定三个资源、manifest拒绝非法输入、project/敏感输出边界。 | `/tmp/jobpilot-dmg/g1.log`。相关源码改变失效；bootstrap改动不涉及这些模块。 |
| Finder PATH | 以 `PATH=/usr/bin:/bin:/usr/sbin:/sbin` 调用实际编译的 SpawnProcessRunner，Docker服务版本29.7.2与Compose5.5.1均成功。 | `finder-path.log`；Docker安装/路径变化失效。 |
| Bootstrap最小修复 | 按实际tsconfig构建后，在不提供exports/require的JSDOM VM中执行实际dist脚本；错误文案与重试显示、恢复状态与重试隐藏通过；候选资源同时经过既有loadRuntimeManifest。 | `bootstrap-runtime.log`、`desktop-build.log`。脚本/编译输入改变失效。 |
| 镜像/桌面构建 | 当前API生产镜像复用缓存，Web类型检查+构建约4.4秒成功；tsc成功；Forge darwin/arm64 make成功。没有升级工具链或重跑全量UI/API测试。 | `build-api.log`、`build-web.log`、`desktop-build.log`、`make.log`。对应构建输入改变失效。 |
| 真实包启动 | CUA亲自观察从本地bootstrap切换到8080新版产品首页，真实桌面自动认证完成；三个jobpilot服务healthy，ready返回status=ok；实际HTTP引用新版资产hash。无开发者/测试模式、无BOSS动作。 | CUA的AX树与截图输出、`running-services.txt`、`final-evidence.json`。候选/镜像/配置改变失效。 |
| DMG结构与Diff | 只读挂载成功；Applications链接、正确Resources布局、arm64主程序；挂载版和启动版关键资源一致；git diff --check通过。 | `mount.log`、`final-evidence.json`。独立验收可复用现有挂载和窗口补只读核对。 |

中间失败没有当作通过：首次make命令误用了全局pnpm wrapper，在版本检测等待；改用已安装的精确工具链PATH后继续。首包候选image_tag与本机镜像tag不一致，被原有manifest严格拒绝；改候选image_tag为0.3.0并先调用parser后才重打。其失败画面暴露bootstrap CommonJS问题，局部修复并完成沙箱探针后重打。第一次手工原生编译调用路径不存在，按安装后的pnpm内置node-gyp实际路径修正；两个模块最终均编译成功。无变化重跑/全量回归未执行。

当前保留用户请求的两个运行入口：`jobpilot-ui-review`（5177/18880，合成演示）和桌面自有 `jobpilot`（8080，fresh普通数据）。后者Volume `jobpilot_postgres_data`、userData `~/Library/Application Support/JobPilot Companion`由应用首次运行生成，未读取其中密钥或配置内容；BOSS没有打开。不得为验收删除它们。独立验收只补真实候选结构、当前启动与必要平台边界，不重build或重复UI全量检查。实施Agent不自行签发最终PASS。

### macOS DMG 独立验收：PASS（2026-11-16）

独立验收 Agent 核对本机 Apple Silicon 预览候选，风险 S3，结论仅覆盖本轮“启动查看并生成 DMG”。没有修改业务代码、重建镜像、重跑已通过套件或执行 BOSS/模型动作。

| 要求 | 独立证据与结论 |
| --- | --- |
| 真正可挂载的 arm64 DMG | 候选为 119,541,958 bytes，SHA256 与实施记录的 `42b72864020d7ad2a915da4df540a90be2a9cf7a1134e67d23e11197973603a1` 一致。复用的挂载为只读，含 `JobPilotCompanion.app` 和指向 `/Applications` 的链接；主程序为 Mach-O arm64，Electron Framework 的 `CFBundleVersion` 为43.4.1。PASS。 |
| 包内资源及运行版一致 | `Contents/Resources/runtime` 恰为 manifest、Compose、`.env.desktop.example` 三个文件；DMG 内与运行版的 app.asar、三个资源、主程序和 Info.plist 逐字节一致。asar目录检查未发现真实 `.env`、Cookie、Login Data 或 userData 路径；包内bootstrap脚本没有exports/require。PASS。 |
| 当前源码及安全边界 | 实施源码索引165项全部仍匹配；审阅本轮桌面diff，资源来源覆盖仅在打包阶段使用，固定资源名、manifest白名单、jobpilot项目限制、loopback Origin、shell:false、sandbox及Node隔离均保留。生产发行manifest/Compose无diff；候选API/Web使用本机镜像及 `pull_policy: never`。PASS。 |
| 普通打包应用实际运行新版 | 当前主进程来自已交付的普通 `.app`，无developer参数，ACCEPTANCE_MODE、DESKTOP_TEST_MODE未启用，也没有fixture Origin。CUA只读看到 `127.0.0.1:8080/automation/settings` 的新版界面，业务核心可用、桌面服务已连接。三个jobpilot服务healthy，运行镜像ID与实施记录一致；ready返回200/status=ok，首页引用 `index-CgS2eNFt.js` 和 `index-BjvC4gI1.css`。PASS。 |
| 用户预览与检查证据保留 | 5177预览仍返回200；未关闭窗口或操作容器/Volume/userData。读取并复用28项G1、Finder最小PATH、bootstrap沙箱、tsc与Forge make通过日志；没有机械重复。PASS。 |

当前UI已停留在自动化设置，显示“自动化已暂停 / BOSS：已隐藏”，运行状态为“未启用”；这与实施时首页和“BOSS未打开”的快照不同。验收只读取当前窗口，未点击BOSS或修改设置，不能据旧快照声称交付时BOSS仍未打开。

限制：DMG只含桌面壳和运行清单，不含Docker Desktop、PostgreSQL或API/Web镜像；本机两个同名arm64业务镜像及Docker是当前运行前提。`codesign -dv` 显示仅adhoc/linker-signed、无TeamIdentifier、无Sealed Resources，不是Developer ID签名及公证的公开发行包。本次未验证换机安装、Intel、Gatekeeper下载后首次运行、真实BOSS流程或Windows回归；这些不记为PASS。现有UI独立PASS继续复用。

Git仍为main，原有未提交改动保留，暂存区空；本验收仅追加本节，未commit/push。既有DMG只读挂载留给协调者收尾，两套预览和用户数据保持原状。所有本轮要求及必要核对已完成，停止验证。
