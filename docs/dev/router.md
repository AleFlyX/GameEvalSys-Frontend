# 动态路由标准分层

> **已更新（2026-12-23）**：本页已按 F03–F05 最终实现校准（会话/profile 水合、权限规则、动态路由生命周期与菜单缓存）。当前架构与字段说明以 [ARCHITECTURE.md](../../ARCHITECTURE.md) 和代码为准；本页保留“为什么这样分层”的标准说明。
>
> 历史注记（2026-05-28）：代码库中原有的 `normalRoutes`、`adminRoutes`、`superAdminRoutes` 等前端静态业务路由模块已被移除，业务路由由后端 `/auth/routes` 提供。下文涉及历史模块的清单仅用于对照。

## 结论

当前项目已经有后端动态路由支撑，前端不应再保留一套完整的业务路由作为主来源：

- 前端保留公共路由和布局壳
- 后端负责返回业务路由树
- 前端只负责把后端路由元数据映射成可注入的 `RouteRecord`
- 侧边栏继续使用“菜单树”，不是注入后的扁平路由数组
- 本地菜单缓存只用于刷新/后端失败时的回退，**不是权限或安全边界**

## 前端必须保留的路由

这些路由属于前端基础设施，不应交给后端动态下发：

- `/login`
- `/403`
- `/404`
- `/about` 或其他公共说明页
- `mainLayout` 这种布局壳路由
- `/:pathMatch(.*)*` 兜底路由
- `/home`、`/normal/submission` 两个 `staticFallback` 兜底路由（可被后端同路径路由覆盖，卸载动态路由时恢复）

## 前端不应再保留的内容

这些应尽量收口到后端动态路由（下列为历史前端静态模块，已从仓库移除）：

- `adminRoutes`（历史，已移除）
- `normalRoutes`（历史，已移除）
- `superAdminRoutes`（历史，已移除）
- 业务页面的静态主路由定义

它们最多只能保留为：

- 开发期 fallback
- 测试页
- 本地组件映射参考

## 路由注入的标准数据流（已更新）

推荐且当前实现的数据流是：

1. 登录成功后调用后端 `POST /auth/login`，由 `session.startSession` 写入会话；随后 `userStore.ensureProfile({ force: true })` 调 `GET /auth/me` 水合角色/权限（`roles`/`permissions`）。
2. 前端调用 `fetchAndInjectBackendRoutes(router)` 请求 `GET /auth/routes`。
3. 后端返回菜单树/路由树元数据；前端按当前身份写入菜单缓存 `menuTree:v2:<role>:<id>`（TTL 24h、版本 2）。
4. 前端根据 `routeMap` 把 `componentCode` 映射成本地组件（未知码落 404 并输出诊断告警）。
5. 将结果扁平化为 `RouteRecord[]`，先卸载旧动态路由并恢复静态 fallback，再注入到 `mainLayout` 下。
6. `setDynamicRoutesReady(true)` 后跳转 `redirect` 或 `/home`。

这条链路里，前端只负责“渲染和挂载”，不负责“决定有哪些业务页面”。

补充规则（已更新）：

- **空树成功语义**：`GET /auth/routes` 返回合法数组（含 `[]`）即视为成功；空数组会清理旧菜单缓存并写入当前身份空树，不注入业务路由，深链接最终落 `/404`，**不会**回退旧缓存/旧路由。
- **失败回退**：无 token、请求异常或响应非数组才返回 `false`；先卸载旧动态路由并按当前身份重新水合菜单（缓存保留），由上层 `bootstrapRoutesFromStorage(router)` 校验身份/版本/TTL 后回退注入。
- **刷新页面/深链接**：守卫 `ensureDynamicRoutesInjectedIfNeeded` 在 `routesReady=false` 且有 token 时执行 `initDynamicRoutesAtStartup()`；若注入后当前导航仍落在 404，用 `to.redirectedFrom?.fullPath || to.fullPath` 重入导航一次（保留 query/hash）。
- **退出/会话失效**：`clearSession()` 调用 `resetDynamicRouteState()`，卸载已注入动态路由、恢复被覆盖的静态 fallback、清空 `menuTree`/`routesReady` 与全部身份菜单缓存。重新登录或重新拉取也会先卸载旧动态路由。

