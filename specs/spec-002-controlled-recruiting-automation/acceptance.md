# Spec 002 验收记录

> 结论：`PASS`
>
> 最终独立验收日期：2026-08-26
>
> Spec 状态：`Implemented`

## 验收边界

本记录是 Spec 002 的唯一规范验收文档，合并此前的独立验收、返工报告和交接文档。被合并的中间文件只描述当时候选，不再作为当前状态来源。

最终候选由未参与实施的独立验收 Agent 验证。最终验收未控制真实 BOSS、未创建真实动作、未发送真实消息；真实 G5/G6 只读取此前用户授权形成的脱敏保存证据。

Windows Setup 与 packaged exe 仍为 `NotSigned`。这是公开分发风险，不改变当前功能验收结论。

## 最终验证账本

| Gate | 结果 | 证据摘要 |
| --- | --- | --- |
| G0 | PASS | Docker、Windows、Node、Compose、端口和隔离边界满足规范入口 |
| Backend G1/G2 | PASS | G1 58/58；完整 pytest 94/94；Ruff、Pyright 通过；dev/runtime tag 隔离探针通过 |
| Frontend G1/G2 | PASS | 空 `node_modules` 卷按 frozen lockfile 恢复并通过 16/16；Prettier、ESLint、Vue TypeScript、Vitest 通过 |
| Companion G1/G2 | PASS | Connector 133/133；完整门禁 152/152；TypeScript 与 package 边界通过 |
| G3 | PASS | 迁移、OpenAPI、生成类型、production Docker build、Windows 五项 manifest 和 package 隐私审计通过 |
| G4 | PASS | 71.99s；Compose setup、packaged Electron 1/1、完整产品 verify、密文、P95 和三级删除通过 |
| G5 | PASS | 真实搜索、详情、聊天只读结构和值解析通过；写动作 0 |
| G6 | PASS | 用户授权的单岗位、单动作、单条静态消息为 `succeeded/message_visible`；精确出站计数 1 |

第 14 轮外部依赖恢复序列调用规范 G4 脚本两次：第一次在服务与 packaged Electron 启动前被 Docker registry metadata 故障阻塞；确认外部 registry 状态和基础镜像 digest 已变化后，第二次完整通过。实际启动 packaged 候选并运行 Electron E2E 的 G4 恰为一次。

## G4 产品闭环

最终 packaged 候选验证了以下顺序和边界：

1. 配置风险确认、搜索任务、运行时段、门槛、模板和预算；
2. 搜索并发现两个合成岗位；
3. 两个岗位完成 Spec 001 评估并进入终态；
4. 两次首联成功并按岗位同步会话；
5. 低风险地点问题形成成功回复；私人资料只形成审批；面试只形成待确认项目内日历；
6. 自动跟进成功恰为一次；
7. 点击后证据不足的动作进入 `unknown/confirmation_timeout`，等待后没有重放；
8. 紧急停止取消待动作并禁用自动化；
9. `/dom-changed` 在十秒内使 Connector 与 Backend 进入 `incompatible`，同时保留 Pipeline、Calendar 和 Conversation 可用；
10. 七条同步消息通过 AES-GCM 密文形状、canonical Base64 和明文标记零命中探针；
11. Pipeline、Notifications、Calendar 三个本地 API 的 30 次采样 P95 均严格小于 500ms；
12. 单条消息、单岗位聊天和全部聊天三级删除通过，最终数据库消息行数为 0。

## 功能需求映射

