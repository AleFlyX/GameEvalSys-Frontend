# Repository Guidelines

本文件适用于 `GameEvalSys-Frontend` 仓库内的人类与 AI Agent。更具体的任务说明优先于本文件；与代码/脚本冲突时以实际 `package.json`、`.github/workflows/` 与源码为准，并回写文档。架构细节见 [ARCHITECTURE.md](ARCHITECTURE.md)，发布/回滚见 [docs/operations/release-rollback.md](docs/operations/release-rollback.md)。

## Project Structure & Module Organization

This repository is a Vite + Vue 3 + Pinia + Element Plus SPA for the game/project evaluation system. Main application code lives in `src/`:

- `src/pages/`：按角色/业务域组织的路由页面（`public/`、`normal/`、`admin/`、`super-admin/`、`scoring/`）；页面私有组件、composables、config 就近放在页面目录下，例如 `src/pages/admin/project/config/`、`src/pages/admin/user/composables/`。
- `src/layouts/`：主布局（`MainLayout.vue`）、侧边栏/顶栏（`components/side-bar/`、`components/head-bar/`）、`PagePanel.vue`。
- `src/components/`：`common/` 通用 UI、`business/` 跨页面业务组件、`icons/`。
- `src/composables/`：可复用 Vue 逻辑（`useLoading`、`useTheme`、`useMessage`、`usePageAgent` 等）。
- `src/domain/`：纯业务规则与数据转换——`auth/`（`session.js` 会话入口、`permission.js` 角色/权限规则、`routeAccess.js` 守卫决策）、`dynamicRoutes/`（转换、菜单状态、按身份缓存与旧缓存迁移）、`menu/`；不直接发请求或弹窗。
- `src/router/`：`index.js`（router 实例与全局守卫）、`permission.js`（动态路由拉取/注入/卸载与缓存恢复）、`routeMap.js`（`componentCode -> 组件` 白名单与未知码诊断）、`modules/publicRoutes.js`。
- `src/stores/modules/`：Pinia 状态与缓存（用户会话/profile、主题、loading、评分、项目）。
- `src/api/`：所有业务请求封装（页面不直接写裸 Axios）。
- `src/utils/`：主 axios 实例 `request.js`、`requestHandler.js`、`ConfirmBox.js`、`chunked-upload/` 等。
- `src/test/`：Vitest setup 与测试辅助页面；测试主要位于 `src/domain/__tests__/`（含 `auth/` 会话/守卫/profile、`routes/` 路由生命周期/菜单缓存、`whitebox/`、`integration/`）。
- `src/auto-imports.d.ts`、`src/components.d.ts`：构建/开发时自动生成的声明文件，已被 `.gitignore` 忽略，不提交、不要手改。

Other top-level paths:

- `upload-bff/`：独立的 Node/Express 上传网关（自己的 `package.json`、`.env.example`、`test/`）。
- `deploy/`：`deploy/cd/`（CI 产物 + Nginx）、`deploy/manual/`（容器内 build + upload-bff）、部署说明；`deploy/dist`、`deploy/cd/dist` 为构建/部署产物，不提交。
- `.github/workflows/`：CI/CD；`.github/PULL_REQUEST_TEMPLATE.md`：PR 模板；`.github/instructions/`：面试分析相关 AI 指令资源，不参与前端构建。
- `scripts/ci/`：CI/CD 工具脚本——`lib/build-meta.mjs`（`createBuildMeta`/`validateBuildMeta`/`verifyBuildMeta`）、`lib/deploy-source.mjs`（`validateCiRun`/`resolveDeploySource`），CLI `write-build-meta.mjs`、`verify-build-meta.mjs`。
- `mock/`：`VITE_USE_MOCK=true` 时的 mock 数据；`public/`：静态资源；`docs/`：开发/架构/运维文档；`AI/`：AI 技能/提示词资源（面试分析、UI 设计等），不参与前端构建与部署。

## Build, Test, and Development Commands

Run from the repository root unless noted. Script names come from `package.json`; if they change, update this file and `README.md`.

