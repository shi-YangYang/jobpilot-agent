---
id: DEC-006
title: 用户授权后的直接 Git 提交与推送
status: Accepted
date: 2026-08-21
deciders:
  - user
supersedes: null
superseded_by: null
related_specs: []
---

# DEC-006：用户授权后的直接 Git 提交与推送

## 背景

协调 Agent 在执行单纯的 commit/push 请求时曾额外创建审查 Agent 并重复运行提交前验证，增加了不必要的等待。用户希望把 Git 提交动作与功能验收流程分开。

## 决定

用户明确要求 commit 或 push 后，协调 Agent 直接完成必要的暂存、提交和普通推送：

- 不为 Git 提交动作创建子 Agent；
- 不仅为了提交而额外运行测试、构建、Lint、独立审查或发布工作流；
- 不自动创建 PR、Tag、Release、VERSION 或 CHANGELOG；
- 只做执行 Git 命令所必需的范围识别，保留无关修改，禁止强制推送。

## 影响

- 提交和推送会更快，用户需要另行明确要求测试、审查、PR 或发布；
- 本决定只简化 Git 动作，不把未验收实现标记为 `PASS`，也不取消功能开发本身的 SDD 与独立验收门禁；
- Codex/GPT 与 OpenCode/DeepSeek 都必须遵守这一提交偏好。

## 证据与批准

- 用户批准：明确要求以后提交代码无需子 Agent 协调或额外验证，直接提交；
- 日期：2026-08-21；
- 相关 Spec：无，这是仓库级 Git 工作偏好。