## 权限与刷新流程（已更新）

守卫（`src/router/index.js`）顺序：

1. `setDocumentTitle(to)`。
2. 按需注入动态路由并在命中 404 时重入（见上节）。
3. `resolveAuthAccess(to, userStore)`（`src/domain/auth/routeAccess.js`）：
   - `/login` 且 `isLogin`（仅基于 token）→ `/home`，不触发 profile 水合；
   - 公共路由（`meta.requireAuth !== true`）→ 直接放行，不触发 `/auth/me`；
   - 受保护路由未登录 → `/login?redirect=<fullPath>`；
   - 受保护路由已登录 → `ensureProfile()`：`loading` 等待同一请求；`failed`/`idle` → `/403`（“无法加载用户权限信息，请稍后重试”）；
   - `loaded` 后校验 `meta.roles` 与权限规则，不通过 → `/403`（“无权访问该页面”）。
4. 放行或 `next(redirect)`。

权限语义（`src/domain/auth/permission.js` / `routeAccess.js`）：

- 角色：`meta.roles` 为空放行；否则要求用户角色（profile 的 `roles`，回退 `[role]`）与要求有交集；用户角色缺失/为空时拒绝。
- 权限：`meta.permissionCodes`（或 `meta.permissions`）为 **any**；`meta.permissionCodesAll`（或 `meta.permissionsAll`）为 **all**；同时存在须同时满足；未要求权限放行；有要求但用户权限为空/未加载 → **拒绝**（不再“空权限放行”）。
- `userStore.permissions` 来自 `/auth/me` profile；`profileStatus` 取值 `idle | loading | loaded | failed`；`failed` 时受保护路由拒绝，公开页仍可访问；恢复需重新登录、刷新页面或 `refreshProfile()`。
- 当前 `dynamicRouteConverter` 只透传后端 `roles` 与 `permissionCodes`，未生成 `permissionCodesAll`/`permissionsAll`；all 语义需后端/转换器后续扩展。
- 前端规则只控制导航与展示，**后端才是授权权威**。

刷新/401 契约（`src/domain/auth/session.js` + `src/utils/request.js`）：

- 401 由 HTTP 状态驱动：受保护接口 HTTP 401 → 并发共享同一 `refreshPromise`（按会话 epoch 区分）→ `refreshClient.post("/auth/refresh", { sid })`（`withCredentials: true` 携带 HttpOnly refresh Cookie）→ 成功后校验 epoch+sid、`updateSession` 同步 localStorage/Store，再用新 token 重试原请求一次（`_retry` 最多一次）；失败 → `clearSession`（认证 key/Store/动态路由与菜单缓存）+ 提示重新登录。
- **后端 B05 刷新契约**：刷新成功后**旧 access token 立即失效**（服务端拉黑旧 `accessJti`），前端必须用新 token 替换本地存储后再发业务请求；刷新失败返回 **HTTP 200 + 业务 `code=401`**（清除 refresh Cookie），`/auth/refresh` 走 raw `refreshClient`，由 `doRefreshToken` 自行判业务码并按刷新失败处理。
- 跳过自动刷新：`/auth/login`（401 仅提示登录失败）、`/auth/logout`（401 清会话不提示）、`/auth/refresh`（经 service 误发时清理并提示）。
- 退出/切换会话后的晚到 401 或刷新响应通过 epoch/sid 识别（`SESSION_SUPERSEDED`）：不写回旧会话、不提示；同一会话内 token 已被其他请求/标签页轮换时，新请求用当前 token 重试一次，而发起于轮换前、晚到失败的旧刷新同样按 `SESSION_SUPERSEDED` 丢弃（不清理新 token、不提示）。
- HTTP 200 且业务 `code !== 200`（含登录密码错误的 `code=401`）按业务错误提示并 reject，不触发刷新/清理。
- 多标签：`session.js` 监听 `storage`；外部退出清空 Store/权限/profile 并清理动态路由与菜单缓存；外部登录/切换/token 轮换同步会话并把 profile 置 `idle`（不自动请求 `/auth/me`）。

