---
id: spec-008
title: 设置导航与极简模型配置
status: Implemented
created: 2026-11-17
updated: 2026-11-17
related_decisions:
  - DEC-004
---

# Spec 008：设置导航与极简模型配置

## 需求与批准

2026-11-17，用户明确要求将设置改为点击展开多个导航的菜单，避免全部内容挤在同一页；模型配置删除“选择DeepSeek”按钮，采用可测试、可获取模型ID供选择的极简形式。此请求授权下述直接改动，替代Spec 005/007中设置集中展示与DeepSeek预设按钮的交互；目标Agent、自动化授权和其他业务范围不变。

## 功能与验收

| 需求 | 交付标准 |
| --- | --- |
| FR/AC-001 设置菜单 | 主导航保留“设置”入口，点击展开“模型、求职助手、消息模板、通用”四个子项，分别进入独立路由，只展示所属内容。当前子项高亮；直接打开、刷新、前进后退和窄屏导航可用。旧 `/automation/settings` 链接兼容进入求职助手设置。 |
| FR/AC-002 极简模型页 | 移除DeepSeek专用按钮，使用紧凑的模式、服务地址、API Key、模型选择及获取/测试/保存操作。保留已存配置；模型列表可搜索选择，也可直接输入ID。以设置选项区分本地规则与已连接的模型，保留必要的重启提示。 |
| FR/AC-003 获取模型 | 用户点击后向当前填写服务的兼容 `/models` 接口读取全部返回ID，不按供应商或固定清单过滤。去重与校验；空列表、鉴权失败、不支持、超时及无效响应给出简短恢复提示，保留手动输入。获取不保存配置、不切换运行中Provider、不调用聊天模型。地址/密钥变化后旧列表与迟到响应失效。 |
| FR/AC-004 配置边界 | 获取、测试和保存共用受控独立桌面入口，Host/Origin检查、密钥不回显及日志脱敏、原子0600保存、留空保留和显式清除继续有效。已存密钥仅复用到原服务地址；更改地址须重新提供密钥，避免将原凭证发送到其他服务。不跟随重定向传递凭证，限制响应体和请求时间；限制触发应报错而非静默截断列表。 |
| FR/AC-005 兼容与交付 | 求职助手的开始/暂停/紧急停止、模板审批、通用桌面操作保持；只读列表接口不改变Agent或数据库。相关组件/API契约检查及隔离安装包设置流程通过，更新Mac App/DMG。仅用合成密钥及本地模型服务，用户真实配置、Session和业务数据保留。 |

