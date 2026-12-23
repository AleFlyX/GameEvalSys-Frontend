# Domain 层 — 动态路由与菜单

> 状态：已更新（2026-12-23，对应 F05 / Issue #18 及 F03–F05 会话与权限水合）。本目录的接口、菜单缓存与路由生命周期已按最终实现重写；旧版“单一 `menuTree` key、无 TTL/身份隔离、reset 只清状态”的说明已过时。整体架构见 [ARCHITECTURE.md](../../../ARCHITECTURE.md) 第 5、7 节；权限与刷新链路见 [ARCHITECTURE.md](../../../ARCHITECTURE.md) 第 5.5、6 节。

## 目标与边界

- 将动态路由/菜单的业务规则收口在 `src/domain/dynamicRoutes/`，与网络请求、页面上下文解耦：
  - `dynamicRouteMenu.js`：按身份持久化菜单缓存（localStorage，带版本/TTL/旧缓存迁移）。
  - `dynamicRouteState.js`：运行态（Vue `ref`）、动态路由卸载器注册与统一清理入口。
  - `dynamicRouteConverter.js`：后端节点 → `RouteRecord` 的纯转换，含未知 `componentCode` 诊断。
- 注入/卸载/拉取/回退等依赖 router 与 API 的编排在 `src/router/permission.js`；组件白名单与未知码告警在 `src/router/routeMap.js`。
- **本目录不是权限边界**：缓存只用于恢复路由/菜单；访问控制仍由守卫（`src/domain/auth/routeAccess.js`）与后端授权决定。

## 菜单缓存（`dynamicRouteMenu.js`）

- Key：`menuTree:v2:<identity>`，其中 `identity` 形如 `<role>:<id>`（`userInfo.id`/`userId`/`uid` + `role`/`roleCode`/`userRole`；无 id 时用 `username`；均无则 `anonymous`）。例如 `menuTree:v2:admin:1`。
- Payload：`{ tree, identity, savedAt, version: 2 }`；`TTL = 24h`（`MENU_TREE_CACHE_TTL_MS`）；读取时校验 schema 版本、payload 身份、TTL，损坏/不符/过期会清理并返回空。
- 旧缓存：旧版裸 `menuTree` 数组仅迁移一次给当前身份后删除；若旧对象自带 `identity` 且与当前身份不符则丢弃。裸数组没有身份元数据，是迁移时的已知限制。
- 空树：`writeStoredMenuTree([])` / `setDynamicMenuTree([])` 会清理全部身份旧缓存并写入当前身份空树，避免旧菜单回流。
- 主要导出：`readStoredMenuTree`、`readStoredMenuCache`、`writeStoredMenuTree`、`clearStoredMenuTree`、`clearAllStoredMenuTrees`、`resolveMenuIdentity`、`getMenuCacheKey`、`isMenuCacheExpired`；常量 `MENU_TREE_STORAGE_PREFIX`、`MENU_TREE_SCHEMA_VERSION`、`MENU_TREE_CACHE_TTL_MS` 等（兼容保留 `MENU_TREE_STORAGE_KEY = "menuTree"` 作为 legacy 常量）。
- 存储异常（不可用/写入失败）有内存兜底，不抛错；`localStorage` 不可用的测试环境安全降级。

## 运行态与重置（`dynamicRouteState.js`）

- 运行态：`menuTree`（ref，模块加载时按当前身份缓存初始化）、`routesReady`（ref）。
- 卸载器注册：`registerDynamicRouteResetter(fn)`（别名 `registerRouteResetter`）与 `resetInjectedDynamicRoutes()`；state 层不直接依赖 router。`router/permission.js` 模块加载时注册 `() => resetInjectedRoutes()`。
- 菜单状态：`hydrateDynamicMenuTree(options?)`（按当前身份/TTL/版本读取缓存）、`setDynamicMenuTree(tree, options?)`（写缓存；空数组清理旧缓存）、`clearDynamicMenuTree()`、`setDynamicRoutesReady(value)`。
- **`resetDynamicRouteState()` 是会话/登出清理的唯一入口**：依次执行已注册卸载器（默认 `resetInjectedRoutes`，卸载已注入动态路由并恢复被覆盖的静态 fallback）→ `menuTree = []` → `routesReady = false` → 清空全部身份菜单缓存（含旧 `menuTree`）。幂等，不依赖 router 参数/window；`session.js` 的 `clearSession()` 默认调用它（`resetRoutes: true`）。

## 后端节点转换（`dynamicRouteConverter.js`）

- `convertBackendNodes(data, mapComponent)`：纯函数；`data` 非数组返回 `[]`；`mapComponent` 可选，签名 `(componentCode, context?) => Component | null`，也可直接传 `routeMap.mapComponent`。`context` 含 `{ menuCode, routeName, path }`，用于诊断。
- 输出：扁平 `RouteRecord` 列表（`path`、`name`、`meta`、`component`）；`meta` 含 `title`、`icon`、`hidden`、`roles`、`permissionCodes`（保持后端字段，不按路径推断）。
- 未知 `componentCode`：
  - `mapComponent` 返回 `routeMap` 的 404 兜底组件（带 `Symbol.for('gameeval.dynamicRoute.componentFallback')` 标记）时，仍使用该 404 组件，并在 `meta` 标记 `unknownComponent: true`、`componentCode`；
  - 提供 mapper 但返回 falsy 时回退 `RouterView`，输出含 `componentCode`/`menuCode`/`routeName`/`path` 的告警并标记 `meta.unknownComponent`；
  - 未提供 mapper 时保持旧行为（`RouterView`、不告警）；不崩溃、不白屏。
