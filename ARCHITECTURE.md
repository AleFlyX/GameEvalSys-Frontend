# GameEvalSys 前端架构说明

> 适用仓库：`GameEvalSys-Frontend`（GameEvalSys 2.0 前端）。
> 本文描述当前 `main` 分支的真实实现，所有路径、函数与变量名均可在仓库中检索到；当代码与文档冲突时，以代码与 `package.json` 实际脚本为准，并回写本文。
> 相关文档：[README.md](README.md)、[AGENTS.md](AGENTS.md)、[docs/operations/release-rollback.md](docs/operations/release-rollback.md)、[docs/basic/frontend-architecture-standard.md](docs/basic/frontend-architecture-standard.md)、[deploy/README.md](deploy/README.md)。
>
> 文档基线（2026-12-23；2026-12-24 评审修复及 Issue #44 后复测）：已按 F01–F05 与 Wave 3（G05 缓存口径、G06-F 请求 ID 与诊断、G07 Page Agent 隔离）及评审修复（刷新失败晚到、页面直写缓存隔离、Page Agent 生命周期、拦截器旧身份静默）的实现校准并复测：`lint:check`、`test:gate`（25 files / 490 tests）、`build` 均通过。若后续代码变化，以实际代码为准并回写本文。发布/回滚相关章节（第 8–9 节与 `docs/operations/release-rollback.md`）见对应手册。

## 1. 系统定位与技术栈

前端是单页应用（SPA），面向 `super_admin`、`admin`、`scorer`、`normal` 四类角色，覆盖登录与会话、动态菜单/路由、用户与评审组管理、项目管理、评分标准、作业提交（大文件上传）、打分、统计与系统监控。

| 维度 | 实现 | 依据 |
| --- | --- | --- |
| 视图 | Vue `^3.5.26` + 单文件组件（`<script setup>`） | `package.json` |
| 构建 | Vite `^7.3.1`，产物输出到 `deploy/dist` | `vite.config.js` |
| 路由 | Vue Router `^4.6.x`，`createWebHistory` | `src/router/index.js` |
| 状态 | Pinia `^3.0.4`（setup store） | `src/stores/index.js` |
| UI | Element Plus `^2.13.1` + `@element-plus/icons-vue`，按需自动导入 | `vite.config.js` |
| 请求 | Axios `^1.13.x`，统一封装于 `src/utils/request.js` | `src/utils/request.js` |
| 图表/导出 | ECharts 6、xlsx、spark-md5（分片哈希） | `package.json` |
| 原子化辅助 | `unplugin-auto-import`、`unplugin-vue-components`、PageAgent | `vite.config.js`、`src/composables/usePageAgent.js` |
| 上传网关 | 独立 Node/Express 服务 `upload-bff/`（端口 3001） | `upload-bff/src/app.js` |
| 测试 | Vitest `^1.0.0`（Node 环境），测试文件位于 `src/domain/__tests__/` | `vitest.config.js` |
| Node | `engines: ^20.19.0 \|\| >=22.12.0`，仓库 `.nvmrc` 为 `24`；CI 使用 Node 24，本地实测 Node 24.24.0/npm 11.21.3 与 Node 26.13.1/npm 12.2.3 均通过（见 `docs/dev/ci-baseline.md`） | `package.json`、`.nvmrc` |

后端为独立的 Java 服务（`GameEvalSys-Backend`），对外路径经 nginx/Vite 代理去掉 `/api/v1` 前缀后转发。前端只负责展示与交互，**业务授权以后端为准**；前端路由/菜单权限仅用于导航与页面可见性。

## 2. 分层与依赖方向

```text
src/pages/**            路由页面：编排布局、调用 composables、消费 store/api
src/layouts/**          主框架：MainLayout + 侧边栏（动态菜单）+ 顶栏
src/components/**       通用组件（common）与跨页面业务组件（business）
src/composables/**      页面/交互逻辑复用（loading、主题、分页、PageAgent…）
src/stores/modules/**   Pinia 全局状态与缓存（用户、主题、loading、评分、项目）
src/api/**              接口封装，只描述请求，不承载页面状态
src/domain/**           纯业务规则与数据转换（路由转换、权限判断、菜单树/SQL）
src/router/**           公共路由、动态路由注入、componentCode 白名单
src/utils/**            axios 实例、请求辅助、分块上传、格式化等工具
```

约定与现状：

- 页面不直接创建裸 Axios 实例；业务请求统一放 `src/api/`，再复用 `src/utils/request.js`。例外：`src/api/submission.js` 为上传创建了独立的 `uploadClient`，`src/api/monitor.js` 为监控创建了独立的 `monitorService`（避免全局错误弹窗），二者仍封装在 `src/api/` 内。
- `src/domain/` 下的模块（`auth/`、`dynamicRoutes/`、`menu/`）以纯函数/响应式状态为主，不直接发请求、不弹窗；页面与 router 调用它们。副作用仅限 `dynamicRouteMenu.js` 对 `localStorage` 的读写。
- 页面私有组件/composables/config 就近放在页面目录下（例如 `src/pages/admin/user/composables/`、`src/pages/admin/project/config/`），跨页面复用再上移到 `src/components/business/` 或 `src/composables/`。
- 没有 `src/domain/index.js` 聚合导出，按子目录显式导入。

## 3. `src/` 目录职责

| 路径 | 职责与关键文件 |
| --- | --- |
| `src/main.js` | 创建应用，注册 Element Plus 样式、Pinia、Router、`v-dev` 指令并挂载 `#app` |
| `src/App.vue` | 根组件，仅渲染 `<RouterView />` |
| `src/pages/public/` | 登录（`login/LoginPage.vue` 及 `components/`、`composables/`）、`about/`、`403/`、`404/` |
| `src/pages/normal/` | 普通用户/评分用户：`home/HomePage.vue`、`submission/index.vue`（作业上传提交）、`scoring/list/`（打分列表）、`scoring/groups/`（项目打分） |
| `src/pages/admin/` | 管理端：`user/`、`project/list/`、`project/edit/`、`project-group/`、`reviewer-group/`、`scoring-std/`、`submission/`、`statistic/`、`project/statistic/` |
| `src/pages/scoring/` | `submission/index.vue`（打分提交界面，`componentCode: scoring-submission`） |
| `src/pages/super-admin/` | `menu/`（菜单管理，含 SQL 预览）、`monitor/server/`、`monitor/online/` |
| `src/layouts/` | `MainLayout.vue`（SideBar + HeadBar + `<RouterView />` + 全局 loading/骨架屏 + PageAgent）、`PagePanel.vue`、`components/side-bar/`、`components/head-bar/`、`test/MainLayoutTemplate.vue` |
| `src/components/common/` | 通用 UI：`data/`（`DataTableColums`、`PaginationBar`、`SearchInput`、`StatCard`、`OverviewCard`）、`form/`（`BaseForm`、`MyBtn`）、`modal/`（`BaseModal`、`BaseConfirmModal`、`SelectionModalShell` 等） |
| `src/components/business/` | 跨页面业务组件：`ProjectCard.vue`、`project/`、`project-group/`、`user/`（表单、用户选择弹窗） |
| `src/composables/` | `useLoading.js`（对接 `loadingStore`）、`useMessage.js`（ElMessage 包装）、`useTheme.js`（主题 DOM 同步）、`useElPagination.js`、`usePageAgent.js`、`useClipboard.js`、`useVModel.js` |
| `src/domain/auth/` | `session.js`（会话读写/兼容旧 key、会话代际、订阅、多标签 `storage` 同步、统一清理）、`permission.js`（角色/权限码判断纯函数）、`routeAccess.js`（守卫认证/权限决策：`getLoginPageRedirect`、`hasRouteAccess`、`resolveAuthAccess`） |
| `src/domain/dynamicRoutes/` | `dynamicRouteConverter.js`（后端节点 → `RouteRecord`，含未知组件诊断标记）、`dynamicRouteState.js`（`menuTree`/`routesReady`、动态路由卸载器注册与 `resetDynamicRouteState`）、`dynamicRouteMenu.js`（按身份缓存菜单，TTL/版本/旧缓存迁移）、`README.md`（历史说明，接口以代码为准） |
| `src/domain/menu/` | 菜单管理规则：`menuNormalizer.js`、`menuTree.js`、`menuView.js`、`menuSql.js`、`menuConstants.js`；由 `src/pages/super-admin/menu/` 使用 |
| `src/domain/__tests__/` | 单元/白盒/集成测试：`authPermission.test.js`、`dynamicRouteConverter*.test.js`、`menuDomain.test.js`、`auth/`（会话、刷新、routeAccess、profile 水合）、`routes/`（路由生命周期、router 集成、菜单缓存、routeMap 诊断）、`whitebox/`、`integration/` |
| `src/router/` | `index.js`（router 实例与全局守卫）、`permission.js`（拉取/恢复/注入/卸载动态路由，导出 `injectRoutes`、`resetInjectedRoutes`、`bootstrapRoutesFromStorage`、`fetchAndInjectBackendRoutes`）、`routeMap.js`（`componentCode → 组件` 白名单 + 未知码诊断）、`modules/publicRoutes.js`（公共路由）、`modules/testRoutes.js`（历史测试路由，未被 `router/index.js` 引用） |
| `src/stores/` | `index.js` 创建 Pinia；`modules/` 下见第 7 节 |
| `src/api/` | `user.js`（`/auth/*` 含 `/auth/me`，以及 `/users/*`、`/admin/online-users` 等）、`menu.js`（`/admin/menus*`）、`project.js`、`project-group.js`、`reviewer-group.js`、`scoring.js`、`submission.js`（上传 + 提交业务）、`statistic.js`、`monitor.js` |
| `src/utils/` | `request.js`（主 axios 实例与拦截器）、`requestHandler.js`（try/catch + 提示包装）、`ConfirmBox.js`、`chunked-upload/`（`ChunkedUploader` + `hash-worker.js`）、`submission.js`、`scoringStandard.js`、`format.js`、`debounce.js` 等 |
| `src/directives/dev.js` | `v-dev` 指令，受 `VITE_DEV_DEBUG_ENABLED` 控制，仅调试使用 |
| `src/assets/` | 全局样式 `main.css`、`base.css`、Logo/图片 |
| `src/test/` | `setup.js`（Vitest setup）、`pages/`、`components/`、`utils/` 测试页与辅助（如 `testChunkedUploader.vue`、`routerTreeData.vue`） |
| `src/auto-imports.d.ts`、`src/components.d.ts` | 由 `unplugin-auto-import` / `unplugin-vue-components` 生成的类型声明；已被 `.gitignore` 忽略，勿手改、勿提交 |

`src/test/` 下的页面不是生产路由来源；`VITE_SHOW_TEST_ROUTES=true` 时 `routeMap` 才会额外注册 `test-*`、`login-test`、`upload-file` 等 `componentCode`（见第 5 节）。

## 4. 启动链路与构建配置

`index.html` 加载 `src/main.js`，顺序如下：

