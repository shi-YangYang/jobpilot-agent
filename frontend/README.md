# Frontend

前端业务代码目录。已经确认的基础技术栈包括：

- Node.js 24 LTS、pnpm、Vue 3 SPA、Vite 和 Vue Router；
- TypeScript strict、Composition API 和 `<script setup>`；
- Pinia 管理客户端状态，TanStack Vue Query 管理服务端状态；
- Element Plus 按需引入；
- `openapi-typescript` + `openapi-fetch` 生成类型安全的 API 边界；
- ESLint、Prettier、`vue-tsc`、Vitest、Vue Test Utils、MSW 和 Playwright。

Spec 001 前端已经初始化，包含岗位列表、结构化画像和岗位详情三个页面。`openapi.json` 来自 FastAPI，`src/api/schema.d.ts` 由 `openapi-typescript` 生成，禁止手工编辑。

前端在开发和运行环境中均通过 Docker 启动。开发容器内可执行：

```sh
pnpm format
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm openapi:generate
```

服务端状态、缓存和任务轮询由 Vue Query 管理；任务进入终态后停止轮询。

完整约束见 [`/constitution/tech-stack.md`](../constitution/tech-stack.md) 和 [`DEC-002`](../.ai/decisions/DEC-002-runtime-and-dependencies.md)。