兼容接口依据：[DeepSeek获取模型列表](https://api-docs.deepseek.com/zh-cn/api/list-models/)（2026-11-17核对），`GET /models` 返回 `data[].id`。其他兼容服务沿用用户填写的base URL；不承诺未提供此接口的服务可自动列举，也不猜测供应商全部产品。

## 实施要点

- 风险S3集中于带凭证的新增API和安装包；页面拆分为S2。不涉及数据库迁移，不重跑目标Agent全套、双库迁移或历史生命周期。
- 一个实施Agent串行完成，再由新的独立验收Agent复核。沿现有Vue路由/导航拆开设置内容，保持职责边界；模型页面不挂载求职助手轮询。消息模板与通用设置各自加载必要资源，避免将原大组件复制多份。
- 复用 `apps/api/app/standalone/model_settings.py` 与既有httpx、Provider和本机配置工具，新增模型列表Schema/接口；Pydantic契约通过现有生成脚本更新Web类型，不手改生成产物。不升级依赖、不改数据库。
- 实施检查：`apps/api/tests/test_model_settings.py` 及直接相关安全用例；Web针对设置、导航及原求职助手相关组件，TypeScript与相关文件lint；API只检查受影响文件。构建按 `scripts/spec006.py build --stage all` 一次产生稳定候选，包含所需构建检查。
- 独立验收复用有效检查，补充不同数据的模型列表/凭证边界断言；唯一G4所有者使用 `apps/desktop/tests/standalone.e2e.ts` 的隔离设置场景，核对四项菜单、页面互不挤占、获取模型/选择/测试/保存及窄屏布局。已有目标/生命周期证据不重复执行。
- 工具链复用 `/tmp/jobpilot-spec006/implementation/` 下Node/pnpm/Python；本轮证据在 `/tmp/jobpilot-spec006/spec008-*`。不连接用户库进行测试，不读取真实密钥，用户自行配置。仅维护本Spec，过程反馈走消息。
- PASS后替换本机App/DMG并打开模型页，清理本轮临时包；更新README相关使用步骤。回滚可恢复上一候选源码并重建，runtime配置格式不变。不commit/push。

## 交付结果

2026-11-17 **独立验收PASS，Implemented**，风险S3（页面S2）。本机App/DMG已更新并启动，设置子菜单展开，当前停在独立模型页；未保存或更改用户模型配置。

- **AC-001/002**：四个子菜单进入 `/settings/models`、`/settings/assistant`、`/settings/templates`、`/settings/general`，旧链接兼容、刷新、前后退及窄屏导航通过。模型页仅一处标题、720px单列表单，无DeepSeek按钮或助手轮询；实际完成模型列表选择和手动输入。1440/390px截图无横向溢出。
- **AC-003/004**：独立探针以231个跨供应商ID验证全量返回及去重、获取不保存；无效响应失败关闭，上游回显凭证不泄露，新密钥仅发往新地址。打包版实际请求 `/v1/models`，随后执行一次合成连接测试并保存；恶意Host/Origin/cross-site均403且无外部请求。密钥不回显，原配置权限、留空保留、地址变化/竞态失效、20秒总时限和2MiB响应限制复用有效实施证据。
- **AC-005**：相关API18项、Web23项、Ruff/Pyright/lint、契约及构建通过；内置后端启动和包审计通过。独立新增API3项通过；唯一G4所有者沿既有sandbox设施定向执行 `pnpm exec playwright test -c playwright.config.ts standalone.e2e.ts --grep 'settings navigation'`，1项通过，场景8.7s/总9.0s。未重跑目标Agent、旧生命周期或数据库迁移全套。
- 实施证据：`/tmp/jobpilot-spec006/spec008-implementation/ledger.jsonl`、`input-hashes.json`、`candidate-identity.json`。独立证据：`/tmp/jobpilot-spec006/spec008-acceptance/ledger.jsonl`、`g1-independent-executed.log`、`g4-settings.log`及同目录输入/候选清单；代表截图为 `settings-model-wide.png`、`settings-model-narrow.png`。失败后的定向重跑原因在账本，不另生成过程报告。
- 设置重构原交付产物（最新导航维护包见下文）：App `apps/desktop/out/JobPilotCompanion-darwin-arm64/JobPilotCompanion.app`；DMG：`apps/desktop/out/make/JobPilotCompanion.dmg`，159429944 bytes，SHA256 `9337b13ca5acb63fe177dc4cceb5b7ba75364057c02cea940c5245091f2596f7`。App常规文件合计368783572 bytes，候选清单SHA256 `cd084d450d77a85c86e498b847913acd76295de060f8649127bc51fa5cfc861e`。复制交付核对DMG和内置后端哈希，未另行重建。
- 本机从旧App正常退出后升级，runtime配置逐字节保持，业务数据及Session未删除。升级记录见独立证据目录 `local-delivery.json`。本轮临时App/DMG已清理，当前正式包、原始证据、工具链及用户备份保留；未commit/push。

本轮均使用合成凭证和本机模型服务，真实BOSS写入及付费模型请求为0；未做真实DeepSeek、Windows、签名或公开发布。当前用户自行填写密钥后即可获取其服务可用模型，服务不支持列表时可手动输入ID。

### 导航视觉维护（2026-11-17）

用户要求主导航与“设置”对齐、全部导航增加图标，随后指出展开/收起高度抖动并要求增加二级缩进。本次S1局部样式补正已通过独立审查并交付；已有图标与路由保持。

根因是43px菜单盒子仍使用50px/56px文本行高，且子项外边距在折叠动画切换overflow时改变折叠方式。隔离纯导航页面复现：侧栏和抽屉展开末尾185→181px，收起整体276→273px。统一43px行高、将标题外边距放到稳定父项，并使内层菜单保持flow-root格式上下文；保留动画，二级左内边距从14px改为34px，一级仍14px。

同一布局探针前后对照通过：两种导航的展开末尾整体457→457px、收起273→273px，标题Y变化0，子菜单自然高度与scrollHeight均184px。只执行该导航探针；无后端、用户数据或真实模型调用。为交付执行一次Web构建及Electron打包，包审计无失败，复用原后端可执行文件。未跑API、单元/完整端到端或额外lint/typecheck。

证据位于 `/tmp/jobpilot-spec006/spec008-nav-motion/`：`motion.diff`、`before.json`、`after.json`、`geometry-summary.json`、`ledger.jsonl`、`input-hashes.json`及`candidate-identity.json`。当前App与DMG已同步至仓库 `apps/desktop/out/`；DMG为159432756 bytes，SHA256 `9f535d1ffc299231b6106f01377eca042945e0e620b1e9beebb5f41dd6552cbf`。本机已启动，runtime配置保持，临时App/DMG已清理，未commit/push。独立审查复核逐帧证据与源码，不重复执行检查；原生桌面控件树读取/点击受工具限制，未另行确认展开后的原生窗口，动画与缩进结论来自上述真实浏览器布局探针。升级记录见 `local-delivery.json`。