- 注意：转换器当前只透传后端 `roles` 与 `permissionCodes`（`permissionCodes` 为 any 语义）；未生成 `permissionCodesAll`/`permissionsAll`。守卫/`permission.js` 已支持 all 语义，若未来后端路由需要需扩展本转换器。
- 子路径会拼接父级完整路径（`admin/...`、`super-admin/...`、`scoring/...`、`home/...` 视为绝对前缀）；无 `componentCode` 且有 `children` 的分组节点不生成路由，仅继续处理子节点。

## 路由生命周期（`src/router/permission.js`）

- `injectRoutes(router, routes)`：按路径/名称跳过重复（含同批嵌套子路径）；静态 `meta.staticFallback` 路由可被后端路由移除并覆盖（注入前保存快照）；返回本次实际注入的路由名数组。
- `resetInjectedRoutes(router?)`：通过 `addRoute` 返回的 remover 卸载已注入动态路由并恢复被覆盖的静态 fallback；返回卸载数量，幂等；不传 router 清理全部。
- `fetchAndInjectBackendRoutes(router)`：
  - 有 token 且 `GET /auth/routes` 返回**合法数组（含 `[]`）→ `true`**：先 `resetInjectedRoutes` → `setDynamicMenuTree(data)`（按当前身份写缓存；空数组清旧缓存并写空树）→ `convertBackendNodes` → `injectRoutes`；
  - 无 token / 请求异常 / 非数组 → `false`：卸载旧动态路由并按当前身份重新水合菜单（保留缓存），由调用方回退；
  - 合法空树**不**回退旧缓存与旧路由：深链接最终落到 `/404`（`notFound`），不会死循环。
- `bootstrapRoutesFromStorage(router)`：刷新/后端失败时的回退；按当前身份/TTL/版本读缓存并水合 `menuTree`，有记录则先卸载旧动态路由再注入；缓存为空/过期/身份不符返回 `false`，不执行回退。
- 会话退出/401 刷新失败 → `clearSession()` → `resetDynamicRouteState()` → 卸载动态路由 + 清菜单缓存；重新登录/重新拉取也会先卸载旧动态路由。

## 未知组件诊断（`src/router/routeMap.js`）

- `mapComponent(componentCode, context?)` 未命中时输出 `warnUnknownComponentCode` 告警（仅白名单字段 `componentCode`/`menuCode`/`routeName`/`path`，单字段截断 120 字符；不输出 roles/permissionCodes 或完整节点）并返回 404 兜底组件。
- 导出：`routeMap`、`mapComponent`、`isKnownComponentCode`、`isFallbackComponent`、`warnUnknownComponentCode`；`routeMap` 映射内容由 `VITE_SHOW_TEST_ROUTES` 控制测试码。
- 新增页面：在 `routeMap.js` 注册 `componentCode`，后端菜单使用相同 `componentCode`；缺失会有告警并落 404，但不会自动创建业务路由。

## 常见流程

```text
登录：POST /auth/login → session.startSession → ensureProfile(/auth/me)
  → fetchAndInjectBackendRoutes(/auth/routes) → resetInjectedRoutes(旧)
  → setDynamicMenuTree(menuTree:v2:<role>:<id>) → convertBackendNodes
  → injectRoutes(mainLayout) → setDynamicRoutesReady(true)

刷新/深链接：guard 发现 routesReady=false 且有 token
  → fetchAndInjectBackendRoutes 成功（含 []）→ ready；404 后重入当前路径
  → 失败 → bootstrapRoutesFromStorage(当前身份缓存) → ready；仍 404 则落 404

登出/401 刷新失败/外部退出：clearSession → resetDynamicRouteState
  → resetInjectedRoutes（卸载+恢复 fallback）→ menuTree=[]/routesReady=false
  → clearAllStoredMenuTrees()
```

## 测试

- `src/domain/__tests__/routes/dynamicRouteLifecycle.test.js`（注入/卸载/重复注入/静态 fallback/空树/失败回退）
- `src/domain/__tests__/routes/dynamicRouteRouter.integration.test.js`（真实 vue-router memory history：登录、深链、查询参数、404 重入）
- `src/domain/__tests__/routes/menuCache.test.js`（身份隔离、TTL、版本、损坏、旧缓存迁移、空树清理）
- `src/domain/__tests__/routes/routeMapDiagnostics.test.js`（未知码告警/截断/404 标记）
- 既有：`src/domain/__tests__/dynamicRouteConverter*.test.js`、`whitebox/`、`integration/`。

## 维护注意

- 修改 `convertBackendNodes` 的输出 shape 或 `meta` 字段时，同步更新 `src/router/permission.js`、侧边栏与 `src/domain/__tests__/routes/` 测试。
- 不要绕过 `dynamicRouteState`/`session` 直接读写认证或菜单 key；清理会话必须走 `clearSession`/`clearUserStore`，否则动态路由与菜单缓存不会同步清理。
- 不要在前端重新引入静态业务路由主定义；业务路由只来自后端 `GET /auth/routes`（`publicRoutes` 与测试码除外）。