| ID | 结果 | 最终证据 |
| --- | --- | --- |
| FR-001 | PASS | 风险确认、任务/时段/门槛/预算/模板、全局开关、接管和急停门禁成立 |
| FR-002 | PASS | 有界搜索、过滤、去重、来源与平台标识成立 |
| FR-003 | PASS | 发现→评估终态→首联终态→结束批次顺序成立，同任务不并发 |
| FR-004 | PASS | 可见独立 Session、人工登录边界、挑战/结构漂移失败关闭成立 |
| FR-005 | PASS | 岗位映射、JD 版本、过滤和去重成立 |
| FR-006 | PASS | 评估门槛、排序和岗位/动作/Provider/Token/费用预算成立 |
| FR-007 | PASS | 首联使用完整身份、批准模板、事实来源和平台结果追溯；G6 精确一次 |
| FR-008 | PASS | 消息加密读取、搜索和单条/岗位/全部删除成立 |
| FR-009 | PASS | 低风险回复成功；私人资料和面试内容不自动回复 |
| FR-010 | PASS | 简历、微信等个人资料请求只进入审批，未自动发送 |
| FR-011 | PASS | 自动跟进成功恰为一次，没有第二次自动跟进 |
| FR-012 | PASS | Pipeline、统一 Timeline、会话和 Calendar 状态一致 |
| FR-013 | PASS | 明确面试信息形成关联岗位的待确认事件 |
| FR-014 | PASS | 应用内与 Windows 通知成立，摘要不含敏感正文 |
| FR-015 | PASS | 动作幂等、`unknown` 不重放、急停取消和结果追溯成立 |
| FR-016 | PASS | 统计和策略建议可见，系统不自动扩大或修改策略 |
| FR-017 | PASS | 结构变化进入 `incompatible`，自动化禁用，核心 Web 功能继续可用 |
| FR-018 | PASS | 生产 Connector 与版本化 Fixture 分离，只读诊断零写动作 |

## 非功能需求映射

| ID | 结果 | 最终证据 |
| --- | --- | --- |
| NFR-001 | PASS | packaged Electron 启用 sandbox、关闭 Node Integration、启用 Context Isolation，Backend 仅 loopback 配对 |
| NFR-002 | PASS | 应用层密文、通知脱敏、package 隐私和真实副作用零新增成立 |
| NFR-003 | PASS | Origin、路径、结构、身份或结果不确定时失败关闭，不猜测、不重试 |
| NFR-004 | PASS | Timeline 记录评估、模板、内容、事实、策略和结果 |
| NFR-005 | PASS | 岗位、页面、运行时长、Provider、Token、费用和动作预算有界 |
| NFR-006 | PASS | 同任务不并发，`unknown` 等待后仍只有同一动作 |
| NFR-007 | PASS | 集中 Connector、版本化 Fixture 和生产/测试边界成立 |
| NFR-008 | PASS | Windows x64 五项候选由实际 packaged exe 启动；unsigned 如实披露 |
| NFR-009 | PASS | 急停阻断成立，Pipeline/Notifications/Calendar P95 均 `<500ms` |
| NFR-010 | PASS | 授权与风险状态可见，页面不兼容时默认停用 |

## 验收标准映射

| ID | 结果 | 最终证据 |
| --- | --- | --- |
| AC-001 | PASS | 必备风险、搜索、时段、预算和模板配置完成后才可启用 |
| AC-002 | PASS | 可见专用窗口、人工登录、独立 Session 和不保存密码成立 |
| AC-003 | PASS | 搜索后 Pipeline、评估和首联按批次顺序完成 |
| AC-004 | PASS | 合成首联两次成功；真实 G6 为单动作单消息 |
| AC-005 | PASS | 分数、覆盖率、硬冲突和评估失败的拒绝边界成立 |
| AC-006 | PASS | 预算边界和原子计数矩阵成立 |
| AC-007 | PASS | claims、事实来源和敏感内容校验成立 |
| AC-008 | PASS | 合法地点偏好自动回复；私人资料与面试升级 |
| AC-009 | PASS | 自动跟进成功数恰为一 |
| AC-010 | PASS | 简历/微信请求只形成待审批事项 |
| AC-011 | PASS | 明确面试信息形成关联岗位待确认日历 |
| AC-012 | PASS | 改期、取消和确认的组件、契约与状态语义成立 |
| AC-013 | PASS | packaged 结构漂移进入 `incompatible`、禁用并通知 |
| AC-014 | PASS | `unknown` 不重放，急停取消待动作 |
| AC-015 | PASS | 密文和产品 API 的单条/岗位/全部三级删除成立 |
| AC-016 | PASS | Connector 不兼容后核心页面和本地 API 继续可用 |
| AC-017 | PASS | 统计建议不会自动修改设置或扩大授权 |
| AC-018 | PASS | Windows packaged 启动、控制页、BOSS 窗口、通知和急停成立 |

## Spec 完成门禁