1. 引入 Element Plus 暗黑样式、`src/assets/main.css` 以及 message/message-box/loading 组件样式。
2. 安装 Pinia（`src/stores/index.js`）与 Router（`src/router/index.js`）。
3. 注册全局指令 `v-dev`（`src/directives/dev.js`）。
4. 挂载 `#app`。`src/router/index.js` 在模块加载时创建 router；真正的动态路由注入发生在登录成功后或路由守卫首次命中 404 时（见第 5 节），**不在 `main.js` 中**。

`vite.config.js` 要点：

- 别名 `@` → `src`。
- 插件：`@vitejs/plugin-vue`、`AutoImport`（vue/vue-router/Element Plus resolver）、`Components`（Element Plus 组件按需引入）、`vite-plugin-vue-devtools`；`VITE_USE_MOCK=true` 时追加 `mockDevServerPlugin`（`mock/`，前缀 `/api/v1`）。
- 开发服务器：`host: true`、端口 `5173`、`open: true`；代理 `/api/v1` → `http://localhost:8080`（`rewrite` 去掉 `/api/v1` 前缀，并补充 `X-Real-IP`/`X-Forwarded-For`）；代理 `/api/upload` → `http://localhost:3001`（上传 BFF）。
- 构建：`outDir: "./deploy/dist"`、`chunkSizeWarningLimit: 1500`、`esbuild.drop: ["console"]`；`manualChunks` 拆分 `vendor-element-plus`、`vendor-echarts`、`vendor-xlsx`、`vendor-page-agent`、`vendor-vue-router`、`vendor-pinia`、`vendor-axios`、`vendor` 以及 `layout`、`page-public`、`page-normal`、`page-admin`、`page-super-admin` 等页面分包。
- 构建产物为静态文件（`index.html` + 带 hash 的 `assets/`），不包含运行时后端地址；API 前缀通过相对路径 `/api/v1` 与 nginx/代理配合。
- F02（`frontend-infra`）落地后：CI 仅在可信 `main` 的 `push`/手动触发（非 PR）时执行 `npm run ci:write-build-meta`，在 `deploy/dist/build-meta.json` 写入 `commitSha`、`repository`、`ref`、`runId` 等元数据并校验后上传 `build-output`（保留 30 天）；CD 使用 `scripts/ci/verify-build-meta.mjs` 校验（详见 `docs/operations/release-rollback.md` 与 `docs/dev/ci-*.md`）。本地 `npm run build` 不会自动写入该文件，需要显式执行 `npm run ci:write-build-meta`。

前端构建期环境变量（`import.meta.env`）实际使用情况：

| 变量 | 读取位置 | 默认/说明 |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `src/utils/request.js`、`src/api/monitor.js` | `/api/v1`；Java 接口前缀 |
| `VITE_UPLOAD_BASE_URL` | `src/api/submission.js` | `/api/upload`；上传 BFF 前缀 |
| `VITE_SHOW_TEST_ROUTES` | `src/router/routeMap.js` | `false`；仅 `true` 时注册测试组件码 |
| `VITE_USE_LOCAL_ROUTE` | `src/router/index.js` | `false`；历史兼容开关，当前业务路由始终以后端为准（无 token 时也不会从 storage 恢复业务路由） |
| `VITE_DELAY_REQUEST` | `src/utils/request.js` | `false`；`true` 时每个请求前延迟 5 秒，仅调试用 |
| `VITE_USE_MOCK` | `vite.config.js` | `false`；`true` 时启用 `mock/` 与 mock 插件 |
| `VITE_DEV_DEBUG_ENABLED` | `src/directives/dev.js` | `false`；`v-dev` 调试元素开关（`.env.development` 为 `true`） |
| `VITE_DIRECT_UPLOAD_LIMIT` | `src/pages/normal/submission/index.vue` | 默认 `10485760`（10 MiB）；直传阈值 |
| `VITE_UPLOAD_CHUNK_SIZE` | `src/pages/normal/submission/index.vue` | 默认 `4 * 1024 * 1024`；分片大小 |
| `VITE_UPLOAD_MERGE_TIMEOUT` | `src/pages/normal/submission/index.vue` | 默认 `5 * 60 * 1000`；合并超时 |

仓库 `.env.template` 只列出前几项（`VITE_API_BASE_URL`、`VITE_SHOW_TEST_ROUTES`、`VITE_USE_LOCAL_ROUTE`、`VITE_DELAY_REQUEST`、`VITE_USE_MOCK`）；上传相关阈值当前使用代码默认值，需要覆盖时在本地 `.env.*` 中设置，**不要把真实密钥或生产地址写入版本库**。

## 5. 路由与权限模型

### 5.1 路由来源：静态壳 + 后端动态业务路由

业务路由的唯一来源是后端 `GET /auth/routes`。前端只保留基础设施与组件白名单：

- 静态路由：`src/router/modules/publicRoutes.js` 导出的 `pub`，包含：
  - `/login`（`LoginPage.vue`）、`/about`、`/403`、`/404`；
  - `/`（`name: mainLayout`，`MainLayout.vue`，`redirect: /home`，`meta.requireAuth: true`），其 `children` 中预置两个 `staticFallback: true` 的兜底路由：`/home`（`normal-home`）与 `/normal/submission`（`normal-submission`）；
  - 通配 `/:pathMatch(.*)*` → `/404`。
- 动态业务路由：`src/router/routeMap.js` 只维护 `componentCode → 组件懒加载函数` 白名单；`src/router/modules/testRoutes.js` 当前没有被 `router/index.js` 引入，测试组件实际通过 `routeMap` 在 `VITE_SHOW_TEST_ROUTES=true` 时注册。
- `src/router/permission.js` 的注释明确了历史静态业务路由（`normalRoutes`/`adminRoutes`/`superAdminRoutes`）已移除，不再与后端形成双数据源。

### 5.2 后端路由节点契约

`docs/dev/routeTemplate.json`、`docs/dev/routes*.json` 与 `src/domain/dynamicRoutes/README.md` 给出了参考结构；前端转换器实际读取：

| 字段 | 用途 |
| --- | --- |
| `menuCode` / `path` / `routeName` / `title` / `icon` / `hidden` | 路径、名称、标题与菜单展示 |
| `componentCode` | 经 `mapComponent` 映射本地页面；未命中返回 `NotFound` |
| `roles`（优先）或 `roleCodes`（兜底） | 写入 `meta.roles`，**仅透传后端字段**，不再按路径猜测 |
| `permissionCodes` | 写入 `meta.permissionCodes` |
| `children` | 递归扁平化；无 `componentCode` 且有子节点的分组节点不生成路由记录，仅继续处理子节点 |

转换关键函数位于 `src/domain/dynamicRoutes/dynamicRouteConverter.js`：`convertBackendNodes(data, mapComponent)`、`convertNode`、`flattenBackendNodes`、`buildFullPath`、`resolveRouteRoles`、`resolvePermissionCodes`。子路径会拼接父级完整路径（`admin/...`、`super-admin/...`、`scoring/...`、`home/...` 视为绝对路径前缀），最终生成扁平的 `RouteRecord` 列表。

### 5.3 注入流程

1. **登录后**：`src/pages/public/login/LoginPage.vue` 的 `handleLogin` 调用 `userStore.login(loginForm)`：`startSession` 写入会话（递增会话代际）→ `ensureProfile({ force: true })` 调 `GET /auth/me` 水合角色/权限 → 成功后显式调用 `fetchAndInjectBackendRoutes(router)`；若 profile 加载失败，`login` 抛出错误并停留在登录页（401 会清理会话；业务/网络错误保留 token 但受保护路由会被守卫拒绝）；路由接口失败时 LoginPage 抛出“动态路由加载失败，请稍后重试”。成功则 `setDynamicRoutesReady(true)`，再跳转 `query.redirect` 或 `/home`。
2. **`fetchAndInjectBackendRoutes(router)`**（`src/router/permission.js`）：
   - 用 `readToken()` 读取 token（`accessToken` 或旧 key `token`，自动迁移）；无 token 返回 `false`；
   - 调用 `userApi.getAuthRoutes()`（`GET /auth/routes`）；合法数组（含 `[]`）视为成功：先 `resetInjectedRoutes(router)` 卸载旧动态路由并恢复静态 fallback → `setDynamicMenuTree(data)`（按当前身份写入 `menuTree:v2:<role>:<id>`；空数组清空全部旧菜单缓存并写入当前身份空树）→ `convertBackendNodes(data, mapComponent)` 生成记录 → `injectRoutes(router, records)` 挂到 `mainLayout` 下；返回 `true`；
   - 无 token / 请求异常 / 非数组返回 `false`：卸载旧动态路由并按当前身份重新水合菜单（保留缓存），由调用方 `bootstrapRoutesFromStorage` 回退；不会残留旧账号路由；
   - 合法空树视为成功但不回退：没有业务路由可匹配的深链接最终落到 `/404`（`notFound`），不会死循环。
3. **刷新页面/深链接**：全局前置守卫 `router.beforeEach`（`src/router/index.js`）调用 `ensureDynamicRoutesInjectedIfNeeded`。若 `routesReady.value` 为 `false` 且存在 token，则执行 `initDynamicRoutesAtStartup()`：
   - 优先 `fetchAndInjectBackendRoutes`；失败时 `bootstrapRoutesFromStorage(router)` 按当前身份从菜单缓存恢复（校验身份/版本/TTL，同时水合 `menuTree`）；
   - 最后 `setDynamicRoutesReady(true)`；
   - 若当前导航落在 404/未匹配，则用 `to.redirectedFrom?.fullPath || to.fullPath` 重新导航一次，让新注入的路由参与匹配。
4. **注入去重与卸载**：`injectRoutes(router, routes)` 返回本次实际注入的路由名数组；`addRouteIfMissing` 按路径/名称跳过重复（含同批嵌套子路径）；`meta.staticFallback` 的静态兜底路由允许被后端路由移除并覆盖，注入前保存快照；`resetInjectedRoutes(router?)` 通过 `router.addRoute` 返回的 remover 卸载已注入动态路由并恢复被覆盖的 fallback，返回卸载数量，幂等。`router/permission.js` 在模块加载时向 state 注册 `() => resetInjectedRoutes()`。
5. **状态清理**：`resetDynamicRouteState()` 依次执行已注册的卸载器（默认 `resetInjectedRoutes`）→ `menuTree = []` → `routesReady = false` → 清空全部身份菜单缓存；`userStore` 的登出/401 清理经 `clearSession()` 调用它（`resetRoutes: true`）。

### 5.4 侧边栏菜单

侧边栏 `src/layouts/components/side-bar/index.vue` 不消费扁平化路由，而是消费 `dynamicRouteState.js` 导出的 `menuTree`（并读取 `routesReady` 触发更新），过滤 `hidden` 节点、按层级渲染 `MenuTree`/`MenuItem`；折叠态用 `flattenMenuTree` 将叶子节点平铺。`menuTree` 在 `setDynamicMenuTree` 时写入按身份隔离的缓存 `localStorage["menuTree:v2:<role>:<id>"]`（payload `{ tree, identity, savedAt, version: 2 }`，TTL 24h），模块加载时读取当前身份缓存初始化；旧裸 `menuTree` 缓存只迁移一次后删除。详见第 7.3 节。

