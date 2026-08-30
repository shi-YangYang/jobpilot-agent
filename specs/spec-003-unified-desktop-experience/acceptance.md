# Spec 003 最终验收报告

## 结论

- 状态：**PASS**。
- 最终候选：Windows 11 x64 packaged Electron `JobPilotCompanion.exe`，SHA-256 `664b3f4f5b392073a724353380766f47766c47bd9137bb555a9597ce7c407752`。
- 最终 G4：规范入口执行一次，`1 test passed`，Playwright `2.4m`，完整入口墙钟 `150.82s`；7 次 packaged Electron 启动、11 个合成场景全部完成。
- 安全结果：合成 Fixture 写入 `3`，真实 BOSS Origin/账号/消息均未使用，`realBossWrites=0`，开发者模式写入增量 `0`。
- 验收角色说明：前九轮独立验收持续发现并固定缺陷；用户于 2026-08-30 明确要求简单验收脚本缺陷由协调 Agent 直接修复、不再创建子 Agent。最终固定组合因此由协调 Agent 直接执行规范 G4；没有把实施测试或源码审阅冒充运行时结果。
- 未提交、推送或创建 PR。Windows 安装包仍未签名，公开分发前仍需代码签名决策。

## 最终修复闭环

| 问题 | 根因 | 最终处理 |
| --- | --- | --- |
| acceptance 被 10 GiB 门禁反复阻塞 | `preflight-spec003.ps1` 把需要构建的 implementation 和只消费固定候选的 acceptance 使用同一磁盘预算；该阈值不属于 Spec | 固定为 implementation `>=10 GiB`、acceptance `>=5 GiB`，低于各自阈值仍失败关闭；当前 acceptance G0 在 7.71 GiB 完整 PASS |
| Preload 安全探针假失败 | harness 手工调用 Electron 43 类型中不存在的 `getLastWebPreferences()`，误以为它会回显完整构造参数；实际 `preload=undefined` | 删除私有 preferences echo；以 packaged `app.asar` 含 `dist/src/preload.js`、产品 bridge 完成受信任 IPC、BOSS 两种 bridge/Node 全局均不存在的联合证据验证边界 |
| G4 失败后遗留容器和 8080 | `accept-spec003.ps1` 的 `finally` 只清环境变量 | 失败时仅按精确 `com.docker.compose.project=jobpilot-spec003-acceptance` label 停止运行中容器；保留 Volume/network/失败工件，且不覆盖原始错误。实际失败运行已证明 8080 恢复为 0 listener |
| 开发者页标题定位假失败 | Vue 实际使用 `<strong>`，测试错误查询 `heading` role；Playwright 快照已显示文本存在 | 改为精确文本定位，并增加静态回归约束；随后最终 G4 通过开发者模式及不持久化场景 |

每个固定 product+harness 组合最多执行一次 G4。失败后只有相关 harness 及其哈希发生变化才形成新组合；没有对任一失败组合重跑。

## 最终验证账本

| Gate | 结果 | 证据 |
| --- | --- | --- |
| 角色化 G0 | PASS | Docker 29.6.1、Compose 5.3.0、Windows 11 build 22631、Node 24.13.0、pnpm 11.20.0、uv 0.11.2；acceptance 磁盘 7.71 GiB，要求 5 GiB；8080、Compose、Manifest、构建上下文、userData 和数据库隔离全部通过 |
| Preload/失败收口定向 G1 | PASS | `desktop-security.spec.ts` + `spec003-scripts.spec.ts`：2 files / 14 tests |
| G1-runtime | PASS | 5 files / 36 tests，`2.62s` |
| Companion G2 | PASS | 完整 format、lint、typecheck、14 files / 221 tests；最终定位器变化后再次通过 format、lint、typecheck 与定向测试 |
| Package/AST/inventory | PASS | `app.asar` 包含 `dist/src/main.js`、`dist/src/preload.js`；3 个 PowerShell 脚本 0 parse errors；Playwright inventory 为 1 test / 1 file |
| G4 packaged E2E | PASS | 规范命令 1 次；1/1 test；7 packaged executions；11 scenarios；墙钟 150.82s |
| Git 差异卫生 | PASS | `git diff --check` 退出码 0 |

产品/package/镜像输入在最终两项 harness 修复中未变化，因此按证据失效边界保留已有 G3 package/audit；没有为测试定位器变化重建相同产品镜像或安装包。

## 原子 G4 证据

最终 `spec003-g4-evidence.json` 原子发布成功，临时 ledger 文件为 0：

- `g4CommandExecutions=1`；
- `packagedExecutions=7`；
- 正式路由 `8/8`；设置按钮 `11/11`；托盘动作 `4/4`；场景 `11/11`；
- Fixture 流程：search loads `2`、detail loads `4`、contact opens `2`、conversation loads `3`；
- `fixtureWrites=3`、`realBossWrites=0`、`developerFixtureWriteDelta=0`；
- `productBossPartitionsSeparated=true`；
- `productRoutePreservedAcrossOpenBoss=true`；
- `recoveryBlockerPreserved=true`；
- 合成旧数据升级前后均为 `2` 条；正确密钥写入 fingerprint，错误密钥保持 `NULL`；
- 显式退出后 BOSS Session 文件计数 `48`，PostgreSQL 命名 Volume 保留，8080 listener 与 Companion 进程均为 0。

