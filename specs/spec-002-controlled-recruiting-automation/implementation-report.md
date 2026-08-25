# Spec 002 实施报告

> 状态：`Completed`
>
> Spec：`spec-002-controlled-recruiting-automation`
>
> 最终更新：2026-08-26

## 实施结论

Spec 002 已完成受控求职自动化的业务核心、Web 产品界面、Windows Electron Companion、BOSS Connector、项目内日历、通知、加密沟通、审批、跟进、紧急停止和可追溯审计。最终独立验收结论为 `PASS`。

首次联系的固定产品顺序为：

```text
搜索页
  → 读取并过滤岗位
  → 进入已绑定岗位详情
  → 点击唯一“立即沟通/继续沟通”控件
  → 确认同岗位详情内聊天弹窗
  → 单次提交批准消息
  → 重开同一会话确认消息持久存在
```

`send_reply` 和 `send_follow_up` 才允许进入既有聊天，并且必须由本地岗位绑定的公司和岗位身份唯一确定会话。

## 最终实现范围

| 组件 | 已实现能力 |
| --- | --- |
| Backend | 搜索任务、批次、预算、岗位导入与评估、动作租约与幂等、风险分流、审批、日历、通知、加密消息、删除、配对和 Connector 状态 |
| Frontend | 自动化设置、Pipeline、岗位证据与评估入口、会话、通知、日历、统计、审批和紧急停止 |
| Companion | 独立 Session、可见 BOSS 窗口、人工登录边界、搜索/详情/聊天解析、受控发送、调度、托盘、Windows 通知和失败关闭 |
| Fixture/E2E | 版本化合成 BOSS 页面、production Docker、packaged Electron、密文、P95、三级删除和结构漂移闭环 |

## 核心安全不变量

1. 外部动作必须由用户预授权规则或当场精确授权覆盖；薪资、面试、Offer、拒绝和个人资料始终升级为人工确认。
2. 页面 Origin、路径、结构、岗位身份、会话身份或发送结果任一不确定时必须失败关闭。
3. 每个发送动作只允许一种提交方式、一次提交；结果未知时记为 `unknown`、停止自动化并保留窗口，不得自动重试。
4. 首联、回复和跟进都必须记录模板、事实来源、策略快照、目标与平台结果；消息正文只以 AES-GCM 密文进入 PostgreSQL。
5. 开发、验收与主项目使用独立 Compose project、数据库和显式 dev/runtime 镜像 tag；测试数据库没有隔离标记时拒绝运行。
6. 临时浏览器 userData、Cookie、Storage、Cache、真实正文、凭据和测试产物不得进入 Windows package。

## 真实 BOSS 适配结果

### G5 只读链

真实登录态下的搜索页、岗位详情页和聊天页均完成结构和值解析验收：

- 搜索页能够读取稳定岗位身份、标题、地点、公司、标签与薪资；
- 详情页能够唯一读取岗位身份和 JD；
- 聊天页能够读取稳定消息 ID、方向、正文和平台时间；
- 登录、挑战、结构或身份不确定时失败关闭；
- G5 全程写动作计数为 0。

### G6 单动作真实 Smoke

在用户对一个精确岗位和一条精确静态正文作出当场授权后，系统完成一次真实发送：

- 动作结果为 `succeeded/message_visible`；
- 重新打开同一会话后消息仍可见；
- Backend 中精确出站正文计数为 1；
- 后续返工与最终验收只读复核保存报告，没有再次发送。

G5/G6 证明真实 Connector 的最小安全边界，不等同于长时间、多岗位的真实生产压测。

## 关键缺陷闭环

| 类别 | 最终约束 |
| --- | --- |
| 默认招呼语与误点击 | 只读同步不得把联系控件当作普通导航；真实写动作必须走精确授权入口 |
| 重复发送与假阴性 | 发送前锁定基线消息集合，成功必须归因于一个新的稳定平台对象；历史同文案不能作为当前成功证据 |
| 输入框有内容但未提交 | 聚焦可见窗口和唯一编辑器，复核组件正文与可用状态，只点击一次唯一发送按钮 |
| `unknown` 后窗口关闭 | 未确认结果保留窗口并停用自动化，不退出应用、不重试 |
| Fixture 与真实页面混淆 | 生产 Connector 不依赖 Fixture 专用属性；合成与真实证据分别记为 G4、G5/G6 |
| 测试污染主数据库 | 所有破坏性测试要求隔离 Compose project 标记，缺失时失败关闭 |
| dev/runtime 镜像污染 | Backend、Frontend 的 dev 与 runtime 使用显式不同 tag，并由规范脚本检查入口、命令和依赖 |
| package 泄漏 userData | Forge 显式排除 `.tmp-*-user-data`，构建前后执行 package 内容和敏感形态审计 |

## 规范验证入口

```powershell
pwsh -File scripts/preflight-spec002.ps1
pwsh -File scripts/test-spec002.ps1 -Layer backend -Target invariants
pwsh -File scripts/test-spec002.ps1 -Layer frontend -Target automation
pwsh -File scripts/test-spec002.ps1 -Layer companion -Target connector
pwsh -File scripts/test-spec002.ps1 -Layer backend -Target all
pwsh -File scripts/test-spec002.ps1 -Layer frontend -Target all
pwsh -File scripts/test-spec002.ps1 -Layer companion -Target all
pwsh -File scripts/test-spec002.ps1 -Layer contract
pwsh -File scripts/test-spec002.ps1 -Layer build
pwsh -File scripts/accept-spec002.ps1 -ComposeProject jobpilot-spec002-acceptance
```

G5/G6 不属于可重复的自动化回归入口。尤其 G6 必须由用户对精确目标和正文重新授权，不能为了测试而重复执行。

## 最终验证摘要

| Gate | 结果 |
| --- | --- |
| Backend G1/G2 | PASS；G1 58/58，完整 pytest 94/94，Ruff/Pyright 通过 |
| Frontend G1/G2 | PASS；隔离空依赖卷恢复 16/16，完整格式、Lint、类型和测试门禁通过 |
| Companion G1/G2 | PASS；133/133、152/152 |
| G3 | PASS；契约、production Docker、Windows package 与隐私审计通过 |
| G4 | PASS；71.99s，packaged Electron E2E 1/1 |
| G5 | PASS；真实三页只读，写动作 0 |
| G6 | PASS；单动作、单消息、持久化可见 |

## 可再生产物与剩余风险

- `backend/.venv`、各项目 `node_modules`、`dist`、`out`、Playwright 报告和临时 userData 都是可再生产物，不属于源码交付；2026-08-26 收尾时已从工作区清理。
- Spec 002 专用验收 Docker 镜像是可再生缓存，收尾时按精确 tag 删除；主项目镜像、数据库卷、`.env` 和备份不在清理范围。
- Windows Setup 与 packaged exe 已通过功能验收，但 Authenticode 仍为 `NotSigned`。正式公开分发前应取得代码签名证书并重新构建、签名和验收发布候选。
- BOSS 页面和平台规则可能变化；任何结构变化都应触发 `incompatible`，不得通过放宽选择器或自动重试绕过。

## 最终结论

实施完成。详细逐项验收与中间返工压缩历史统一保存在 [`acceptance.md`](acceptance.md)。