### 5.5 认证与权限守卫

`src/router/index.js` 的守卫顺序：

1. `setDocumentTitle(to)`：`meta.title` 存在时设置 `document.title = "<title> -项目评分系统"`。
2. 确保动态路由已注入（见 5.3），必要时重入导航。
3. 调用 `resolveAuthAccess(to, userStore)`（`src/domain/auth/routeAccess.js`）做认证/权限决策：
   - `/login` 且 `userStore.isLogin`（仅 token 判断）→ 重定向 `/home`，不触发 profile 水合；
   - 公共路由（`to.meta.requireAuth !== true`）→ 放行，不触发 `/auth/me`；
   - 受保护路由未登录 → `/login?redirect=<fullPath>`，提示“请先登录”；
   - 受保护路由已登录 → 先 `ensureProfile()` 水合 profile：`profileStatus === 'loading'` 时等待同一请求；`idle/failed`（非 `loaded`）→ `/403`，提示“无法加载用户权限信息，请稍后重试”；
   - `loaded` 后：`canAccessRouteByRoles(meta.roles, userRoles)` 不通过 → `/403`（“无权访问该页面”）；
   - `canAccessRouteByPermissionRules(meta, userStore.permissions)` 不通过 → `/403`（“无权访问该页面”）；
   - 全部通过 → 放行。
4. 页面跳转或 `next(redirect)`；`/403` 为公共页，不会循环。

权限判断语义（`src/domain/auth/permission.js`）：

- 角色：`meta.roles` 为空 → 放行；非空时要求用户角色（`userStore.roles`，来自 profile 的 `roles`，回退 `[role]`）与要求列表有交集；`roles` 可为字符串或数组；用户角色缺失/为空 → 拒绝。
- 权限码：`meta.permissionCodes`（或 `meta.permissions`）为 **any** 语义（任一命中）；`meta.permissionCodesAll`（或 `meta.permissionsAll`）为 **all** 语义（全部命中）；两组同时存在时需同时满足；未要求权限 → 放行；有要求但用户权限为空/未加载 → **拒绝**（不再“空权限放行”）。
- `userStore.permissions` 来自 `/auth/me` profile 的 `permissions`（或 `permissionCodes`），经 `normalizeStringList` 规范化去重；`permissions` 为空数组表示“已加载但无权限”，不会放宽受保护路由。
- `ensureProfile()`：并发请求共享同一 Promise；`loaded` 后默认不重复请求，`failed` 后默认不自动重试（避免风暴）；`refreshProfile()`/`ensureProfile({ force: true })` 可强制重新水合；`profileStatus` 取值 `idle | loading | loaded | failed`，`profileError` 记录最近失败；公开路由不触发 hydration，受保护路由/登录后显式调用才触发。
- 前端规则只控制导航与展示，**后端仍是授权权威**；API 权限不能被前端绕过。

### 5.6 `componentCode` 白名单（`src/router/routeMap.js`）

以下为当前映射（生产默认 `VITE_SHOW_TEST_ROUTES=false`）：

| componentCode | 本地组件 |
| --- | --- |
| `public-login` / `public-notfound` | `src/pages/public/login/LoginPage.vue` / `src/pages/public/404/NotFound.vue` |
| `normal-home` | `src/pages/normal/home/HomePage.vue` |
| `normal-submission` | `src/pages/normal/submission/index.vue` |
| `normal-scoring-list` | `src/pages/normal/scoring/list/index.vue` |
| `normal-project-scoring` | `src/pages/normal/scoring/groups/index.vue` |
| `admin-submission` | `src/pages/admin/submission/index.vue` |
| `admin-project-list` / `admin-project-edit` | `src/pages/admin/project/list/index.vue` / `.../edit/index.vue` |
| `admin-project-group` | `src/pages/admin/project-group/index.vue` |
| `admin-reviewer-group` / `admin-reviewer-group-upsert` | `src/pages/admin/reviewer-group/ReviewerGroupList.vue` / `.../upsert/index.vue` |
| `admin-scoring-stds` | `src/pages/admin/scoring-std/index.vue` |
| `admin-user` | `src/pages/admin/user/index.vue` |
| `admin-statistic` | `src/pages/admin/statistic/StatisticPannel.vue` |
| `admin-project-statistic` / `admin-project-statistic-detail` | `src/pages/admin/project/statistic/index.vue` / `.../detail/index.vue` |
| `scoring-submission` | `src/pages/scoring/submission/index.vue` |
| `super-monitor-online` / `super-monitor-server` | `src/pages/super-admin/monitor/online/index.vue` / `.../server/index.vue` |
| `super-menu-management` | `src/pages/super-admin/menu/index.vue` |

`mapComponent(componentCode, context?)` 未命中时返回带兜底标记的 `NotFound` 组件（避免运行时报错），并通过 `warnUnknownComponentCode` 输出可定位告警：仅包含 `componentCode`/`menuCode`/`routeName`/`path` 白名单字段（单字段截断 120 字符，不输出 roles/permissionCodes 或完整节点）；`routeMap.js` 另导出 `isKnownComponentCode`、`isFallbackComponent`、`warnUnknownComponentCode`。转换器会带 `{ menuCode, routeName, path }` 上下文调用 `mapComponent`；未知组件在路由 `meta` 上标记 `unknownComponent: true` 与 `componentCode`，仍落 404 兜底（mapper 返回 falsy 时回退 `RouterView` 并告警，不崩溃）。新增页面时：在 `routeMap.js` 注册 `componentCode` → 后端菜单/路由使用相同 `componentCode`；路径以 `GET /auth/routes` 返回为准。`docs/dev/routes4.json` 可作为菜单路径示例（如 `/home`、`/scoring`、`/scoring/:projectId`、`/admin/project`、`/admin/user`、`/admin/project/statistic`、`/super-admin/menu`、`/super-admin/monitor/server`），但不是权威数据源。

### 5.7 与后端 B05 权限对齐（前端注意项）

后端 B05（RBAC 权限矩阵与会话安全审计，后端仓库 `GameEvalSys-Backend/docs/security/rbac-matrix.md`）已收紧以下行为；前端页面/拦截器需按此理解报错与权限边界：

| 场景 | 后端行为 | 前端现状与注意 |
| --- | --- | --- |
| `GET /projects/{id}` | 不在安全层做角色限制，由服务层做归属校验：仅管理员（`admin`/`super_admin`）或已分配到该项目的 `scorer` 可读；未授权 scorer/normal 返回业务 `code=403/404`（HTTP 200） | 只在已授权项目上下文调用（列表/打分页经 `/projects/authorized`、`/projects/{id}/groups`、`/projects/{id}/records` 等）；`projectStore` 缓存不是权限依据，后端拒绝时按业务错误处理 |
| `admin` 创建 `super_admin` | 返回 **HTTP 200 + 业务 `code=400`**（“无权创建超级管理员”）；非法角色参数校验返回 HTTP 400 | `src/components/business/user/user-form/UserForm.vue` 与 `src/pages/admin/user/components/UserMultiAddForm.vue` 的 `super_admin` 选项暂时保留（未按登录角色隐藏），admin 提交会被拒绝并提示；后续应隐藏/禁用或给出明确提示（已知项，见第 11 节） |
| `admin` 踢 `super_admin` 会话 | 后端拒绝 `/admin/sessions/{sid}/kick`、`/admin/users/{userId}/kick-all`；`admin` 可踢普通用户及其他 `admin` 的会话 | 在线用户/会话页面当前挂在 super-admin 菜单（`super-monitor-online`，`src/pages/super-admin/monitor/online/index.vue`）；若后续向 admin 开放入口需处理该限制与错误提示 |
| 刷新 token | 成功后**旧 access token 立即失效**（服务端拉黑旧 `jti`）；失败为 **HTTP 200 + 业务 `code=401`**（清除 refresh Cookie；缺参数等为业务 400）；严格单次 refresh 轮换，旧 refresh 重放撤销整个会话 | `doRefreshToken` 走 raw `refreshClient` 并校验业务码，成功后 `updateSession` 再用新 token 重试；失败清理会话/Store/动态路由/菜单缓存并提示；前端不得继续使用旧 token |
| 其他管理约束 | `admin` 不可修改/删除 `super_admin`，不可删除其他 `admin` 或自己，不可修改自己角色；`/admin/menus/**`、`/admin/monitor/**`、`/actuator/**` 仅 `super_admin`；`/admin/sessions/**`、`/admin/online-users/**`、`/admin/users/**` 等由安全层强制角色 | 前端菜单/路由/按钮仅做展示控制，后端才是授权权威；安全层 403（HTTP 403）与业务层 403（HTTP 200 + `code=403`）并存，均由现有拦截器提示（旧身份请求跳过通用提示，见 6.3） |

## 6. 会话模型与请求链路

### 6.1 后端认证接口（前端调用视角）

定义于 `src/api/user.js`，均以 `VITE_API_BASE_URL`（默认 `/api/v1`）为前缀；经 nginx/Vite 代理时 `/api/v1` 前缀会被去掉：

| 方法与路径 | 前端封装 | 说明 |
| --- | --- | --- |
| `POST /auth/login` | `userApi.login` | 返回 `token`、`sid`、`expireTime`、`userInfo`（`refreshToken` 已迁移为 HttpOnly Cookie，不再由前端持久化） |
| `POST /auth/refresh` | `userApi.refreshToken`（`request.js` 内部使用独立 `refreshClient` 调用） | 请求体仅 `{ sid }`，`withCredentials: true` 由浏览器携带 refresh Cookie；返回新 `token`、可选新 `sid`/`expireTime`；成功轮换后旧 access token 立即失效（服务端拉黑旧 `jti`）；失败为 HTTP 200 + 业务 `code=401`（清除 refresh Cookie） |
| `POST /auth/logout` | `userApi.logout` | 服务端注销会话/清除 Cookie |
| `GET /auth/me` | `userApi.getMe`（别名 `getProfile`） | 水合当前用户 profile（`id`、`role`、`roles`、`permissions` 等）；由 `userStore.ensureProfile()` 调用，登录后/受保护路由守卫/显式刷新时触发；公开路由不触发 |
| `GET /auth/routes` | `userApi.getAuthRoutes` | 当前用户动态路由/菜单树 |
| `GET /auth/sessions/me` | `userApi.getMySessions` | 我的会话列表（已封装，当前页面未直接使用） |
| `GET /admin/online-users`、`POST /admin/sessions/{sid}/kick`、`GET /admin/online-users/overview`、`POST /admin/users/{userId}/kick-all`、`GET /admin/sessions?userId=` | `userApi.*` | 管理端在线用户与会话管理 |

权限不再仅依赖登录响应的 `userInfo`：`userStore.login()` 在写入会话后立即 `ensureProfile({ force: true })` 调 `/auth/me` 并持久化 profile；受保护路由守卫也会在 profile 未加载时触发 `ensureProfile()`。`/auth/me` 的 `permissions` 来自后端直接授权菜单；`/auth/routes` 会补全祖先目录，但祖先目录通常无 `componentCode`，不渲染为路由（若未来给展开的父目录配置 `componentCode`，需注意与 `/auth/me` 权限的一致性）。

