---
id: DEC-016
title: 允许 BOSS 同源只读数据接口
status: Accepted
date: 2026-08-23
deciders:
  - user
supersedes: null
superseded_by: null
related_specs:
  - spec-002
---

# DEC-016：允许 BOSS 同源只读数据接口

## 背景

真实 BOSS 搜索页的 DOM 薪资使用 Unicode 私有区字体，详情页同时存在两个 `.job-sec-text` 正文候选。搜索薪资可通过可信字形匹配读取，但详情页的技能区段、最近内层标题和最近前置标题三个受约束 DOM 假设均无法唯一归属 JD。继续选择第一个、最长或模糊匹配的正文会违反失败关闭原则。

BOSS 可见页面本身通过同源 `/wapi/` GET 请求加载岗位列表和详情数据。用户于 2026-08-23 明确批准在受控边界内使用这些未公开的只读数据接口，以获得稳定岗位标识、`securityId` 和 JD；该批准不扩展到任何写接口、隐藏浏览器、验证码/风控绕过或 Cookie 导出。

## 决定

允许 Electron Companion 的 BOSS Connector 使用当前专用可见 BrowserWindow 的既有登录 Session 发起同源只读 GET，请求范围固定为：

- `/wapi/zpgeek/pc/recommend/job/list.json`；
- `/wapi/zpgeek/search/joblist.json`；
- `/wapi/zpgeek/job/detail.json`。

同时固定以下边界：

- Origin 必须精确等于当前 Connector 配置的 BOSS HTTPS Origin；Acceptance Fixture 只允许既有回环测试 Origin；
- 只能使用 `GET`，不得提供通用 URL、Method、Header 或 Body 代理；
- 请求使用当前 BOSS BrowserWindow 的 Session，不读取、序列化、记录或导出 Cookie、Storage、认证 Header 或账号凭证；
- 搜索响应中的 `encryptJobId` 必须与当前页面或岗位链接 ID 一致，详情请求只能使用同一搜索记录的 `securityId`；若使用页面已加载的详情资源作为只读诊断来源，必须再以当前路径、DOM 标题和公司信号交叉确认身份；
- 响应必须通过版本化 Schema、数量上限、字符串长度和岗位身份校验；未知字段不得直接传播到核心模型；
- 日志、通知、诊断和测试产物只保存状态、计数、长度、路径类型和参数名称，不保存真实 JD、岗位、公司、招聘者、`securityId` 或响应原文；
- 单次检查或单个批次对同一资源不自动重试。登录失效、挑战、非 2xx、非成功业务码、Schema 漂移、身份不一致或超限时立即失败关闭；
- Connector 默认关闭、用户可见、可接管和紧急停止边界保持不变；所有联系、发送、投递和平台修改仍走原有确认与幂等门禁。

## 与既有决策的关系

本决策仅修订 `DEC-014` 中“不使用未公开接口”的绝对限制，将其替换为“只允许本决策列出的同源只读 GET”。`DEC-014` 的可见浏览器、失败关闭、禁止绕过和高风险动作确认边界继续有效，通用风险知悉由 [DEC-021](DEC-021-direct-job-requests.md) 取消；`DEC-015` 的专用 Session、沙箱和进程隔离继续有效。

## 影响

- Spec 002 和 Technical Plan 需要增加 API allowlist、Schema、身份交叉验证、零重试和隐私不变量；
- 真实搜索与详情值读取优先使用受约束 API，DOM 继续承担页面能力、登录/挑战、当前可见目标和动作结果验证；
- API 变化与 DOM 变化同样视为 Connector 兼容性失败，不得静默降级为猜测数据；
- 该能力仍是非官方实验性 Connector，可能因平台策略或接口变化停止工作。

## 未选择方案

- 继续猜测两个 DOM 正文候选：无法证明语义正确；
- 保存或上传真实 DOM/JD 供人工标注：违反当前诊断隐私边界；
- 读取或导出 Cookie 后由 Backend 请求：扩大凭证暴露面；
- 通用 `/wapi/` 代理：权限过宽，可能被误用于写接口或无边界采集。