| 完成门禁 | 结果 |
| --- | --- |
| 真实搜索、详情和聊天只读识别且零副作用 | PASS |
| 生产 Connector 不依赖 Fixture 专用属性 | PASS |
| 页面、登录、挑战或身份不确定时失败关闭 | PASS |
| 用户授权的单岗位单文字真实 Smoke | PASS |
| package、日志和仓库不保存 Cookie、响应、正文、凭据或截图等敏感产物 | PASS |

## Windows 候选记录

最终验收时五项 manifest 的 SHA-256 如下；本地产物在验收完成后的工作区清理中删除，需要时由规范 G3 重新生成：

| 产物 | SHA-256 |
| --- | --- |
| `JobPilotCompanion-0.2.0 Setup.exe` | `89d7d9c6135592068a0bdcee3373af9cae48fb256a9e528d06bf8c8ce654300f` |
| `JobPilotCompanion-0.2.0-full.nupkg` | `2ead48186acf466e36c8e15329b75d7d50be18ef5e34f559ec3557b3ea052d82` |
| `RELEASES` | `88858b3ee216cb8884c15b859b02b564ac5c7eeb320807ebe520420f992162bc` |
| `JobPilotCompanion.exe` | `5352f79d296c4b4800617be620fe25786fa44d6330e62087eab5a4e67fb4f366` |
| `resources/app.asar` | `d222f36152a4e881615fad13e813f339a1860ddca480ba62e04dec557406185b` |

## 中间返工压缩历史

| 阶段 | 主要问题与闭环 |
| --- | --- |
| 初始验收与返工 1 | 关闭时段/预算、事实来源、风险分流、Connector 失败关闭、真实产品链、日历、搜索条件、UI/追溯和规范 G4 等 12 类缺口 |
| 返工 2 | 修复祖先隐藏元素仍可操作，以及 G3 错用 dev Compose 候选 |
| 返工 3～4 | 修复 packaged 控制页资源路径和 renderer 控制平面未初始化 |
| 返工 5 | 修复多岗位连续处理只同步当前会话 |
| 返工 6 | 建立发送前基线和新对象归因，历史同文案不能误判当前成功 |
| 返工 7～8 | 修复 PostgreSQL 17 密文探针并完成首个完整合成 G4 |
| 真实适配 | 完成搜索、详情、聊天结构和值解析、生产只读同步以及经授权 G6；将真实事故转化为精确授权、单次提交和不重试不变量 |
| 返工 9 | 修复 Frontend dev/runtime 镜像 tag 污染和空依赖卷恢复 |
| 返工 10 | 修复 Forge package 包含临时 userData、Cookie、Storage 和 Cache |
| 返工 11 | 补齐 Fixture 城市字典的生产 Schema 与失败关闭边界 |
| 返工 12 | 修复低风险回复缺失岗位/公司身份，导致未进入 Connector 的问题 |
| 返工 13 | 修复 Backend dev/runtime 隐式 tag 污染和 Pyright `libatomic` 运行时缺口 |
| 返工 14 | 确认 `/dom-changed` 失败为第二次 `openBoss` IPC 未完成的 E2E 竞态；等待产品可观察完成边界后通过 |
| 最终恢复验收 | Docker registry 外部故障恢复后，唯一实际 packaged G4 完整通过 |

中间候选的 `FAIL` 和 `BLOCKED` 是当时有效的缺陷证据；它们已被后续稳定候选的独立验证替换，不代表当前状态。

## 隐私、清理与最终结论

- G5 保存报告最终只读 hash 为 `090d0a12112045ecbcb280ff35ca14ed3afb0e816f05fd2864b9e9a76c414837`；G6 保存报告最终只读 hash 为 `347bd84a3a7b84a2364ae025514fc99680d6a5f007a11dbff8b9788acb391213`。
- 最终验收真实动作新增 0、真实消息新增 0；没有打开、刷新或控制真实 BOSS。
- 隔离 Compose 容器、Network、Volume、临时 userData 和监听端口均已清理。
- 2026-08-26 后续仓库清理只删除可再生依赖、构建/测试产物、验收镜像和已合并的中间 Markdown；未删除 `.env`、主数据库卷、备份或真实用户配置。

最终结论：**PASS**。Spec 002 满足全部功能需求、非功能需求、验收标准和五项完成门禁，状态为 `Implemented`。