刷新失败契约为 **HTTP 200 + 业务 `code=401`**（缺 Cookie/参数为业务 400、错误 sid 为 401）；`/auth/refresh` 走 raw `refreshClient`，由 `doRefreshToken` 自行判业务码，任何非 200 业务码均按刷新失败处理。刷新成功后旧 access token 立即失效，前端必须使用新 token 重放/替换本地存储。

### 6.2 本地会话存储（`src/domain/auth/session.js` + `src/stores/modules/userStore.js`）

会话读写统一经 `src/domain/auth/session.js`（`request.js`、`userStore`、`router` 共用）：

| Key | 内容 | 说明 |
| --- | --- | --- |
| `accessToken` | JWT access token | 新 key，请求拦截器优先读取 |
| `token` | 同 token | 历史兼容 key，登录/刷新时同时写入；清理时同时删除 |
| `sid` | 会话 ID | 刷新接口请求体使用；缺失时 `doRefreshToken` 抛错 |
| `expireTime` | 过期时间字符串 | 仅持久化展示，前端不据此主动登出 |
| `userInfo` | `{ id, username, name, role, roles, permissions/permissionCodes, ... }` | 登录后写入，profile 水合后回写；刷新页面时用于恢复 `userStore`；损坏 JSON/非对象会被安全清理 |
| `refreshToken` | （无） | 历史 key，仅在清理时删除；refresh token 仅存于 HttpOnly Cookie |

`session.js` 关键导出与语义：

- 读：`readSession()`、`readToken()`、`readSid()`、`readExpireTime()`、`readUserInfo()`、`hasSession()`、`migrateSessionStorage()`；只有旧 `token` 时自动补 `accessToken`；损坏 JSON/非对象安全清理，存储抛错时使用内存兜底，不抛错/不白屏。
- 写：`startSession(obj)`（新登录：递增 epoch、清旧残留字段、写 `accessToken`+`token`/`sid`/`expireTime`/`userInfo`，事件 `source: 'login'`）、`updateSession(partial, source)`（刷新/资料回写，不递增 epoch）、`saveSession(partial, { bumpEpoch, source })`、`clearSession({ source, external, resetRoutes = true })`（清全部认证 key 含历史 `refreshToken`、递增 epoch、调用 `resetDynamicRouteState()`、通知 `cleared`）。
- 代际与订阅：`getSessionEpoch()`、`invalidateSessionEpoch()`、`createSessionSupersededError()`/`isSessionSupersededError()`；`subscribeSession(listener)` 返回取消函数，事件类型 `updated`/`cleared`/`synced`（带 `session`、`epoch`、`source`、`external`、`tokenChanged`）。
- 多标签：模块加载时在浏览器环境自动 `initSessionStorageSync(window)` 监听 `storage` 事件；`handleStorageEvent`/`syncSessionFromStorage`/`teardownSessionStorageSync` 可测试/手动控制；外部退出清空 Store，外部登录/切换/token 轮换同步会话并把 profile 置 `idle`（不自动请求 `/auth/me`）。

`useUserStore` 关键实现：

- 状态：`token`、`sid`、`expireTime`、`userInfo` 初始值通过 `readSession()` 安全恢复；`isLogin = computed(() => !!token.value)`；`profileStatus`（`idle|loading|loaded|failed`）、`profileError`、`isProfileLoaded`；`roles`（优先 profile `roles`，回退 `[role]`）；`permissions`（profile 的 `permissions` 或 `permissionCodes`；空数组不会放宽受保护路由）。
- `ensureProfile({ force })`：无 token 返回 `null`；`loading` 复用同一请求；`loaded` 默认复用；`failed` 且非 force 直接返回 `null`（不自动重试）；force 重新请求。`refreshProfile()` = `ensureProfile({ force: true })`。创建 Store 时只读 session，**不自动请求 `/auth/me`**。
- `login(loginForm)`：`POST /auth/login` → `startSession` 写会话/递增 epoch → 立即 `ensureProfile({ force: true })` 并持久化 profile → resolve；若 profile 失败则 reject 并停留在登录页：`/auth/me` 返回 401（HTTP 或业务 `code=401`）会清理会话，业务/网络错误保留 token 但 `profileStatus='failed'`、`permissions=[]`，受保护路由被守卫拒绝（重新登录/刷新页面/`refreshProfile()` 可恢复）。
- `logout()`：开始即 `invalidateSessionEpoch()` → `POST /auth/logout` → `finally` 中 `clearUserStore()`（清 session+Store+动态路由与菜单缓存，并安全跳转 `/login`）；接口失败仍清理并保留 reject。
- 多标签：外部退出→清空 Store/权限/profile/路由缓存；外部登录/切换/token 轮换→同步会话并将 profile 置 `idle`（等待受保护导航或显式 `ensureProfile`）；仅 `userInfo` 更新→同步 `userInfo`，不误增 epoch、不重置已加载状态。
- `clearUserStore()` / `clearSession()` / 多标签外部退出会触发 `cleared` 事件；`scoreStore`/`projectStore` 自行订阅 session 事件并清空内存与已登记的用户缓存持久化 key（见 7.2、7.4 与 `docs/dev/app-cache.md`）。

### 6.3 主 axios 实例（`src/utils/request.js`）

- 实例：`baseURL = VITE_API_BASE_URL || "/api/v1"`，`timeout: 10000`，默认 `Content-Type: application/json;charset=utf-8`。
- 刷新实例：`refreshClient` 同样 baseURL，`withCredentials: true`，仅用于 `/auth/refresh`（携带 HttpOnly Cookie），其余接口不发送 Cookie。
- 请求拦截器：经 `readToken()` 读取 token（`accessToken` 优先，兼容 `token`）设置 `Authorization: Bearer <token>`；记录本次请求的 `_authToken`/`_authSid`/`_sessionEpoch` 供 401 竞态与非 401/业务错误的发起身份校验；GET 且有 `params` 时附加 `_t` 防缓存；`VITE_DELAY_REQUEST=true` 时延迟 5 秒。
- 请求 ID：请求拦截器调用 `ensureRequestId(config)` 为每个逻辑请求生成/携带 `X-Request-Id`（合法格式 `[A-Za-z0-9._-]{8,64}`；优先 `crypto.randomUUID()`）；重试（401 刷新后重放、同会话 token 轮换重试）沿用 `config._requestId`；`refreshClient` 也携带独立请求 ID。响应/错误优先读取响应头 `X-Request-Id`（大小写兼容），后端未回写或非法时回退到前端生成值；`error.requestId` 与返回对象的非枚举 `requestId` 用于定位请求。
- 响应拦截器：
  - `Blob` 响应直接返回（导出类接口）；
  - HTTP 200 且业务响应 `code === 200` 返回整个响应对象（业务层使用 `response.data`）；否则（含业务 `code=401`，如密码错误）同身份请求 `message.error(res.message || "请求失败")` 并 reject，**不触发刷新/清理**；旧身份请求跳过 `message.error`，仍 reject 原业务 `res` 并保留日志/`requestId`；
  - HTTP 错误：优先使用后端 `data.message`；`401` 进入 `handleUnauthorizedError`；同身份 `403/404/400/500` 按对应分支、其他状态码按 `default` 分支统一 `message.error` 后 reject；旧身份请求跳过通用 `message.error`，仍保留脱敏日志、`requestId` 并 reject 原 error；
  - 发起身份校验（Issue #44）：`isRequestIdentityStale(config)` 以请求拦截器记录的 `_authToken`/`_authSid`/`_sessionEpoch` 对比当前 token/sid/epoch，判定与 401 路径对齐为 `sidChanged || (epochChanged && !tokenChanged)`——sid 变化，或 epoch 变化且发起时 token 未变（退出/切换账号/多标签切换）即旧身份；同会话跨标签 token 轮换时 storage 同步可能递增 epoch，但 sid 未变且 token 已变化，不属旧身份（仍按同身份提示）。旧身份请求在非 401 错误与业务错误分支跳过通用提示；不把 reject 载荷改为 `SESSION_SUPERSEDED`（保持原错误/原 `res` 与 `requestId` 契约），由页面层既有发起身份校验静默；缺少 `_sessionEpoch` 的 config 不做旧身份判断（保持原提示，避免误判）。
- 401 刷新逻辑（`src/utils/request.js`）：
  1. 会话已退出/切换（`sid` 变化，或 epoch 变化且 token 未变）→ 静默丢弃（`SESSION_SUPERSEDED`），不刷新、不提示；
  2. `shouldSkipRefresh(url)` 跳过 `/auth/login`、`/auth/refresh`、`/auth/logout`：login 401 仅提示“登录失败”不清会话；logout 401 不刷新、清会话、不弹重登；service 误调 `/auth/refresh` 返回 401 时清理并提示；
  3. 同一会话内 token 已被其他请求/标签页刷新 → 用当前 token 重试原请求一次（`_retry` 最多一次）；
  4. 已重试过仍 401 → 清理会话并提示“登录状态已过期，请重新登录”；
  5. 其余 401：并发共享同一 `refreshPromise`（按会话 epoch 区分，退出/重登后不复用旧 Promise）；`doRefreshToken()` 需 `sid`，`refreshClient.post("/auth/refresh", { sid })` 校验 `code === 200` 与 `data.token`，返回前校验 `epoch`+`sid`（不符抛 `SESSION_SUPERSEDED`，不写回旧会话），成功后 `updateSession` 写回（同步 localStorage + Store），再用新 token 重放原请求一次。后端在轮换成功后立即拉黑旧 access token（`jti`），因此不得继续使用旧 token；
  6. 刷新失败（后端契约为 **HTTP 200 + 业务 `code=401`**，清除 refresh Cookie；前端也兜底 HTTP 401 或其它非 200 业务码）→ `clearSession({ source: "refresh-failed" })`（清 Store/storage/动态路由与菜单缓存）→ `promptRelogin("登录已失效，请重新登录")`（单次提示，确认后 `router.push("/login")`；无 router 时回退 `window.location.href`）；晚到的 `SESSION_SUPERSEDED` 不清理不提示。清理/提示前会核对会话：若已退出/切换会话（epoch/sid 变化），或同会话 token 已被其他标签轮换（发起刷新时的 token 已变化；跨标签 storage 同步也可能递增 epoch，仍按 token 变化识别），旧刷新失败同样按 `SESSION_SUPERSEDED` 丢弃，避免误清另一标签刚轮换的新 token。
