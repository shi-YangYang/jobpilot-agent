# Frontend

前端业务代码目录。已经确认的基础技术栈包括：

- Node.js 24 LTS、pnpm、Vue 3 SPA、Vite 和 Vue Router；
- TypeScript strict、Composition API 和 `<script setup>`；
- Pinia 管理客户端状态，TanStack Vue Query 管理服务端状态；
- Element Plus 按需引入；
- `openapi-typescript` + `openapi-fetch` 生成类型安全的 API 边界；
- ESLint、Prettier、`vue-tsc`、Vitest、Vue Test Utils、MSW 和 Playwright。

当前尚未初始化工程。只有相关 Spec 获得用户批准、Technical Plan 完成且协调开发 Agent 创建实施 Agent 后，才可以在本目录开始业务实现。

前端在开发和运行环境中均通过 Docker 启动。初始化后的构建、测试和开发命令应同步到根目录 `AGENTS.md` 或本目录的局部 `AGENTS.md`。

完整约束见 [`/constitution/tech-stack.md`](../constitution/tech-stack.md) 和 [`DEC-002`](../.ai/decisions/DEC-002-runtime-and-dependencies.md)。