- `npm ci`：按锁文件安装依赖（干净环境优先；需要 Node 版本见 `.nvmrc` = 24，`engines` 为 `^20.19.0 || >=22.12.0`；CI 用 Node 24，本地实测 Node 24.24.0/npm 11.21.3 与 Node 26.13.1/npm 12.2.3 均通过，详见 `docs/dev/ci-baseline.md`）。
- `npm run dev`：启动 Vite 开发服务器（`5173`，自动打开浏览器；`/api/v1` → `localhost:8080`，`/api/upload` → `localhost:3001`）。
- `npm run build`：生产构建到 `deploy/dist`。
- `npm run preview`：本地预览构建产物。
- `npm run lint:check`：ESLint 检查（不改文件，CI 门禁）；`npm run lint`：ESLint 自动修复。
- `npm run test:unit` / `npm run test:gate`：非交互执行 Vitest（`vitest run`）。
- `npm run quality:check`：`lint:check` + `test:gate` + `build`，提交前推荐执行。
- `npm run format`：用 Prettier 格式化 `src/`。
- `npm run ci:write-build-meta`：向 `deploy/dist/build-meta.json` 写入构建元数据（CI 执行；本地按需）。
- `npm run ci:verify-build-meta`：校验 `deploy/dist` 的 `build-meta.json` 与 git HEAD 一致。
- `cd upload-bff && npm run dev`：以 Node watch 模式运行上传 BFF；`npm test` 运行 `node --test`；`npm run quality:check` 做语法 + ESLint + 测试。
- 隔离回滚演练命令见 `docs/operations/release-rollback.md`（只能在隔离目录/端口执行，禁止对生产执行）。
- 当前 CD 的 self-hosted runner 已废弃且暂无替代，自动 CD 与 `workflow_dispatch` 回滚不可执行；发布/回滚按 `docs/operations/release-rollback.md` 的手工 `deploy/cd`（已验证 artifact）或 `deploy/manual` 路径执行，详见 `docs/dev/ci-cd-alignment.md`。

## Coding Style & Naming Conventions

Use UTF-8, LF line endings, two-space indentation, final newlines, and no trailing whitespace (`.editorconfig`). Prettier uses semicolons, double quotes, and a 100-character print width. Vue single-file components use PascalCase names for reusable components; composables use `useXxx.js` or `useXxx.ts`; folders use `kebab-case` and page entries use `index.vue`; route names should be stable and align with backend `routeName`/`menuCode`. Keep feature-specific config near its page (for example `src/pages/admin/project/config/`).

Architecture rules:

- 业务请求统一放 `src/api/` 并复用 `src/utils/request.js`；上传/监控例外（`uploadClient`、`monitorService`）仍封装在 `src/api/` 内。
- `src/domain/` 保持纯规则/数据转换，不直接依赖页面上下文；`pages` 只做编排，复杂逻辑下沉到 `composables`/`domain`。
- 会话读写统一走 `src/domain/auth/session.js`（`readSession`/`startSession`/`updateSession`/`clearSession`/`subscribeSession` 等）；不要在页面或请求代码中直接散写 `localStorage` 认证 key。`request.js` 负责 401 单飞刷新与竞态处理，`userStore` 负责 profile 水合（`ensureProfile`/`refreshProfile`）；清理会话必须走 `clearSession`/`clearUserStore`，以同时清理动态路由与菜单缓存。
- 业务路由只来自后端 `GET /auth/routes`；不要重新引入 `normalRoutes`/`adminRoutes`/`superAdminRoutes` 等静态业务路由主定义。新增页面时在 `src/router/routeMap.js` 注册 `componentCode`，并让后端菜单使用相同 `componentCode`；未知码会落到 404 兜底并输出诊断告警（`meta.unknownComponent`），不崩溃。动态路由注入/卸载统一走 `src/router/permission.js` 的 `injectRoutes`/`resetInjectedRoutes`/`fetchAndInjectBackendRoutes`/`bootstrapRoutesFromStorage`；清理动态路由与菜单缓存的唯一入口是 `resetDynamicRouteState()`。
- 菜单缓存按身份隔离为 `menuTree:v2:<role>:<id>`（TTL 24h、版本 2，旧 `menuTree` 仅迁移一次）；不要把菜单/路由缓存当作权限或安全边界。权限规则：`meta.roles` + `meta.permissionCodes`（any）/`permissionCodesAll`（all）；要求非空且用户权限缺失/为空时拒绝；公开路由不触发 `/auth/me`，受保护路由先水合 profile，失败跳 `/403`。
- 前端路由/权限只做导航与展示控制，**后端才是授权权威**；不要把前端菜单、`meta.roles` 或本地缓存当作接口安全边界。
- 修改公共行为（路由、权限、会话、缓存、构建、部署）时同步更新 `ARCHITECTURE.md`、`README.md` 或 `docs/operations/release-rollback.md` 中受影响的部分。