- 跳转：`setRouter(router)` 已由 `src/router/index.js` 在模块加载时接入；`jumpToLogin()` 优先 `router.push("/login")`，无 router 时回退 `window.location.href = "/login"`。
- 错误处理契约：业务错误（HTTP 200 但 `code !== 200`）由拦截器提示并 reject（旧身份请求跳过通用提示但仍 reject 原载荷）；调用方需要区分“已提示的业务错误”和“需要自定义提示的传输错误”，必要时用 `src/utils/requestHandler.js` 的 `requestHandler(apiFunc, params, options)` 统一 try/catch 与提示（该 helper 在模块顶层调用 `useRouter()`，新代码使用前请确认上下文）。
- 诊断与脱敏（G06-F）：错误日志只输出 `requestId/method/path/status/code/message` 白名单字段，不记录 `Authorization`/Cookie/请求体/完整响应体，`message` 脱敏并截断；HTTP 非 401 错误（`403`/`404`/`400`/`500` 及 `default` 其他状态码）与网络错误 toast 追加 `（请求 ID: <id>）`；登录 401、业务错误与重登弹窗保持既有精确文案，requestId 记录在控制台日志与 `error.requestId`（详见 `docs/dev/request-id.md`）。

### 6.4 登录 / 刷新 / 登出时序

```text
登录：
LoginPage(滑块校验) -> userStore.login -> POST /auth/login
  -> startSession（写 accessToken/token/sid/expireTime/userInfo，epoch++，notify login）
  -> ensureProfile({ force: true }) -> GET /auth/me（同步 Store，profile 回写 userInfo）
  -> fetchAndInjectBackendRoutes(router) -> GET /auth/routes
  -> resetInjectedRoutes（如有旧路由）-> setDynamicMenuTree(menuTree:v2:<role>:<id>)
  -> convertBackendNodes + injectRoutes(mainLayout) -> setDynamicRoutesReady(true)
  -> router.replace(redirect || /home)
  （profile 401 -> 清会话；业务/网络错误 -> 保留 token 但 failed，登录页提示；
    路由接口失败 -> LoginPage 提示“动态路由加载失败，请稍后重试”）

刷新页面：
Router guard -> routesReady=false? 有 token?
  -> fetchAndInjectBackendRoutes 成功（含合法空树）：注入并 ready
  -> 失败：bootstrapRoutesFromStorage（按当前身份读菜单缓存，校验身份/版本/TTL）并 ready
  -> 若落在 404：按 redirectedFrom/fullPath 重入导航
  -> resolveAuthAccess：
     /login 且 isLogin -> /home（不水合）
     公共路由 -> 放行（不触发 /auth/me）
     受保护 + 未登录 -> /login?redirect=... + “请先登录”
     受保护 + 已登录 -> ensureProfile()（loading 等待；failed -> /403）
       -> roles + permissions（any/all）通过 -> 放行；否则 /403

运行期 401：
请求 -> HTTP 401 -> 会话已退出/切换? -> 是：SESSION_SUPERSEDED 静默丢弃
  -> login/refresh/logout? -> 按跳过规则（login 提示失败；logout 清会话不提示；refresh 清理并提示）
  -> token 已被其他请求/标签页轮换? -> 用当前 token 重试原请求一次
  -> 已重试过? -> 清会话 + 提示“登录状态已过期”
  -> refreshPromise（按 epoch 单飞）POST /auth/refresh (Cookie + {sid})
  -> 成功：校验 epoch+sid -> updateSession（localStorage + Store）-> 重放原请求
  -> 失败：clearSession（认证 key/Store/动态路由与菜单缓存）-> 提示“登录已失效” -> 去登录

登出：
HeadBar -> userStore.logout -> invalidateSessionEpoch -> POST /auth/logout
  -> finally: clearUserStore() -> clearSession（清认证 key，epoch++，
     resetDynamicRouteState 卸载动态路由+恢复静态 fallback+清全部菜单缓存）-> 跳转 /login
```

## 7. 状态管理与缓存

### 7.1 Pinia 模块（`src/stores/modules/`）

| Store | 文件 | 职责与关键点 |
| --- | --- | --- |
| `userStore` | `userStore.js` | 会话与权限状态，见第 6 节 |
| `themeStore` | `themeStore.js` | `currentTheme` 记录偏好，`effectiveTheme` 根据偏好与系统配色计算。入口 `main.js` 在挂载路由前调用 `initTheme(pinia)`，同步 `html[data-theme]`、Element Plus 的 `.dark`、系统配色和跨标签变化。页面通过 `ThemeToggle.vue` 切换，颜色统一引用 `src/assets/main.css` 的语义变量，Canvas 通过 `useTheme().effectiveTheme` 触发重绘 |
| `loadingStore` | `loadingStore.js` | 按 key 管理加载计数与延时显示（默认 loading 延迟 200ms、骨架屏 2000ms）；`start/end/isLoading/isSkeleton` |
| `scoreStore` | `scoreStore.js` | 评分标准与评分记录双层缓存，见 7.2 |
| `projectStore` | `projectStore.js` | 项目详情双层缓存，见 7.2 |
| `overViewData` | `overViewData.js` | 目前整文件被注释，占位未启用 |

配套 composable：`useLoading(key, showLoadingGap, showSkeletonGap)` 包装 `loadingStore`，`requestWithLoading(fn, ...args)` 自动 start/end；`MainLayout.vue` 用默认 key `"global"` 在 `<main>` 上显示 `v-loading` 与骨架屏。`usePageAgent` 为实验性 Page Agent 隔离入口：默认关闭，仅当 `VITE_ENABLE_PAGE_AGENT === "true"` 且配置合法 `VITE_PAGE_AGENT_BASE_URL` 时才在管理员侧边栏展示入口并动态 import `page-agent`；关闭时不加载依赖、不渲染入口/测试路由、不发起外部请求（详见 `docs/dev/page-agent.md`）。

### 7.2 评分与项目缓存（L1 内存 Map + L2 localStorage）

**学生互评**　评审团用于选人。教师在项目编辑页的「学生互评」标签中读取已保存的评分人与作品组，逐人或批量指定一个所属组或「仅评审」。`GET/PUT /projects/{id}/peer-roster` 使用完整名单和字符串版本号。未分配不能保存。首次保存后固定参与人和作品组集合，首份评分后锁定分配。名单只保存在当前页面内存，切换身份或项目会清理。

学生端以服务端返回的项目小组为可评范围。普通项目和仅评审者评全部组，互评成员评其余组。首页、项目卡和任务页按字符串组 ID 去重，逐页取回个人记录并与目标取交集，零分也算完成。前端过滤和缓存均不承担授权。评分页面无需 AI。

**`scoreStore`（`src/stores/modules/scoreStore.js`）**

- L1：`scoreStdsCache`（`stdId -> { data, fetchedAt, expiredAt }`）与 `scoringRecordsCache`（`projectId:groupId -> { data, fetchedAt, expiredAt }`）；`scoreStdRequestMap` 做同 key 请求去重。
- 评分标准管理和详情缓存以十进制字符串处理标准 ID。加载历史 L2 时会转换仍能精确表示的数字键。
- L2 key：`game-evaluate:score-cache:v1:<namespace>:score-standards` 与 `...:scoring-records`；`<namespace>` 由 `src/domain/cache/userCacheScope.js` 的 `resolveCacheIdentity()` 从会话快照解析：无 token → `guest`；有 token 且 `userInfo.id` 合法 → `<userId>`；有 token 但 id 未水合 → `pending-user`（仅内存，不落 L2）。
- TTL：评分标准 `DEFAULT_SCORE_STANDARD_CACHE_TTL = 60 * 60 * 1000`（60 分钟）；评分记录 `DEFAULT_RECORD_CACHE_TTL = 5 * 60 * 1000`（5 分钟）。`ensureHydrated()` 比对内存身份（含 session epoch），不一致时清空内存并从当前 namespace 的 L2 重载；读写时惰性清理过期项；`localStorage` 写入失败仅 `console.warn`。
- 失败/重试/旧代际：仅业务 `code === 200` 且 `data` 有效时写缓存；失败不写坏缓存，`.finally` 仅清理本次去重条目，重试可恢复；`fetchScoreStandard` 发起时捕获身份（含 epoch），响应晚到若身份已变则抛 `SESSION_SUPERSEDED` 丢弃，禁止回写新用户缓存。
- 会话清理：store 订阅 session 事件（`subscribeCacheSession`）：`cleared`/`login` 清空内存与全部已登记用户缓存 key；多标签外部切换按 namespace 清理或仅重载当前用户 L2；不依赖 `userStore`，无循环导入。
- 关键方法：`setScoreStdCache`、`getScoreStdCache`、`isScoreStdCacheValid`、`clearScoreStdCache`、`fetchScoreStandard(stdId, { forceRefresh, ttlMs })`、`setScoringRecordsCache`、`getScoringRecordsCache`、`clearScoringRecordsCache`。`fetchScoreStandard` 命中缓存直接返回，未命中则调用 `ScoringApi.getScoringStandardsDetails`（`GET /scoring-standards/:id`）并写回 L1/L2。

**评分标准分档与 AI 草稿**

- `scoringStandard.js` 在读写标准时保留指标的 `rubricLevels`。更新已有指标时，缺失或 `null` 保留原分档，`[]` 清空，非空数组整体替换。档位整数端点必须连续覆盖指标。界面显示低档如 `9 ≤ 分数 < 13`、最高档如 `13 ≤ 分数 ≤ 15`，因此 12.99 与 13 属不同档位。表单实时合计指标满分，人工保存允许总分 78 等非百分制标准。
- `ScoringStdOperation.vue` 在新建窗读取 `GET /ai/capabilities`，只有 `rubricDraft: true` 才显示草稿面板。面板分别管理当前草稿、待接受的调整和已填入的表单。点击填入覆盖手工输入前需要确认，点击原有「确认」才会保存标准。关闭、切换模式或会话使旧窗口的结果失效。
- 简述按去除首尾空白后的字符数校验，至少 20 字。上限读取 `rubricBriefMaxChars`，最高 8000 字。旧服务未提供时沿用 2000 字。粘贴超过上限的内容时保留原文、提示超出字数并禁止提交草稿。
- 仅在 `rubricAsync: true` 时，生成和调整走 `/ai/scoring-standards/drafts/async` 和 `/ai/scoring-standards/drafts/revise/async`。如返回 `PENDING`，每隔 1.5 秒串行查询 `/ai/scoring-standards/drafts/tasks/{taskId}`，直至收到同一任务的 `READY` 结果。异步等待含受理请求最多 115 秒。旧服务继续调用同步接口，超时 35 秒。
- `ScoringApi` 每次明确发起生成或调整使用独立 `Idempotency-Key`，401 刷新后的同一请求沿用原键。停止等待会中止浏览器请求和轮询，服务端可能继续处理。能力关闭或发现失败时可继续人工新建和编辑。评分标准草稿、项目报告、评分复核和作业评分分别提示 `AI_OUTPUT_TRUNCATED`，引导检查对应的输出上限。

**项目统计报告**

- 统计详情由 `AiReportDrawer.vue` 读取 `statisticsReport` 能力，仅向管理员展示。关闭抽屉停止轮询，切换项目或会话时清空旧数据。能力发现失败时原统计和导出仍独立可用。
- `useAiReport.js` 使用字符串项目和报告 ID，受理后每 3 秒串行读取一次详情，最多 30 次。超时可手动刷新，生成失败只允许显式重试。下载先校验文件标识，JSON 错误不保存为文件。