## 侧边栏用什么数据

侧边栏不直接用扁平 routes，而是用后端返回的**非扁平菜单树**。

原因：

- 侧边栏需要父子层级关系来展开/折叠
- 需要隐藏目录节点或只展示某些叶子节点
- 需要根据当前路由计算 active path 和展开态

因此当前项目里应该区分两份数据：

- `menuTree`：给侧边栏用，保持树结构；由 `dynamicRouteState.js` 维护，按身份缓存到 `localStorage["menuTree:v2:<role>:<id>"]`（TTL 24h、版本 2，旧 `menuTree` 迁移一次）
- `routes`：给 router 用，扁平化后注入

## 当前项目里的职责边界（已更新）

- `src/router/index.js`
  - 创建 router，`setRouter(router)` 接入请求层；实现全局守卫（标题、动态路由注入/重入、`resolveAuthAccess`）
  - 通过 `readToken()` 读取会话，不直接散写认证 key

- `src/router/permission.js`
  - `fetchAndInjectBackendRoutes(router)`：拉取 `/auth/routes`、处理空树/失败回退
  - `bootstrapRoutesFromStorage(router)`：按身份/TTL/版本从菜单缓存恢复路由
  - `injectRoutes`、`resetInjectedRoutes`：注入去重、静态 fallback 覆盖与恢复、卸载登记
  - 模块加载时向 `dynamicRouteState` 注册 `resetInjectedRoutes` 清理器

- `src/domain/dynamicRoutes/`
  - `dynamicRouteConverter.js`：后端节点 → `RouteRecord[]`，含未知 `componentCode` 诊断标记
  - `dynamicRouteState.js`：`menuTree`/`routesReady`、卸载器注册、`resetDynamicRouteState` 唯一清理入口
  - `dynamicRouteMenu.js`：按身份缓存、TTL/版本、旧缓存迁移；详见 [模块说明](../../src/domain/dynamicRoutes/README.md)

- `src/domain/auth/`
  - `session.js`：会话读写/旧 key 迁移/epoch/订阅/多标签同步/统一清理
  - `permission.js`：角色与 any/all 权限纯函数
  - `routeAccess.js`：登录跳转、profile 水合等待/失败、角色/权限决策

- `src/layouts/components/side-bar/**`
  - 消费树形 `menuTree`（及 `routesReady`），不直接消费扁平 routes

- `src/router/routeMap.js`
  - `componentCode -> 本地组件` 白名单；`mapComponent`、`isKnownComponentCode`、`isFallbackComponent`、`warnUnknownComponentCode`
  - 未知码输出白名单字段告警（`componentCode`/`menuCode`/`routeName`/`path`，截断 120 字符）并落 404 兜底

## 历史最小化建议（已落地）

原建议为：删除业务路由前端主定义、后端返回完整菜单树、前端仅保留 `routeMap`、侧边栏用 `menuTree`。该目标已实现；当前还需遵守：

- 新增页面：在 `src/router/routeMap.js` 注册 `componentCode`，后端菜单使用相同 `componentCode`；
- 不要重新引入静态业务路由主定义；
- 路由/菜单缓存与 `resetDynamicRouteState` 的变更同步更新测试与 [ARCHITECTURE.md](../../ARCHITECTURE.md)。

这样可以避免：

- 路由重复注册
- 父子路径冲突
- 刷新时 404
- `params` 丢失或路由名冲突
- 登出/换号后旧路由或旧菜单残留

## 相关文档

- [ARCHITECTURE.md](../../ARCHITECTURE.md)：第 5 节（路由与权限）、第 6 节（会话与请求）、第 7 节（缓存）
- [src/domain/dynamicRoutes/README.md](../../src/domain/dynamicRoutes/README.md)
- [docs/refactor/frontend-auth-session-upgrade.md](../refactor/frontend-auth-session-upgrade.md)、[docs/refactor/refresh-token-httponly-cookie-migration.md](../refactor/refresh-token-httponly-cookie-migration.md)