## AC-001～AC-010 映射

| AC | 结论 | 最终运行证据 |
| --- | --- | --- |
| AC-001 | PASS | packaged Electron 主窗口访问岗位、画像、Pipeline、沟通、日历、通知、统计、自动化设置 8 条正式路由，不打开外部产品浏览器 |
| AC-002 | PASS | 逐路由扫描正式 DOM，无外部 Web、配对、结构检查、值解析、手动同步或测试报告控件 |
| AC-003 | PASS | `--developer-mode` 当次可见且只开放只读诊断；下一次无 flag 启动后入口和 IPC 均不存在；写入增量 0 |
| AC-004 | PASS | 合成搜索→详情→详情内沟通流程完成，不依赖手动检查或同步；Fixture 写入 3，真实写入 0 |
| AC-005 | PASS | 产品/BOSS 使用不同 WebContents 和 Session identity/storage；产品 bridge 受 IPC sender 门禁保护，BOSS 无 Desktop/legacy bridge 与 Node 全局；双向导航、Cookie/Storage 和 Session 持久化隔离通过 |
| AC-006 | PASS | 真实占用 8080 的 blocker 保持原 owner/marker，桌面进入 recoverable error；释放后同一进程重试恢复 ready |
| AC-007 | PASS | 全新冷启动自动认证与首次引导中断完成；再次启动从真实持久状态恢复已完成步骤 |
| AC-008 | PASS | 合成 Spec 002 正确密钥升级保留 2 条旧数据并写入 fingerprint；错误密钥失败关闭、数据不变、fingerprint 保持 NULL |
| AC-009 | PASS | 11 个设置动作、4 个托盘动作和单一正式 BOSS 工作区入口全部枚举；无仅供 Fixture 驱动的正式控件 |
| AC-010 | PASS | 关闭主窗进入托盘、托盘恢复、显式退出顺序完成；只停止验收 Compose 服务，Volume、配置和 BOSS Session 保留 |

## 最终固定指纹

| 输入 | SHA-256 / image ID |
| --- | --- |
| packaged executable | `664b3f4f5b392073a724353380766f47766c47bd9137bb555a9597ce7c407752` |
| packaged `app.asar` | `aee8f1248991ab655c7fbcf36435437cc8dddd43ec92c2fd97ed945a98a53d55` |
| packaged Compose | `84bd207fb78d440f9c9ddfd896b1511f179589013b6b2c0c14b80f9811787186` |
| packaged Runtime Manifest | `49a51eb803aa42f6cadaa656f474c0740f421c90f224a27ec8ac9763d9dc1505` |
| packaged env example | `1923fae250938e63417be5fd1d1f9ce8fbcef64d3d4c65d4731019ee769afe0d` |
| Setup.exe | `8462cbb46941dc85e655615bf777f6dc1ffaeac7bbd425b15bbfc41f37d30c9e` |
| full.nupkg | `dd0dc98a1925d40aa4467b262e772b3ab1ed2c876375a75cbf252738f20929f7` |
| `RELEASES` | `44e406a98cc5eddf5b08270f6ce99d819127947335062eee61b4159e98b88fdb` |
| `SHA256SUMS.txt` | `be065c73c7bdf8e78e6e2c85179a122a196d968e16e33209d382316032128710` |
| preflight script | `4eda7e0813f0a8af4a96798d0756826c2393b3c216fc6b51c6bbd5581a71d5db` |
| acceptance script | `f3c4bf8e38bed258b3f451fb15fbc9140fbf7b7ca83dc585956e647535e40612` |
| test script | `e35d0c55890885d7d234f98eb18563f3a37de2dbb0a2df0f7fb19091a29e2cb8` |
| Playwright config | `996efe31b7e05d8b2cd53c65f5f0d268860dae6192ebeaaa4f0199bbf38c2052` |
| Fixture server | `5d63af882c7fa05d46774c2c97c8a5ca802854f813cdcd41f82edff26c88a4b7` |
| desktop E2E | `041c3fe515111e622a03d1d2ea36a5711dc85351a4f1b6be4eb5bc5c28b700b0` |
| Electron owner helper | `195cbf63e103295e07805d5aa939c299e47fb2d6ada98d546057be018e71a388` |
| Electron owner tests | `31b7bf72a324a84bc2b43bef00bbe31cc92e5a5ee2b4b8e3f5417235b3576098` |
| Spec 003 script probes | `9892a2239b5010b47db3a9732f789a7a423661f0fdf9a2bb61e7c31f04168574` |
| Backend image | `sha256:aaa48ef91bc995e9d11eab8ca57d50e44a38c7806ef634889d680ad77efcf7d1` |
| Frontend image | `sha256:b37cdc27937ca6f9383904088c55338e9cd1b39b416999692ba648b8ff5c700d` |

验收签署：2026-08-30。