**教师互评复核**

- 项目统计详情仅在当前会话具有统计管理权限、`submissionReview: true` 且 `GET /projects/:projectId/score-reviews` 返回作品组时显示「截止后复核」。打开抽屉后选组，先查询已提交样本范围，样本截至时间按北京时间显示。服务端判断截止时间和样本是否充足，并返回样本限制。
- 只有教师点击「复核评分」才按当前样本版本提交生成请求。核对点按匿名作品组展示，供教师查看。前端在首次展示前、窗口聚焦时及展示期间复核版本。服务端返回 409 时清空结果，教师需重新查询。切换会话、项目或作品组及关闭或取消时清空结果并中止待处理请求。项目及组 ID 按字符串处理。

**`projectStore`（`src/stores/modules/projectStore.js`）**

- L1：`projectDataCache`（`projectId -> { data, fetchedAt, expiredAt }`），`projectRequestMap` 去重；L2 key：`game-evaluate:project-cache:v1:<namespace>:project-details`（namespace 解析/隔离规则同 `scoreStore`；不再在模块顶层 `useUserStore()`，避免无 Pinia 上下文与循环依赖）。
- TTL `DEFAULT_PROJECT_CACHE_TTL = 5 * 60 * 1000`；`getProjectDetails(projectId, { allowExpired: true })` 可读取过期数据（诊断用）。
- 失败/重试/旧代际/会话清理语义同 `scoreStore`；项目编辑保存成功、项目启用/禁用成功后主动 `clearProjectCache(projectId)`。
- 关键方法：`setProjectDetails`、`getProjectDetails`、`isProjectCacheValid`、`clearProjectCache`、`fetchProjectDetails(projectId, { forceRefresh, ttlMs })`，未命中时调用 `projectApi.getProjectDetail`（`GET /projects/:id`）。

**动态路由状态（非 Pinia）**：`src/domain/dynamicRoutes/dynamicRouteState.js` 导出 `menuTree`、`routesReady` 两个 Vue `ref`，以及 `registerDynamicRouteResetter`（别名 `registerRouteResetter`）、`resetInjectedDynamicRoutes`、`hydrateDynamicMenuTree`、`setDynamicMenuTree`、`clearDynamicMenuTree`、`setDynamicRoutesReady`、`resetDynamicRouteState`。模块加载时按当前身份缓存初始化 `menuTree`；`resetDynamicRouteState()` 会执行已注册卸载器（默认 `resetInjectedRoutes`）→ 清空 `menuTree`/`routesReady` → 清空全部身份菜单缓存，幂等且不依赖 `window`/router 参数。

### 7.3 本地存储 key 总览

| Key | 写入方 | 读取方 | 清理时机 |
| --- | --- | --- | --- |
| `accessToken` / `token` | `session.startSession`（登录）、`session.updateSession`（刷新） | `request.js`、`monitor.js`、`submission.js`、`router/index.js`（`readToken`）、`userStore` 初始化 | `clearSession`（登出、401 刷新失败、会话清理） |
| `sid` | `session.startSession`、`session.updateSession` | `doRefreshToken`、session 读取/竞态判断 | 同上 |
| `expireTime` | `session.startSession`、`session.updateSession` | `userStore`/`readSession` | 同上 |
| `userInfo` | `session.startSession`、`session.saveSession({ source: 'profile' })` | `userStore` 初始化、`resolveCacheIdentity`（`scoreStore`/`projectStore` 缓存身份）、菜单缓存身份、`GET /auth/me` 水合 | `clearSession`；损坏 JSON/非对象会被安全清理 |
| `menuTree:v2:<role>:<id>` | `setDynamicMenuTree` / `dynamicRouteMenu.writeStoredMenuTree` | 当前身份缓存：`readStoredMenuTree`、`bootstrapRoutesFromStorage`、侧边栏 | `resetDynamicRouteState`（登出/`clearSession`/会话失效）；`setDynamicMenuTree([])` 清全部身份缓存并写当前身份空树；按 TTL 24h 过期清理 |
| `menuTree`（旧） | 仅历史版本 | 迁移读取一次 | 迁移后立即删除；`resetDynamicRouteState`/`clearAllStoredMenuTrees` 也会清理 |
| `login_theme` | `themeStore.toggleTheme` | `themeStore.restoreTheme` | 不主动清理，删除后跟随系统 |
| `game-evaluate:score-cache:v1:<namespace>:score-standards` / `:scoring-records` | `scoreStore` | `scoreStore` | 过期惰性清理/显式 `clear*`；登出/`clearSession`/登录切换/多标签外部退出清空全部已登记用户缓存 key；TTL 见 7.2 |
| `game-evaluate:project-cache:v1:<namespace>:project-details` | `projectStore` | `projectStore` | 同上 |

### 7.4 缓存一致性注意事项

- 缓存身份由 `resolveCacheIdentity()` 从会话快照解析：无 token → `guest`；有 token 且有 `userInfo.id` → `<userId>`；有 token 但 id 未水合 → `pending-user`（仅内存）。`guest` 与用户命名空间严格分离，未登录共享数据不会混入用户态。
- 会话清理（G05）：`clearSession`（登出、401 刷新失败、会话清理、多标签外部退出）与 `startSession`（登录/切换）通过 session 事件触发 `scoreStore`/`projectStore` 清空内存并删除全部已登记的用户缓存持久化 key；同一用户重新登录不复用旧缓存。同用户 token 轮换（`synced` tokenChanged）仅清空内存并重载当前用户 L2；`scoreStore`/`projectStore` 不再依赖 `userStore` 或直接读裸 `localStorage.userInfo`。
- 多标签：`session.js` 监听 `storage` 事件；外部退出 → `cleared` → 缓存清理；外部登录/切换 → `synced`（tokenChanged）→ 按 namespace 清理/重载；仅 `userInfo` 更新 → 身份变化时切换。缓存写入本身不跨标签广播，页面刷新从 L2 重载。菜单缓存与路由/会话同步语义见本节及 5.5。
- 菜单缓存按身份隔离：key `menuTree:v2:<role>:<id>`（身份取 `userInfo.id/userId/uid` + `role/roleCode/userRole`；无 id 用 `username`；均无则 `anonymous`），payload `{ tree, identity, savedAt, version: 2 }`，TTL 24h；版本/身份不符、过期或损坏会清理并返回空；旧裸 `menuTree` 缓存（无身份元数据）仅迁移一次给当前身份后删除，若旧对象自带 identity 且不匹配则丢弃。
- 空树/失败语义：`GET /auth/routes` 返回合法空数组视为成功（清空旧菜单缓存、写入当前身份空树、不注入业务路由，深链接落 404）；请求失败/非数组才回退到当前身份缓存（`bootstrapRoutesFromStorage`）。
- 缓存不是安全边界：`bootstrapRoutesFromStorage` 只恢复路由/菜单，不放宽权限判断；守卫仍按 `meta.roles`/`meta.permissionCodes` 校验，缓存中混入管理员路由也不会被放行。
- `routeMap` 的 `componentCode` 与后端菜单必须同步发布；未知 `componentCode` 会落到 404 兜底组件并输出可定位告警，`meta.unknownComponent`/`meta.componentCode` 标记诊断信息，而不是报错白屏。

## 8. 上传链路与 `upload-bff`

### 8.1 前端上传

- 页面：`src/pages/normal/submission/index.vue`（`normal-submission`）负责项目文件与答辩材料的上传、哈希、断点续传与最终提交；使用 `src/utils/chunked-upload/index.js` 的 `ChunkedUploader` 与 `hash-worker.js` 按分片计算整包和每片的 SHA-256。收到最终哈希后释放线程，无响应时回退到主线程逐片读取。
- 上传客户端：`src/api/submission.js` 的 `uploadClient = axios.create({ baseURL: VITE_UPLOAD_BASE_URL || "/api/upload", timeout: 300000 })`，支持取消请求，请求拦截器注入 `Authorization: Bearer <token>`，响应直接返回 `response.data`，错误统一转成 `Error.message`。
- 上传接口封装：`createUploadSession`（`POST /session`）、`checkUploadedChunks`（`GET /check`，参数 `uploadId/projectId/fileType`）、`uploadSubmissionChunk`（`POST /chunk`）、`uploadSubmissionDirect`（`POST /direct`）、`mergeSubmissionChunks`（`POST /merge`）。直传/合并返回的文件对象经 `normalizeUploadedSubmissionFile` 归一化，包含 `filePath`、`fileHash`、`size`、`receipt`（`fileReceipt`）、`receiptExpiresAt` 等字段。
- 项目新增和编辑共用作业配置。项目文件必交，答辩材料由项目的 `submissionPptMode` 控制，取值为 `REQUIRED`（必交，兼容旧项目）、`OPTIONAL`（选交）或 `DISABLED`（不收取）。`submissionRequired` 仍表示作业是否必交。
- `src/domain/submissionFiles.js` 按本次已完成的上传生成 `POST /submissions` 请求。项目文件必须带 `fileReceipt`。选交且已选择材料时须上传成功并携带 `pptReceipt`，也可移除后提交。选交未附或不收取时省略全部 `ppt*` 字段，覆盖提交不会沿用历史答辩材料。
- 阈值：`VITE_DIRECT_UPLOAD_LIMIT`（默认 10 MiB，超过阈值走分片）、`VITE_UPLOAD_CHUNK_SIZE`（默认 4 MiB）、`VITE_UPLOAD_MERGE_TIMEOUT`（默认 5 分钟）。

同一标签页内，`submissionUploadStore` 按项目保留活跃传输和未提交回执。切换路由不会终止上传。取消任务、切换身份或退出会释放任务，回执到期后提示重试。文件和回执仅在内存中保留，刷新或关闭标签页后需重新选择文件。

教师在 `/scoring/submissions` 查看批量摘要。只有打开详情时才读取完整评分，以分类和指标 ID 组织依据与评分档位。采纳后可逐项改分，提交前重新核对提交次数。评分页面和写请求通过 `trackSessionOwner` 校验登录身份。跨标签刷新同一会话的令牌可继续操作，换号后清空本页草稿、停止轮询并拦截待发写请求。学生历史、教师评分详情和作业管理共用按提交编号授权的下载接口 `GET /submissions/{submissionId}/files/{fileType}`。保存前分片计算 SHA-256 并与详情中的哈希核对，防止重交后按旧文件名保存不同内容。

### 8.2 `upload-bff/` 服务