## Testing Guidelines

Use Vitest for unit/domain tests. Name tests with `.test.js`; integration tests may use `.integration.test.js`, and white-box tests are grouped under `__tests__/whitebox/`. Existing suites cover permission logic, session/refresh/route guard/profile hydration (`src/domain/__tests__/auth/`), dynamic route conversion/injection/lifecycle/menu cache (`src/domain/__tests__/routes/`), and menu domain; BFF tests are under `upload-bff/test/` (`node --test`).

- Add focused tests when changing `src/domain/`, permission logic, route conversion/injection, menu processing, request/session behavior, caching, or shared utilities.
- Run `npm run test:unit` before submitting; prefer `npm run quality:check` for release-ready changes. Do not weaken tests to make a failing baseline pass.
- Tests must be non-interactive and use isolated data/mocks; never point tests at production services or real user data.
- If a failure is pre-existing/unrelated, record the exact command/output in the PR instead of silently skipping.

## Documentation Guidelines

- Document what the code actually does: cite real paths, exported functions and script names; do not invent commands or paths.
- 命令以 `package.json` 实际脚本为准；CI/CD 命令与变量以最终 `.github/workflows/*.yml`、`scripts/ci/` 与 `docs/dev/ci-*.md` 为准；workflow 后续调整时同步更新文档。CD 当前因 self-hosted runner 已废弃而不可执行，相关描述不要写成“已验证/可用”。
- 发布/回滚相关变更必须更新 `docs/operations/release-rollback.md`（兼容关系、回滚目标、验证项、检查清单）；发布工程速查/对齐记录见 `docs/dev/frontend-release.md`。
- 文档中不得出现真实凭据、token、Cookie、生产地址、真实用户姓名/学号/账号或生产数据；示例仅使用占位符或隔离测试数据（现有 `.env.template`/`.env.example` 占位符可保留）。
- PR 模板位于 `.github/PULL_REQUEST_TEMPLATE.md`；文档类 PR 也应遵守“测试/风险/回滚”三要素，纯文档可注明不适用项及原因。

## Commit & Pull Request Guidelines

Recent commits use short type prefixes such as `feat:`、`fix:`、`docs:`、`refactor:`、`chore:` followed by a concise Chinese description, for example `feat:完善中间件`、`docs:补充 scoreStore 使用说明`. See `docs/basic/git提交规范.md`. Keep commits scoped, atomic, and imperative; do not mix unrelated refactors/docs.

PR requirements（同时参考 `.github/PULL_REQUEST_TEMPLATE.md`）：

- 摘要（改了什么/为什么/关联 Issue 与任务）、测试结果（实际命令与输出）、风险与回归范围、可执行的回滚方案、UI 截图或录屏（可见 UI 变更必须提供；纯文档/不可见变更说明原因）。
- 涉及路由/权限/会话/部署时，说明兼容性与回滚目标（上一已验证 commit SHA / CI run / 产物）；涉及 `deploy/` 或 workflow 时附隔离验证结果。
- 截图/日志中敏感信息必须打码或使用隔离测试数据；不要附 `.env`、Cookie、token、真实用户数据。
- 纯 Markdown/`docs/**` 变更当前会被 `ci.yml` 的 `paths-ignore` 跳过（详见最终 workflow）；如改动同时影响代码/部署或需要门禁证据，请在 PR 中说明本地执行的门禁命令。

