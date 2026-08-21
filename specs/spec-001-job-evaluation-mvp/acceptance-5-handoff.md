# Spec 001 第 5 轮独立验收交接

> 状态：`Completed`。独立验收已在 `acceptance.md` 签发 `PASS`。

## 角色与权限

- 你是全新的独立验收 Agent，不得复用任何实施或既有验收 Agent；
- 不得创建子 Agent，不得修改业务代码、配置、Spec、Plan、Decision、宪章、Project Memory 或既有报告；
- 唯一允许保留的仓库写入是在 `acceptance.md` 末尾追加完整“Spec 001 第 5 轮独立验收报告”；
- 可以在工作区外、由本 Agent 唯一拥有的临时目录创建独立探针，必须以只读挂载执行并在结束时删除；仓库最终不得残留探针文件或生成漂移；
- 禁止 commit、push、PR 或修改远程；最终只签发 `PASS`、`FAIL` 或真实 `BLOCKED`。

## 最小必读

1. 根 `AGENTS.md`、`constitution/mission.md`、`constitution/tech-stack.md`；
2. `.ai/decisions/DEC-013-invariant-driven-defect-closure.md`；
3. `.ai/rules/testing.md`、`execution-efficiency.md`、`defect-closure.md`；
4. `.ai/workflows/acceptance.md`、`.ai/prompts/acceptor.md`、`result-report.md`；
5. 当前 `spec.md`、最新第 3 轮 `acceptance.md`、`rework-3.md`；
6. `RW2-001/RW2-002` 相关代码、测试和工作区 diff。

仅在证据冲突时按需读取 Plan、`rework-1.md`、`rework-2.md` 或初始报告；不得从头恢复整个 MVP 历史。

## 必须独立证明的不变量

### INV-CORRECTION

修正只能引用当前岗位成功来源结果中真实存在的证据项；格式合法但语义不存在的索引必须在写入前被拒绝，修正计数和后续评估均不得受影响；有效修正只影响新任务并保留旧结果。

### INV-TRACKING-TIME

UTC 瞬间与浏览器本地时间往返不偏移；`last_contact_at` 与 `follow_up_at` 一致；空值可独立清除；无变化不发送请求，只更新其他字段不改变两个已保存时间；跨日期/年份边界正确。

## 独立探针要求与短路

在运行实施 Agent 的测试或 G2/G4 前，验收 Agent 必须自行创建下列不同探针；不得只复述或重放实施矩阵：

| 不变量 | 独立探针（可选择等价但必须不同于实施用例） | 通过条件 |
| --- | --- | --- |
| INV-CORRECTION | 对真实来源使用语法合法但远超实际长度、仍小于正则上限的索引（例如 98）；再使用首项有效索引和不同状态值 | 远索引返回 422 且数据库/详情修正数不变；首项有效修正进入新任务；旧任务不变 |
| INV-CORRECTION | 使用同岗位的成功历史来源而不是仅使用最新任务，确认校验依据 `source_job_id` 自身结果 | 只按被引用来源的真实列表边界判断，不借用最新结果 |
| INV-TRACKING-TIME | `TZ=Asia/Shanghai` 使用跨年 UTC 瞬间，例如 12 月 31 日 UTC → 1 月 1 日本地；两个字段使用不同值 | 页面本地值和保存后的 UTC 瞬间准确，未修改字段不变 |
| INV-TRACKING-TIME | 页面加载后完全不改字段，以及只改一个非时间字段；独立清空一个时间字段 | 无变化不能产生 PATCH；只改非时间字段不提交/改写时间；清空一个时间不改另一个 |

- 独立探针优先使用工作区外临时 pytest/Vitest/Playwright 文件或直接 API/数据库/浏览器探针；临时文件不得复制实施测试中的相同数据和断言组合；
- 先完成全部独立探针和相关低成本 G1；任一阻塞性探针失败，禁止启动 G2/G3/G4；继续完成本表其他低成本探针后一次性签发 `FAIL`；
- 只有全部阻塞性 G1 通过，才能进入受影响 G2 和一次 G4。

## 环境所有权

- 使用 Compose project `jobpilot-spec001-a5`；建议端口 PostgreSQL `55438`、Backend `58006`、Frontend dev `55179`、production Nginx `58085`；
- 使用 `.env.example`，不得创建真实密钥；复用 BuildKit 缓存，不使用 `--no-cache`；
- 测试只常驻本 project 的 PostgreSQL，避免常驻应用 Worker 与测试 lifespan Worker竞争；
- 不得触碰 `littlebluebook-dev`；结束时只清理本 project 和本 Agent 的外部临时目录。

## 通过 G1 后的最小门禁

1. Backend：相关真实 PostgreSQL测试、Ruff format/check、Pyright；不运行 Backend 全量；
2. Frontend：`TZ=Asia/Shanghai` 的 PositionView 测试、Prettier、ESLint、`vue-tsc`、build；不运行无关 Frontend 测试；
3. G3：确认 Schema、生成输入、Dockerfile 和锁文件未变化后保留证据，不运行 OpenAPI 双轮或无关构建；
4. G4：使用缓存镜像启动一次隔离 production stack，验证 health/readiness，并运行一次 Playwright；不得因报告或重试重复 G4；
5. Hygiene：`git diff --check`、合成数据、敏感信息、日志和临时文件残留检查。

继续保留未失效证据：Backend 全量 23/23、OpenAPI 双轮哈希、CI Worker 隔离、Provider 失败元数据、证据有限修复、100 次性能基准、真实 Provider SHOULD 风险披露。

## 报告与签发

- 报告必须记录两个不变量的对抗性矩阵、独立探针与实施测试的差异、短路是否生效、G0–G4 账本、环境清理和未执行项；
- 任一 `FAIL` 必须包含位置、最小复现、期望、实际、持久化副作用和失效范围；
- 最新报告追加到 `acceptance.md`，不得覆盖历史；
- 全部阻塞性要求满足才签发 `PASS`。