- 独立 Node/Express ESM 服务（`upload-bff/src/index.js` → `upload-bff/src/app.js`），默认端口 `3001`；`createApp()` 注册 `requestId`、`helmet`、`cors`、JSON/URL 编码解析、`morgan`、健康检查与 `/api/upload` 路由。
- 路由（`upload-bff/src/routes/upload.js`）：`POST /session`、`GET /check`、`POST /chunk`、`POST /direct`、`POST /merge`、`POST /receipt`；健康检查 `GET /health`、`GET /readyz`（`upload-bff/src/routes/health.js`）。`/check`、`/chunk`、`/merge`、`/receipt` 以 `uploadId` + 上传会话 manifest 为准；`/session` 创建/复用会话并校验 `fileHash/fileSize/chunkSize/totalChunks` 一致性。
- 鉴权与限制：`AUTH_MODE=required`（默认）时所有 `/api/upload` 请求必须带 Bearer token；配置 `JWT_SECRET` 后校验 JWT 并从 `userId`/`id`/`sub` 提取用户；`uploadRateLimit` 限流；文件校验（扩展名、Magic Number、大小、分片索引、会话元数据匹配）见 `upload-bff/src/services/`。
- 存储：文件落盘到 `UPLOAD_DIR`（默认 `./uploads`），临时分片在 `TEMP_DIR`（默认 `./temp`）；`merge` 幂等（会话已 merged 直接返回）；`direct`/`merge` 返回文件元数据并签发 `fileReceipt`（JWT，需要 `FILE_RECEIPT_SECRET` 至少 32 字符，否则返回 503 `FILE_RECEIPT_SECRET_INVALID`；`FILE_RECEIPT_TTL_SECONDS` 默认 1800）。
- 环境变量：以 `upload-bff/.env.example` 为准（`PORT`、`JAVA_BACKEND_URL`、`UPLOAD_DIR`、`TEMP_DIR`、`MAX_FILE_SIZE`、`DIRECT_UPLOAD_LIMIT`、`CHUNK_SIZE`、`RATE_LIMIT_*`、`AUTH_MODE`、`JWT_SECRET`、`FILE_RECEIPT_*`、`CORS_ORIGIN` 等）。`JAVA_BACKEND_URL`/回调队列仅旧 callback 兼容代码使用，不影响当前主链路；`upload-bff/.env` 不得提交。
- 生产告警：`deploy/manual/.env.template` 当前**未包含** `FILE_RECEIPT_SECRET` 等回执配置；若按模板启动 manual 部署，上传在 direct/merge 阶段会因密钥缺失返回 503。部署时需在宿主机 `.env` 中补充（见 `deploy/manual/README.md` 与 `docs/operations/release-rollback.md`）。
- `upload-bff/README.md` 的“当前状态/接口”章节落后于代码（例如已实现 `/session`、`/receipt` 与回执签发，但仍写“暂未完成”）；以 `upload-bff/src/routes/` 与 `.env.example` 为准，后续维护时同步该 README。

### 8.3 上传相关部署差异

- `deploy/manual`（`docker-compose.yml`）同时启动 `gameevaluate-upload-bff` 与 `gameevaluate-frontend`：Nginx 将 `/api/upload/` 代理到 `http://gameevaluate-upload-bff:3001`，`client_max_body_size 600m`；BFF 端口 `3001:3001`，数据卷 `gameevaluate-upload-data` / `gameevaluate-upload-temp`；前后端共用 `deploy/manual/.env`。
- `deploy/cd` 只部署静态前端 + Nginx，当前**不包含** `upload-bff` 服务，`deploy/cd/nginx.conf` 也没有 `/api/upload/` 的 location；若生产启用作业上传功能，需要另行运行/代理 BFF，或改用 `deploy/manual`。此差异在发布/回滚时需确认（见 `docs/operations/release-rollback.md`）。

## 9. 构建与部署拓扑

### 9.1 产物

- `npm run build` → `deploy/dist/`（`index.html`、`assets/`、`icon.svg` 等）；`deploy/dist` 与 `deploy/cd/dist` 都被 `.gitignore` 忽略（`dist` 规则），**不纳入版本库**。
- CI 将 `deploy/dist` 作为 `build-output` artifact 上传；F02 落地后产物包含 `build-meta.json`，并由 `scripts/ci/verify-build-meta.mjs` 在部署前校验 `git HEAD`、artifact meta、CI run SHA 一致。
- `deploy/cd/dist` 是 CD 运行时从 artifact 下载/解压的目标目录，`deploy/cd/Dockerfile` 直接 `COPY deploy/cd/dist /usr/share/nginx/html`，**不执行 npm build**。
- `deploy/manual/Dockerfile` 在 Node 20-alpine 构建阶段执行 `npm ci && npm run build`，再拷贝到 nginx 运行时镜像，因此 manual 部署不消费 CI artifact（也可按 Dockerfile 注释改用本地 `deploy/dist`）。

### 9.2 CI/CD（`.github/workflows/`）

当前为两段式（F02 落地后的实现，**最终命令、输入与产物校验以 `.github/workflows/*.yml`、`scripts/ci/`、`docs/dev/ci-*.md` 为准**）：

- CI（`ci.yml`）：PR、`main` push、`workflow_dispatch` 触发；Node 版本来自 `.nvmrc`（24）；`npm ci` → `npm run lint:check` → `npm run test:gate` → `npm run build`；仅非 PR 且 `ref == refs/heads/main` 时写入/校验 `deploy/dist/build-meta.json`，并上传 `build-output`（保留 30 天，`if-no-files-found: error`）。PR 只做质量门禁，不产生可部署 artifact。
- CD（`cd.yml`，**当前 self-hosted runner 已废弃、暂无替代，CD 不可执行；以下为目标配置，未在真实 runner 验证**）：`workflow_run`（CI completed）+ `workflow_dispatch`；仅可信仓库 `AleFlyX/GameEvalSys-Frontend` 的 `main` push 成功 CI run（或可信仓库 `main` 上的手工触发）可部署；`environment: production`、`concurrency: cd-production`（不取消进行中的部署）。步骤：检出可信 `main` 工具 → `scripts/ci/lib/deploy-source.mjs` 解析并校验 run/SHA → 检出触发 run 的 `head_sha` → 下载该 run 的 `build-output` 到 `deploy/cd/dist` → 校验 `git HEAD == meta.commitSha == run head_sha` 及 `repository`/`ref`/`runId` → 带 `DEPLOY_COMMIT_SHA`/`DEPLOY_RUN_ID` 执行 `docker compose up -d --build --remove-orphans` → 校验容器 `org.opencontainers.image.revision` 标签 → 写 Step Summary、宿主机 `/opt/gameevaluate-cd/deploy-history/` 与日志。`workflow_dispatch` 输入 `run_id`（留空=最新成功 main CI run）与 `commit_sha`（二次校验），用于手动部署与回滚。**当前实际发布/回滚走手工路径**（`docs/operations/release-rollback.md` 5.3/5.4），CD 恢复前置见 `docs/dev/ci-cd-alignment.md` §8。
- 本地脚本：`npm run ci:write-build-meta`、`npm run ci:verify-build-meta`；`scripts/ci/lib/build-meta.mjs` 负责元数据生成/校验（`validateBuildMeta`/`verifyBuildMeta`）；`scripts/ci/lib/deploy-source.mjs` 校验 CI run 为可信仓库 `main` 的 `push` 成功运行（信任常量 `AleFlyX/GameEvalSys-Frontend`、`main`，fork/其他仓库无法通过）。

### 9.3 两种部署目录

| 目录 | 入口 | 构建方式 | 监听/端口 | 后端与上传 | 环境文件 |
| --- | --- | --- | --- | --- | --- |
| `deploy/cd/` | `docker compose up -d --build --remove-orphans`（由 CD 或人工执行） | `Dockerfile` 基于 `nginxinc/nginx-unprivileged:1.29-alpine`，仅拷贝预构建 `deploy/cd/dist` + `nginx.conf` 模板 | 容器 8080，宿主机 `8999:8080` | `/api/v1/` → `NGINX_BACKEND_UPSTREAM`（模板默认 `http://host.docker.internal:8899`）；SSE `/api/v1/admin/monitor/stream` 单独关闭缓冲；**无 `/api/upload/`** | `env_file: /opt/gameevaluate-cd/.env`（宿主机固定路径，参考 `deploy/runner-permission-guide.md` 与 `deploy/cd/.env.template`） |
| `deploy/manual/` | `cd deploy/manual && cp .env.template .env && docker compose up -d --build --remove-orphans` | `Dockerfile` 在 `node:20-alpine` 中 `npm ci && npm run build`；BFF 由 `upload-bff/Dockerfile` 构建 | 前端容器 80，宿主机 `8999:80`；BFF 容器 3001，宿主机 `3001:3001` | `/api/v1/` → `NGINX_BACKEND_UPSTREAM`（模板默认 `http://host.docker.internal:8080`）；`/api/upload/` → `NGINX_UPLOAD_BFF_UPSTREAM`（默认 `http://gameevaluate-upload-bff:3001`）；`client_max_body_size 600m`；SSE 单独关闭缓冲 | `env_file: .env`（同时提供 Nginx 与 BFF 变量；不得提交） |

两个目录的 compose 都把 `build.context` 指向仓库根目录（`../..`），因此需在仓库根上下文构建；`image` 同为 `gameevaluate-frontend:latest`、容器名同为 `gameevaluate-frontend`、宿主机端口同为 `8999`，**同一宿主机不能同时运行 cd 与 manual 两套部署**。

Nginx 模板变量（`nginx.conf` 中使用 `${...}`，由官方 nginx 镜像启动时渲染）包括 `NGINX_LISTEN_PORT`、`NGINX_SERVER_NAME`、`NGINX_REAL_IP_FROM`、`NGINX_REAL_IP_HEADER`、`NGINX_REAL_IP_RECURSIVE`、`NGINX_KEEPALIVE_TIMEOUT`、`NGINX_SERVER_TOKENS`、`NGINX_GZIP`、`NGINX_GZIP_TYPES`、`NGINX_GZIP_MIN_LENGTH`、`NGINX_BACKEND_UPSTREAM`、`NGINX_PROXY_CONNECT_TIMEOUT`、`NGINX_PROXY_SEND_TIMEOUT`、`NGINX_PROXY_READ_TIMEOUT`；manual 额外有 `NGINX_CLIENT_MAX_BODY_SIZE`、`NGINX_UPLOAD_BFF_UPSTREAM`、`NGINX_UPLOAD_PROXY_TIMEOUT`。

### 9.4 与构建产物/部署配置的兼容关系

详见 `docs/operations/release-rollback.md`。核心事实：

- `VITE_*` 在构建期注入，**同一份产物不能跨不同 `VITE_*` 配置复用**；运行期只依赖 nginx 环境变量与后端/上传服务地址。
- `deploy/cd/dist/index.html` 引用的带 hash 资源必须与 `deploy/cd/dist/assets/` 来自同一构建；禁止混用不同构建的 `index.html` 与 `assets/`。
- nginx/docker compose/env 变更与静态产物解耦，但需要重新创建容器生效；`nginx.conf` 中引用的 env 变量缺失会导致模板渲染失败或配置错误。
- `deploy/cd` 与 `deploy/manual` 的 nginx 配置、上传代理、宿主机端口、env 文件位置不同，回滚时必须配套切换部署目录，不能只替换 `dist` 而忽略模式差异。
- 镜像 tag 当前固定为 `gameevaluate-frontend:latest`（每次构建覆盖）；F02 通过 `build-meta.json` + 部署记录 + CI run 追溯版本，**不要依赖镜像 tag 标识版本**。

## 10. 测试与质量门禁