Git/Agent operating rules：

- 除非任务明确要求或负责人指示，Agent 不要自行 `git commit`/`git push`；多个 Agent 共享工作树时，改动留在工作树由负责人统一提交。
- 禁止 `git push --force`、重写共享历史、`git reset --hard`、`git clean -fdx`、`git stash`/`git checkout` 丢弃他人改动；需要切换分支/提交时使用独立 worktree 或先与负责人确认。
- 不要提交 `.env`、`deploy/**/.env`、`upload-bff/.env`、`.env.local`、`.env.*.local`、`.eslintcache`、`deploy/dist`、`deploy/cd/dist`、`node_modules` 以及自动生成的 `src/auto-imports.d.ts`、`src/components.d.ts` 等本地产物（`.env` 已在 `.gitignore` 中按任意层级忽略，`.env.local`/`.env.*.local` 由 `*.local` 覆盖；可用 `git check-ignore -v <file>` 验证）。

## Security & Agent-Specific Restrictions

**禁止操作生产数据与自动部署（硬性约束）**：

- Agent **不得**连接、查询、修改、删除生产数据库/缓存/对象存储/上传目录，不得操作生产服务器上的容器、卷、nginx 配置或 `/opt/gameevaluate-cd/.env` 等宿主机配置；验证只能使用隔离环境、mock 或测试数据。
- Agent **不得**触发生产部署或回滚：不要执行 `gh workflow run cd.yml`，不要对生产主机执行 `docker compose up/down/-v`、`docker system prune`、`docker volume rm` 等；不要以生产 compose/端口/容器名启动演练容器。回滚演练必须在隔离目录、隔离容器名与隔离端口进行，步骤见 `docs/operations/release-rollback.md`。
- 如需验证部署/回滚，使用独立副本/临时目录与 `127.0.0.1:<未占用端口>`，结束后清理演练容器；不要改动或停止生产容器（例如 `gameevaluate-frontend`）。
- 不要执行破坏性操作：避免 `git clean`、批量删除目录、`rm -rf`、`del /s`、`rd /s`、`rmdir /s`、`Remove-Item -Recurse`；删除仅限明确的单个文件路径，清理构建目录优先改名备份（如 `mv dist dist.rollback-<sha>`）以便回滚。不要清空生产上传卷/BFF 数据。
- 发现疑似生产故障/安全事件时：停止操作、保留证据（日志/命令输出/截图）、立即向负责人报告；不要在未确认前自行修复生产或回滚生产。

**凭据与数据**：

- Do not commit secrets. Use `.env.template` / `upload-bff/.env.example` / `deploy/**/.env.template` as the reference for required environment variables; keep local secret values in ignored env files (`.env`、`.env.local`、`.env.*.local`、`upload-bff/.env`、`deploy/**/.env`，已由 `.gitignore` / `deploy/.gitignore` 覆盖，可用 `git check-ignore -v <file>` 验证). 已跟踪的 `.env.development`、`.env.production` 仅保留非敏感默认值，不要写入真实密钥。 不要提交或回显 `JWT_SECRET`、`FILE_RECEIPT_SECRET`、数据库/Redis 密码、access/refresh token、Cookie、`sid`、真实用户信息或生产地址；`FILE_RECEIPT_SECRET` 至少 32 字符且只放在宿主机/密钥管理中。
- 示例、测试、截图、日志、Issue/PR 描述中同样不得包含真实凭据或真实用户数据。
- 修改 `deploy/`、`.github/workflows/`、`package*.json`、`src/` 前先确认任务写作用域与负责人；`frontend-infra`/`frontend-auth`/`frontend-route` 等并行任务的文件不要互相覆盖，冲突时通过负责人协调。
- 不要在 `deploy/cd`、`.github/workflows` 中引入 `pull_request`/fork 可触发的部署路径，不要把仓库/分支信任条件放宽到非 `AleFlyX/GameEvalSys-Frontend` 的 `main`。
