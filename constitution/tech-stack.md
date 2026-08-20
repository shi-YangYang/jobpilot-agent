# 技术栈与约束

> 当前为开发前技术基线。具体版本、依赖和部署方式必须在已批准 Spec 的 `plan.md` 中确定。

## 前端

- Vue 3；
- TypeScript，严格模式；
- Pinia；
- 具体构建工具、UI 组件库和测试框架待技术 Plan 确认。

## 后端

- Python；
- FastAPI；
- Pydantic；
- PostgreSQL；
- 具体 Python 版本、包管理器、ORM 和迁移工具待技术 Plan 确认。

## Agent 与模型

- MVP 使用单一 LangGraph Workflow；
- 岗位解析、匹配、建议和保存作为工作流节点，不拆成产品内 Multi-Agent；
- 业务层通过 Provider Adapter 隔离模型供应商；
- 所有模型输出必须通过结构化 Schema 校验；
- 记录模型、提示、评分规则和生成时间等可追溯版本信息。

## 暂不引入

- Redis 和分布式任务队列；
- pgvector 或其他向量数据库；
- 浏览器插件及招聘平台自动化；
- 微服务和分布式部署。

只有已批准 Spec 和技术 Plan 证明存在真实需求时，才能引入以上组件。

## 安全与数据

- 示例、测试和开源数据只能使用合成数据；
- 日志不得记录完整简历、联系方式、聊天内容、Cookie、Token 或 API Key；
- 外部副作用必须 Human-in-the-loop；
- 数据模型应保留导出、修正和删除路径。