- Vitest 配置（`vitest.config.js`）：`environment: "node"`、`globals: true`、`setupFiles: ["src/test/setup.js"]`，包含 `src/**/__tests__/*.{js,ts}`、`src/**/*.{spec,test}.{js,ts}`、`src/**/__tests__/**/*.{js,ts}`；别名 `@` → `src`；不加载 Vite 插件。
- 现有测试：`src/domain/__tests__/`（`authPermission.test.js`、`dynamicRouteConverter.test.js`、`dynamicRouteConverter.fallback.test.js`、`menuDomain.test.js`）、`auth/`（`session.test.js`、`routeAccess.test.js`、`requestRefresh.test.js`、`userStoreProfile.test.js`）、`routes/`（`dynamicRouteLifecycle.test.js`、`dynamicRouteRouter.integration.test.js`、`menuCache.test.js`、`routeMapDiagnostics.test.js`）、`cache/`（`userCacheIsolation.test.js`，G05）、`pageAgent/`（`pageAgentIsolation.test.js`、`pageAgentRoutes.test.js`，G07）、`observability/`（`requestId.test.js`，G06-F）、`whitebox/`（权限、路由转换、菜单 normalizer/tree/view/sql）、`integration/`（`dynamicRouteIntegration.integration.test.js`、`menuModule.integration.test.js`）。BFF 测试位于 `upload-bff/test/`（Node `node --test`）。2026-12-23 集成 F03–F05 后实测 20 个测试文件 / 397 个用例；Wave 3 后实测：24 个测试文件、439 个用例全部通过（新增 42 个：缓存 16、Page Agent 12、请求 ID 14）；2026-12-24 评审修复后实测：25 个测试文件、461 个用例全部通过（新增 22 个：刷新失败晚到回归 5、页面直写缓存隔离 9、Page Agent 生命周期 8）；2026-12-24 Issue #44 后复测：25 个测试文件、490 个用例全部通过（Issue #44 新增 14 个：拦截器旧身份静默、同会话跨标签 token 轮换仍提示、同身份/缺 `_sessionEpoch` 对照等回归；此前 461 为 Wave 3 评审修复后的历史基线，其后合入的回归用例未回写该句，Issue #44 起按当前实测 490 更新）。
- 脚本（以当前 `package.json` 为准）：
  - `npm run lint:check`：ESLint 检查（无自动修复）；`npm run lint`：带 `--fix`。
  - `npm run test:unit` / `npm run test:gate`：`vitest run`（非交互）；`--if-present` 已移除，缺测试/失败会以非零退出。
  - `npm run build`：Vite 构建到 `deploy/dist`。
  - `npm run quality:check`：`lint:check` + `test:gate` + `build`，与 CI 门禁对齐。
  - `npm run format`：Prettier 格式化 `src/`。
  - `cd upload-bff && npm run quality:check`：语法检查 + ESLint + `node --test`。
- 修改 `src/domain/`、权限、动态路由转换、菜单处理、请求/会话逻辑或共享工具时，补充对应单元/集成测试；CI 门禁见第 9.2 节。

## 11. 已知边界与后续演进

需要维护者知晓的边界（F03–F05 落地后的现状）：

1. **动态路由缓存与迁移**：`menuTree:v2:<role>:<id>` 按身份/版本/TTL 隔离；旧版裸 `menuTree` 数组没有身份元数据，只能迁移给当前身份一次（已知限制）。空树（合法 `[]`）视为成功并清理旧缓存，深链接落 404，不回退旧路由。
2. **权限字段边界**：守卫/`permission.js` 支持 `permissionCodes`（any）、`permissionCodesAll`/`permissionsAll`（all）与 `roles`；但 `dynamicRouteConverter` 目前只透传后端 `permissionCodes` 与 `roles`（不生成 `permissionCodesAll`/`permissionsAll`）。若未来后端路由需要 all 语义，需扩展 converter 与后端字段。`/auth/me` 的 `permissions` 来自直接授权菜单；`/auth/routes` 会展开祖先目录，若未来给被展开的父节点配置 `componentCode`，需评估严格权限校验是否会拒绝该父路由。
3. **profile 失败语义**：`/auth/me` 返回 401 会清理会话并跳登录；业务/网络错误保留 token 但 `profileStatus='failed'`，受保护路由重定向 `/403`（公开页仍可访问）；恢复需重新登录、刷新页面或 `refreshProfile()`。登录时 profile 失败会停留在登录页并提示。
4. **缓存边界（G05 已更新）**：`scoreStore`/`projectStore` 按会话身份隔离，登出/`clearSession`/切换/多标签外部退出会清空内存与全部已登记用户缓存持久化 key；`guest` 与用户命名空间严格分离，`pending-user` 仅内存；请求在途期间若会话身份变化（退出/切换/重新登录/多标签外部切换），旧身份响应不得写入当前身份缓存（`fetchScoreStandard`/`fetchProjectDetails` 晚到响应按 `SESSION_SUPERSEDED` 丢弃）。缓存内容为明文 localStorage，登出会清理但同机其他进程仍可能读取，后端授权仍是唯一安全边界；`monitor`/`upload` 独立客户端与页面局部状态不在该缓存清单内；页面局部内存缓存（如 `useScoringList` 的 `completionRateCache`）不持久化，但按身份（namespace + epoch）隔离并在身份切换时清空；评分页直连请求（`useScoringList`、`useGroupScoringRecords`，含 `useScoringList.fetchScoringOverview` 概览）在写回前校验发起身份，旧身份成功响应不覆盖当前页面数据，旧身份失败不再提示；拦截器同步跳过旧身份请求的非 401/业务错误通用提示（旧身份判定与 401 对齐：sid 变化，或 epoch 变化且发起时 token 未变；同会话跨标签 token 轮换不算旧身份）；其他页面（如 `HomePage`、评分提交页 `scoring/submission`、`normal/submission`、`admin/*`、`super-admin/*` 等）直连请求未捕获发起身份，旧身份成功写回与页面/调用方自身错误提示不在此静默口径内（拦截器仅跳过自身通用 toast）。详见 `docs/dev/app-cache.md`。
5. **B05 前端对齐遗留**：admin 用户表单（`src/components/business/user/user-form/UserForm.vue`、`src/pages/admin/user/components/UserMultiAddForm.vue`）仍显示 `super_admin` 选项，admin 提交被后端拒绝（HTTP 200 + `code=400`），后续应隐藏/禁用或给出明确提示；在线用户/会话页面当前仅 super-admin 菜单入口（`super-monitor-online`），admin 调接口不可踢 `super_admin` 会话；`GET /projects/{id}` 归属限制、刷新成功旧 access 立即失效、刷新失败 HTTP 200 + `code=401` 等见 5.7。
6. **测试遗留/历史文档**：`src/router/modules/testRoutes.js` 未被引用且其中 `@/test/pages/uploadFile.vue` 不存在；`upload-bff/README.md` 落后于代码（见 8.2，建议后续同步）。`docs/dev/router.md`、`src/domain/dynamicRoutes/README.md` 已于 2026-12-23 按最终实现更新；`docs/dev/dynamic-route-plan.md` 已标注为历史方案（以实现为准）。
7. **部署差异**：`deploy/cd` 不含 BFF/上传代理；`deploy/manual/.env.template` 缺少 `FILE_RECEIPT_SECRET`/`FILE_RECEIPT_TTL_SECONDS`/`FILE_RECEIPT_ISSUER`/`FILE_RECEIPT_AUDIENCE`（按模板启动 direct/merge 签发回执会 503，需在宿主机 `.env` 补充）；两份 compose 共用镜像名/容器名/端口，不能并行。
8. **Nginx 静态回退**：两份配置均为 `try_files $uri $uri/ /index.html`，缺失的 `/assets/*` 会返回 `index.html`（HTTP 200、`text/html`）而非 404；回滚/缓存校验不能只看状态码，需比对内容与资源 hash。
9. **CD runner 不可用**：self-hosted runner 已废弃、暂无替代；`cd.yml` 仅保留为将来配置（未在真实 runner 验证），当前发布/回滚只能手工执行（见 `docs/operations/release-rollback.md` 与 `docs/dev/ci-cd-alignment.md`）。
10. **请求 ID 覆盖范围（G06-F）**：主 `request.js` 与 `refreshClient` 已接入 `X-Request-Id`；`src/api/monitor.js`、`src/api/submission.js` 上传客户端尚未接入。后端 filter/CORS/MDC 由并行任务 `backend-obs` 实现，合并后需联调确认 CORS 暴露响应头与日志检索。登录 401、业务错误与重登弹窗为保持既有精确文案未追加请求 ID，requestId 记录在控制台日志与 `error.requestId`。详见 `docs/dev/request-id.md`。
11. **Page Agent 实验功能（G07）**：默认关闭，需 `VITE_ENABLE_PAGE_AGENT=true` 且配置合法 `VITE_PAGE_AGENT_BASE_URL` 才启用；管理端入口仅管理员可见，测试路由需同时开 `VITE_SHOW_TEST_ROUTES=true`。`page-agent@1.6.2` 与 `zod` 的审计风险未在本轮升级处理；启用前需确认端点/数据授权。详见 `docs/dev/page-agent.md`。

## 12. 相关文档

- 工程规范与 Agent 约束：[AGENTS.md](AGENTS.md)
- 发布与回滚手册：[docs/operations/release-rollback.md](docs/operations/release-rollback.md)
- 部署说明：[deploy/README.md](deploy/README.md)、[deploy/cd/README.md](deploy/cd/README.md)、[deploy/manual/README.md](deploy/manual/README.md)、[deploy/runner-permission-guide.md](deploy/runner-permission-guide.md)
- 架构规范与历史方案：[docs/basic/frontend-architecture-standard.md](docs/basic/frontend-architecture-standard.md)、[docs/dev/router.md](docs/dev/router.md)、[docs/dev/dynamic-route-plan.md](docs/dev/dynamic-route-plan.md)、[docs/refactor/frontend-auth-session-upgrade.md](docs/refactor/frontend-auth-session-upgrade.md)、[docs/refactor/refresh-token-httponly-cookie-migration.md](docs/refactor/refresh-token-httponly-cookie-migration.md)
- Wave 3 专项：[docs/dev/app-cache.md](docs/dev/app-cache.md)（G05 缓存口径）、[docs/dev/page-agent.md](docs/dev/page-agent.md)（G07 Page Agent 隔离）、[docs/dev/request-id.md](docs/dev/request-id.md)（G06-F 请求 ID 与诊断）、[docs/dev/scoring-cache-guide.md](docs/dev/scoring-cache-guide.md)（历史说明，缓存口径以 app-cache.md 为准）
- 上传链路：[upload-bff/README.md](upload-bff/README.md)、[upload-bff/FLOW.md](upload-bff/FLOW.md)、[docs/dev/upload-file/spec.md](docs/dev/upload-file/spec.md)、[docs/dev/upload-file/completion-plan.md](docs/dev/upload-file/completion-plan.md)
- 监控：[docs/dev/frontend-monitoring-guide.md](docs/dev/frontend-monitoring-guide.md)
