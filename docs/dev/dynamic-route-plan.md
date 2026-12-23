# Spring Boot 后端动态路由落地计划

> **状态：历史方案（仅作设计背景参考），当前实现以代码与 [ARCHITECTURE.md](../../ARCHITECTURE.md) 为准。**
> 本文记录 2026-05/06 的动态路由落地计划；后续 F03–F05（会话/profile 水合、权限水合与 any/all 语义、动态路由生命周期与菜单缓存隔离）已落地并改变部分细节：
> 菜单缓存为 `menuTree:v2:<role>:<id>`（TTL 24h、版本 2），登出/会话失效经 `resetDynamicRouteState()` 卸载动态路由并清缓存，`/auth/routes` 合法空树视为成功；权限以 `/auth/me` 水合的 profile + 守卫规则为准（要求权限但权限为空时拒绝），刷新失败契约为 HTTP 200 + 业务 `code=401`，且刷新成功后旧 access token 立即失效。
> 下文的字段清单、接口建议与实施步骤保留作历史对照，不再逐条代表当前实现；当前接口/字段见 [ARCHITECTURE.md](../../ARCHITECTURE.md) 第 5–7 节与 [docs/dev/router.md](router.md)。

## 1. 目标

当前前端已经完成“登录后按角色动态注入路由”和“硬刷新预注入路由”的基础能力。下一步需要把“用户可访问哪些页面”的决策收口到后端，由 Spring Boot 统一产出可访问路由或菜单数据，前端只负责渲染与跳转。

本计划的目标是：

- 后端成为权限与路由数据的单一来源
- 支持按角色返回动态路由树或菜单树
- 支持刷新、跨端登录、权限变更后即时生效
- 降低前端静态路由和菜单配置的维护成本

> 变更注记（2026-05-28）：仓库已将 `src/router/modules/normalRoutes.js`、
> `src/router/modules/adminRoutes.js` 与 `src/router/modules/superAdminRoutes.js`
> 从前端移除，业务路由统一由后端 `/auth/routes` 提供；前端仅保留
> `publicRoutes`、`testRoutes`（测试用）与 `routeMap`（组件映射表）。文档其余部分
> 仍保留历史清单以便对照，但请以“后端为单一源”作为当前实现标准。

## 2. 推荐实现方案

建议采用“后端返回路由元数据 + 前端本地组件映射”的模式，而不是直接由后端下发组件路径。

## 2.3 基于当前仓库的可行性评估

简要评估基于本仓库（Spring Boot 后端）的落地可行性：

- 当前仓库已有认证与会话基础设施：存在 `AuthController`（含 `/auth/login`、`/auth/logout`、`/auth/refresh`、`/auth/sessions/me`）、`SecurityConfig` 与 `TokenAuthenticationFilter`，以及 `RedisToken` / `AuthSessionStore` 用于 JWT 解析与会话管理，可复用现有的 `tokenVersion` 保持和会话失效逻辑。
- 仓库中未发现菜单/路由的持久化实现（未发现 `sys_menu` 等表或对应实体），因此需要新增菜单数据表、实体、仓库与服务层代码。
- 可行性结论：可行。主要工作量为新增菜单持久层与路由生成服务，以及管理端的菜单维护接口；鉴于现有认证会话设计，权限变更可以通过更新 `tokenVersion` / 会话存储实现即时生效。

实现建议（针对本项目）：

- 新增 `sys_menu` / `sys_role_menu` 等表并编写对应的 SQL 迁移脚本（或在现有迁移工具中添加）；
- 在后端实现 `Menu` 实体、`MenuRepository`、`MenuService` 与 `MenuController`；对外暴露最小接口 `GET /auth/me`（可选，用于返回用户基本信息与角色）、`GET /auth/routes`（返回当前用户路由树）、以及管理端的 `GET/POST/PUT/DELETE /admin/menus`；
- 复用 `RedisToken` / `AuthSessionStore` 中的 `tokenVersion` 与会话黑名单逻辑，确保角色/菜单变更后会话失效或在刷新时生效；
- 前端仍通过本地 `routeMap` 完成 `routeCode -> component` 的映射，后端仅提供白名单级的 `componentCode`/`menuCode` 等元数据。

### 2.1 为什么不直接下发前端组件路径

- 后端直接返回 `@/pages/...` 这类路径会让前后端耦合过紧
- 组件路径一旦重构，后端也要跟着改
- 直接下发完整前端路径不利于做白名单控制

### 2.2 推荐的数据模型

后端返回的不是“页面文件路径”，而是“路由编码/菜单编码”。

前端维护一个稳定的本地映射表：

- `routeCode -> route component`
- `routeCode -> icon/title/default meta`

后端只负责返回用户可见的：

- `routeCode`
- `path`
- `name`
- `parentCode`
- `title`
- `icon`
- `hidden`
- `sort`
- `permissionCodes`

## 3. 后端职责边界

### 3.1 Spring Boot 侧负责

- 用户登录态校验
- 角色与权限校验
- 生成当前用户可访问菜单/路由树
- 管理角色-菜单关系
- 在用户改密、封禁、角色变更后使旧权限失效

### 3.2 前端侧负责

- 接收后端返回的菜单/路由元数据
- 根据本地 routeMap 进行组件挂载
- 登录后注入动态路由
- 刷新时从本地会话恢复并预注入路由

## 4. 数据表设计建议

下面是适合 Spring Boot 落地的最小表结构。

### 4.1 菜单路由表 `sys_menu`

| 字段           | 类型         | 约束             | 说明                                       |
| -------------- | ------------ | ---------------- | ------------------------------------------ |
| id             | bigint       | PK               | 主键                                       |
| parent_id      | bigint       | NULLABLE         | 父级菜单 ID，顶级为 0 或 NULL              |
| menu_code      | varchar(64)  | UNIQUE, NOT NULL | 菜单唯一编码，例如 `home`、`admin-project` |
| menu_type      | varchar(20)  | NOT NULL         | `dir` / `menu` / `button`                  |
| title          | varchar(100) | NOT NULL         | 页面标题或菜单标题                         |
| path           | varchar(255) | NOT NULL         | 路由路径，例如 `/home`、`/admin/project`   |
| route_name     | varchar(64)  | NOT NULL         | Vue Router name，例如 `home`               |
| icon           | varchar(64)  | DEFAULT ''       | 图标标识                                   |
| hidden         | tinyint(1)   | DEFAULT 0        | 是否在侧边栏隐藏                           |
| component_code | varchar(64)  | DEFAULT ''       | 前端本地组件映射编码                       |
| sort_num       | int          | DEFAULT 0        | 排序                                       |
| is_enabled     | tinyint(1)   | DEFAULT 1        | 是否启用                                   |
| create_time    | datetime     | 自动             | 创建时间                                   |
| update_time    | datetime     | 自动             | 更新时间                                   |

### 4.2 角色表 `sys_role`

| 字段       | 类型        | 约束             | 说明                         |
| ---------- | ----------- | ---------------- | ---------------------------- |
| id         | bigint      | PK               | 主键                         |
| role_code  | varchar(32) | UNIQUE, NOT NULL | 角色编码，例如 `super_admin` |
| role_name  | varchar(64) | NOT NULL         | 角色名称                     |
| is_enabled | tinyint(1)  | DEFAULT 1        | 是否启用                     |

### 4.3 用户角色关联表 `sys_user_role`

| 字段    | 类型   | 约束     | 说明    |
| ------- | ------ | -------- | ------- |
| id      | bigint | PK       | 主键    |
| user_id | bigint | NOT NULL | 用户 ID |
| role_id | bigint | NOT NULL | 角色 ID |

### 4.4 角色菜单关联表 `sys_role_menu`

| 字段    | 类型   | 约束     | 说明    |
| ------- | ------ | -------- | ------- |
| id      | bigint | PK       | 主键    |
| role_id | bigint | NOT NULL | 角色 ID |
| menu_id | bigint | NOT NULL | 菜单 ID |

### 4.5 权限表 `sys_permission`（可选）

如果后续需要按钮级、接口级权限，可以再增加权限表，并与菜单解耦：

- `permission_code`
- `permission_name`
- `permission_type`
- `resource`

## 5. API 设计建议

### 5.1 获取当前用户信息

`GET /auth/me`

返回示例：

```json
{
  "id": 1,
  "username": "admin",
  "name": "系统管理员",
  "role": "super_admin",
  "roles": ["super_admin"],
  "permissions": ["menu:home:view", "menu:admin:project:view"]
}
```

### 5.2 获取当前用户菜单树

`GET /auth/routes`

返回示例：

```json
{
  "code": 200,
  "message": "查询成功",
  "data": [
    {
      "menuCode": "home",
      "path": "/home",
      "routeName": "home",
      "title": "首页",
      "icon": "HomeFilled",
      "hidden": false,
      "componentCode": "normal-home",
      "children": []
    },
    {
      "menuCode": "admin",
      "path": "/admin",
      "routeName": "adminRoot",
      "title": "管理面板",
      "icon": "Setting",
      "hidden": false,
      "children": [
        {
          "menuCode": "admin-project",
          "path": "/admin/project",
          "routeName": "projectList",
          "title": "项目管理",
          "componentCode": "admin-project-list",
          "hidden": false
        }
      ]
    }
  ]
}
```

说明：本项目前端请求封装 `src/utils/request.js` 在 `code===200` 时返回 `{ code, message, data }`，因此 `GET /auth/routes` 也应保持相同响应外层结构。

### 5.3 管理端菜单配置

`GET /admin/menus`

`POST /admin/menus`

`PUT /admin/menus/{id}`

`DELETE /admin/menus/{id}`

用于维护菜单树、排序、显示状态和角色绑定。

## 6. Spring Boot 模块划分建议

### 6.1 包结构

```text
com.example.project
├─ controller
│  ├─ auth
│  ├─ admin
│  └─ menu
├─ service
│  ├─ auth
│  ├─ menu
│  └─ role
├─ repository
├─ domain
│  ├─ entity
│  ├─ dto
│  └─ vo
├─ security
│  ├─ jwt
│  ├─ filter
│  └─ handler
└─ support
   ├─ cache
   └─ tree
```

### 6.2 关键服务

- `MenuService`：根据角色生成菜单树
- `RoleService`：维护角色与菜单关系
- `AuthService`：登录、刷新、会话校验
- `PermissionService`：后续按钮级/接口级权限扩展

## 7. 权限生成流程

### 7.1 登录后

1. 用户登录成功
2. 后端返回 `token`、`sid`、用户信息
3. 前端调用 `GET /auth/routes`
4. 后端根据当前用户角色查询可访问菜单
5. 前端将返回的菜单树映射成本地路由并注入

### 7.2 刷新页面

1. 前端从本地恢复 `token` 与 `userInfo`
2. 进入应用时先调用 `GET /auth/me` 或直接使用本地 `userInfo`
3. 调用 `GET /auth/routes`
4. 预注入路由后再执行首个导航

### 7.3 角色变更

1. 管理员修改用户角色或菜单权限
2. 后端提升 `tokenVersion` 或更新会话版本
3. 旧 token / sid 在刷新时失效
4. 前端重新登录后加载新路由

## 8. 与当前前端的对接方式

当前前端已经具备动态注入能力，后端落地后只需要把数据源从“本地按角色过滤”切换为“后端返回路由树”。

建议的前端适配点：

- `src/router/permission.js`
  - 从本地数组生成，改为接收后端 `/auth/routes` 返回值
- `src/router/index.js`
  - 登录后和刷新时都先拉取路由树，再注入
- `src/layouts/components/side-bar/index.vue`
  - 改为基于注入后的路由或同一份路由树生成菜单

## 附：前端 `componentCode` 映射表（供后端对接参考）

为了避免前后端耦合，后端只下发白名单级的 `componentCode`，前端根据本地映射表将 `componentCode` 转为实际组件。下面是基于当前仓库的推荐映射示例（请在需要时扩展）：

| componentCode           | 前端组件路径                                                                                                    | 建议的 routeName    | 描述             |
| ----------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------- | ---------------- |
| `normal-home`           | [src/pages/normal/home/HomePage.vue](../../src/pages/normal/home/HomePage.vue#L1)                                     | `home`              | 首页             |
| `normal-scoring-list`   | [src/pages/normal/scoring/list/index.vue](../../src/pages/normal/scoring/list/index.vue#L1)                           | `scoringList`       | 评分条目列表     |
| `normal-scoring-groups` | [src/pages/normal/scoring/groups/index.vue](../../src/pages/normal/scoring/groups/index.vue#L1)                       | `scoringGroups`     | 评分分组管理     |
| `admin-project-list`    | [src/pages/admin/project/list/index.vue](../../src/pages/admin/project/list/index.vue#L1)                             | `projectList`       | 项目管理列表     |
| `admin-project-edit`    | [src/pages/admin/project/edit/index.vue](../../src/pages/admin/project/edit/index.vue#L1)                             | `projectEdit`       | 项目编辑页       |
| `admin-project-group`   | [src/pages/admin/project-group/index.vue](../../src/pages/admin/project-group/index.vue#L1)                           | `projectGroup`      | 项目分组         |
| `admin-reviewer-group`  | [src/pages/admin/reviewer-group/ReviewerGroupList.vue](../../src/pages/admin/reviewer-group/ReviewerGroupList.vue#L1) | `reviewerGroupList` | 评分组管理       |
| `admin-user`            | [src/pages/admin/user/index.vue](../../src/pages/admin/user/index.vue#L1)                                             | `userList`          | 用户管理         |
| `admin-statistic`       | [src/pages/admin/statistic/StatisticPannel.vue](../../src/pages/admin/statistic/StatisticPannel.vue#L1)               | `adminStatistic`    | 管理端统计面板   |
| `public-login`          | [src/pages/public/login/LoginPage.vue](../../src/pages/public/login/LoginPage.vue#L1)                                 | `login`             | 登录页           |
| `public-notfound`       | [src/pages/public/404/NotFound.vue](../../src/pages/public/404/NotFound.vue#L1)                                       | `notFound`          | 404 页面（兜底） |
| `super-monitor-server`  | [src/pages/super-admin/monitor/server/index.vue](../../src/pages/super-admin/monitor/server/index.vue#L1)             | `monitorServer`     | 监控 - 服务页    |

如何在前端注册：

1. 本表放置在 `src/router/routeMap.js` 中（已有 `routeMap` 对象）。修改示例：

```js
// 在 src/router/routeMap.js 中添加或扩展条目
export const routeMap = {
  "normal-home": () => import("@/pages/normal/home/HomePage.vue"),
  "normal-scoring-list": () => import("@/pages/normal/scoring/list/index.vue"),
  "normal-scoring-groups": () => import("@/pages/normal/scoring/groups/index.vue"),
  "admin-project-list": () => import("@/pages/admin/project/list/index.vue"),
  "admin-project-edit": () => import("@/pages/admin/project/edit/index.vue"),
  "admin-project-group": () => import("@/pages/admin/project-group/index.vue"),
  "admin-reviewer-group": () => import("@/pages/admin/reviewer-group/ReviewerGroupList.vue"),
  "admin-user": () => import("@/pages/admin/user/index.vue"),
  "admin-statistic": () => import("@/pages/admin/statistic/StatisticPannel.vue"),
  "public-login": () => import("@/pages/public/login/LoginPage.vue"),
  "public-notfound": () => import("@/pages/public/404/NotFound.vue"),
  "super-monitor-server": () => import("@/pages/super-admin/monitor/server/index.vue"),
};
```

2. 后端下发的 `/auth/routes` 中 `componentCode` 字段应使用表中约定值；若返回值中的 `componentCode` 未命中，前端会渲染 `NotFound` 作为兜底。

3. 新增页面时：先在 `src/pages/...` 下实现页面，再在 `src/router/routeMap.js` 注册新的 `componentCode`，最后在后端菜单管理中使用该 `componentCode`。

4. 后端示例节点（最小字段）：

```json
{
  "menuCode": "admin-project",
  "path": "/admin/project",
  "routeName": "projectList",
  "title": "项目管理",
  "icon": "Management",
  "componentCode": "admin-project-list",
  "children": []
}
```

以上映射表为建议起点；在对接前请双方（前后端）确认最终的 `componentCode` 命名规范和新增流程。

## 附：当前前端路由清单与 `routeMap` 对照审计（2026-05-23）

本节基于当前仓库中的以下路由源文件整理（注意：业务路由已移至后端）：

- `src/router/modules/publicRoutes.js` （保留，公共壳）
- `src/router/modules/testRoutes.js` （保留，测试用，受 `VITE_SHOW_TEST_ROUTES` 控制）
- `src/router/routeMap.js` （保留，`componentCode -> 本地组件` 映射）

历史上仓库还包含 `normalRoutes`/`adminRoutes`/`superAdminRoutes` 等静态模块，
现已删除并不再作为路由注入源。请以后端返回的 `/auth/routes` 为业务路由的
单一来源。

结论先说：

- 当前项目共存在 26 条路由记录，其中 25 条带组件，1 条为 `/:pathMatch(.*)* -> /404` 的兜底重定向。
- 其中真正需要后端动态路由对接的业务页面，已经全部可以在 `src/router/routeMap.js` 中找到对应组件映射。
- 未出现在 `routeMap` 中的条目，主要分为 3 类：布局容器路由、纯前端静态公共页、仅在 `VITE_SHOW_TEST_ROUTES=true` 时启用的测试路由。
- `routeMap` 目前还存在 1 个“组件别名型”预留项：`normal-scoring-groups` 与 `normal-project-scoring` 指向同一个组件文件，但当前静态路由只实际使用了 `/scoring/:projectId` 这一条业务路径。

### A. 全量路由路径清单

| 路径                                  | routeName                 | 来源模块                         | 组件路径                                             | routeMap componentCode           | 是否已覆盖 | 说明                                                                              |
| ------------------------------------- | ------------------------- | -------------------------------- | ---------------------------------------------------- | -------------------------------- | ---------- | --------------------------------------------------------------------------------- |
| `/login`                              | `login`                   | `publicRoutes`                   | `@/pages/public/login/LoginPage.vue`                 | `public-login`                   | 是         | 公共登录页                                                                        |
| `/`                                   | `mainLayout`              | `publicRoutes`                   | `@/layouts/MainLayout.vue`                           | 无                               | 不适用     | 布局容器，子路由挂载点，不建议交给后端映射                                        |
| `/about`                              | `about`                   | `publicRoutes`                   | `@/pages/public/about/index.vue`                     | 无                               | 否         | 纯前端静态公共页                                                                  |
| `/403`                                | `forbidden`               | `publicRoutes`                   | `@/pages/public/403/ForbiddenPage.vue`               | 无                               | 否         | 纯前端静态公共页                                                                  |
| `/404`                                | `notFound`                | `publicRoutes`                   | `@/pages/public/404/NotFound.vue`                    | `public-notfound`                | 是         | 404 页面                                                                          |
| `/:pathMatch(.*)*`                    | 无                        | `publicRoutes`                   | 无                                                   | 无                               | 不适用     | 重定向到 `/404`                                                                   |
| `/home`                               | `home`                    | `backend (was normalRoutes)`     | `@/pages/normal/home/HomePage.vue`                   | `normal-home`                    | 是         | 业务路由                                                                          |
| `/scoring`                            | `scoringList`             | `backend (was normalRoutes)`     | `@/pages/normal/scoring/list/index.vue`              | `normal-scoring-list`            | 是         | 业务路由                                                                          |
| `/scoring/:projectId`                 | `projectScoring`          | `backend (was normalRoutes)`     | `@/pages/normal/scoring/groups/index.vue`            | `normal-project-scoring`         | 是         | 业务路由，隐藏页                                                                  |
| `/admin/statistic`                    | `adminStatistic`          | `backend (was adminRoutes)`      | `@/pages/admin/statistic/StatisticPannel.vue`        | `admin-statistic`                | 是         | 业务路由                                                                          |
| `/admin/reviewer-groups`              | `reviewerGroupList`       | `backend (was adminRoutes)`      | `@/pages/admin/reviewer-group/ReviewerGroupList.vue` | `admin-reviewer-group`           | 是         | 业务路由                                                                          |
| `/admin/reviewer-groups/add`          | `reviewerGroupAdd`        | `backend (was adminRoutes)`      | `@/pages/admin/reviewer-group/upsert/index.vue`      | `admin-reviewer-group-upsert`    | 是         | 业务路由，隐藏页                                                                  |
| `/admin/reviewer-groups/edit/:id`     | `reviewerGroupEdit`       | `backend (was adminRoutes)`      | `@/pages/admin/reviewer-group/upsert/index.vue`      | `admin-reviewer-group-upsert`    | 是         | 业务路由，隐藏页，共用同一页面组件                                                |
| `/admin/user`                         | `adminUserList`           | `backend (was adminRoutes)`      | `@/pages/admin/user/index.vue`                       | `admin-user`                     | 是         | 业务路由                                                                          |
| `/admin/scoring-stds`                 | `scoringStdList`          | `backend (was adminRoutes)`      | `@/pages/admin/scoring-std/index.vue`                | `admin-scoring-stds`             | 是         | 业务路由                                                                          |
| `/admin/project-groups`               | `projectGroupList`        | `backend (was adminRoutes)`      | `@/pages/admin/project-group/index.vue`              | `admin-project-group`            | 是         | 业务路由                                                                          |
| `/admin/project`                      | `projectList`             | `backend (was adminRoutes)`      | `@/pages/admin/project/list/index.vue`               | `admin-project-list`             | 是         | 业务路由                                                                          |
| `/admin/project/edit/:id`             | `projectEdit`             | `backend (was adminRoutes)`      | `@/pages/admin/project/edit/index.vue`               | `admin-project-edit`             | 是         | 业务路由，隐藏页                                                                  |
| `/admin/project/statistic`            | `projectStatisticList`    | `backend (was adminRoutes)`      | `@/pages/admin/project/statistic/index.vue`          | `admin-project-statistic`        | 是         | 业务路由                                                                          |
| `/admin/project/statistic/:projectId` | `projectStatisticDetail`  | `backend (was adminRoutes)`      | `@/pages/admin/project/statistic/detail/index.vue`   | `admin-project-statistic-detail` | 是         | 业务路由，隐藏页                                                                  |
| `/super-admin/monitor/server`         | `superAdminServerMonitor` | `backend (was superAdminRoutes)` | `@/pages/super-admin/monitor/server/index.vue`       | `super-monitor-server`           | 是         | 超级管理员业务路由                                                                |
| `/super-admin/monitor/online`         | `superAdminOnlineMonitor` | `backend (was superAdminRoutes)` | `@/pages/super-admin/monitor/online/index.vue`       | `super-monitor-online`           | 是         | 超级管理员业务路由                                                                |
| `/test`                               | `testDialog`              | `testRoutes`                     | `@/test/pages/testDialog.vue`                        | 无                               | 否         | 测试路由，仅 `VITE_SHOW_TEST_ROUTES=true` 时启用                                  |
| `/agent`                              | `testAgent`               | `testRoutes`                     | `@/test/pages/agent.vue`                             | 无                               | 否         | 测试路由，仅 `VITE_SHOW_TEST_ROUTES=true` 时启用                                  |
| `/login-test`                         | `loginTest`               | `testRoutes`                     | `@/test/pages/LoginTest.vue`                         | 无                               | 否         | 测试路由，仅 `VITE_SHOW_TEST_ROUTES=true` 时启用                                  |
| `/uppload-file`                       | `uploadFile`              | `testRoutes`                     | `@/test/pages/uploadFile.vue`                        | 无                               | 否         | 测试路由，仅 `VITE_SHOW_TEST_ROUTES=true` 时启用；路径名当前拼写为 `uppload-file` |

### B. 对后端动态路由可直接使用的 `componentCode`

以下 `componentCode` 已经可以直接作为后端 `/auth/routes` 返回值中的 `componentCode` 白名单：

| componentCode                    | 建议对应路径                                                    | routeName                               | 前端组件路径                                         | 备注              |
| -------------------------------- | --------------------------------------------------------------- | --------------------------------------- | ---------------------------------------------------- | ----------------- |
| `public-login`                   | `/login`                                                        | `login`                                 | `@/pages/public/login/LoginPage.vue`                 | 公共页            |
| `public-notfound`                | `/404`                                                          | `notFound`                              | `@/pages/public/404/NotFound.vue`                    | 404 页            |
| `normal-home`                    | `/home`                                                         | `home`                                  | `@/pages/normal/home/HomePage.vue`                   | 首页              |
| `normal-scoring-list`            | `/scoring`                                                      | `scoringList`                           | `@/pages/normal/scoring/list/index.vue`              | 打分项目列表      |
| `normal-project-scoring`         | `/scoring/:projectId`                                           | `projectScoring`                        | `@/pages/normal/scoring/groups/index.vue`            | 项目打分页        |
| `admin-statistic`                | `/admin/statistic`                                              | `adminStatistic`                        | `@/pages/admin/statistic/StatisticPannel.vue`        | 平台统计          |
| `admin-reviewer-group`           | `/admin/reviewer-groups`                                        | `reviewerGroupList`                     | `@/pages/admin/reviewer-group/ReviewerGroupList.vue` | 评审队伍管理      |
| `admin-reviewer-group-upsert`    | `/admin/reviewer-groups/add`、`/admin/reviewer-groups/edit/:id` | `reviewerGroupAdd`、`reviewerGroupEdit` | `@/pages/admin/reviewer-group/upsert/index.vue`      | 添加/编辑共用组件 |
| `admin-user`                     | `/admin/user`                                                   | `adminUserList`                         | `@/pages/admin/user/index.vue`                       | 用户管理          |
| `admin-scoring-stds`             | `/admin/scoring-stds`                                           | `scoringStdList`                        | `@/pages/admin/scoring-std/index.vue`                | 打分标准          |
| `admin-project-group`            | `/admin/project-groups`                                         | `projectGroupList`                      | `@/pages/admin/project-group/index.vue`              | 项目受审队伍管理  |
| `admin-project-list`             | `/admin/project`                                                | `projectList`                           | `@/pages/admin/project/list/index.vue`               | 项目管理          |
| `admin-project-edit`             | `/admin/project/edit/:id`                                       | `projectEdit`                           | `@/pages/admin/project/edit/index.vue`               | 项目编辑          |
| `admin-project-statistic`        | `/admin/project/statistic`                                      | `projectStatisticList`                  | `@/pages/admin/project/statistic/index.vue`          | 项目打分统计      |
| `admin-project-statistic-detail` | `/admin/project/statistic/:projectId`                           | `projectStatisticDetail`                | `@/pages/admin/project/statistic/detail/index.vue`   | 统计详情          |
| `super-monitor-server`           | `/super-admin/monitor/server`                                   | `superAdminServerMonitor`               | `@/pages/super-admin/monitor/server/index.vue`       | 服务器监控        |
| `super-monitor-online`           | `/super-admin/monitor/online`                                   | `superAdminOnlineMonitor`               | `@/pages/super-admin/monitor/online/index.vue`       | 在线用户监控      |

### C. 当前未纳入 `routeMap` 的条目说明

以下条目当前没有写入 `routeMap`，但并不一定代表有问题：

- `@/layouts/MainLayout.vue` 对应 `/`：这是布局壳路由，本身不是业务页面，不建议后端通过 `componentCode` 控制它。
- `@/pages/public/about/index.vue` 对应 `/about`：这是纯前端静态公共页；如果未来也希望由后端统一下发，可新增例如 `public-about`。
- `@/pages/public/403/ForbiddenPage.vue` 对应 `/403`：这是纯前端静态公共页；如果未来也希望由后端统一下发，可新增例如 `public-forbidden`。
- `@/test/pages/testDialog.vue`、`@/test/pages/agent.vue`、`@/test/pages/LoginTest.vue`、`@/test/pages/uploadFile.vue`：这些都是测试路由，只在测试开关打开时注入，通常不建议暴露给正式环境后端菜单系统。

### D. `routeMap` 中的预留/别名项说明

当前 `src/router/routeMap.js` 中有一个值得额外说明的别名项：

- `normal-scoring-groups` 与 `normal-project-scoring` 都指向 `@/pages/normal/scoring/groups/index.vue`。
- 就当前静态路由而言，实际存在的业务路径是 `/scoring/:projectId`，因此后端若要与现有业务路径严格对应，建议优先使用 `normal-project-scoring`。
- `normal-scoring-groups` 更像是为后续可能出现的独立路径（例如 `/scoring/groups`）预留的编码；若短期不会使用，可以保留为兼容别名，也可以在双方确认后收敛到单一命名。

### E. 对接建议

- 后端 `/auth/routes` 若返回当前已有业务页面，请直接复用上表中的 `componentCode`，不要再重新发明一套命名。
- 对于 `/about`、`/403`、测试页这类本地静态路由，可以继续由前端保留，不必强行进入后端菜单体系。
- 如果后续新增业务页面，建议同步维护 3 份信息：真实路由路径、`routeName`、`routeMap componentCode`，并在本节表格中补齐，避免前后端各自记忆导致偏差。

## 9. 安全要求

- 不能只依赖前端隐藏菜单，后端必须对所有敏感接口做权限校验
- 路由树只返回当前用户允许访问的节点，不返回全量菜单再由前端过滤
- `componentCode` 必须使用白名单映射，不能让后端直接控制任意组件加载
- 管理端菜单配置接口必须限制为管理员或超级管理员

## 10. 推荐实施阶段

### 阶段 1：后端输出路由树

- 建 `sys_menu`、`sys_role_menu`、`sys_user_role`
- 实现 `GET /auth/routes`
- 前端按返回树动态注入

### 阶段 2：菜单管理后台

- 新增菜单树维护页面
- 支持增删改查、排序、启用禁用
- 支持角色绑定菜单

### 阶段 3：权限细化

- 增加按钮级权限
- 增加接口级权限
- 增加缓存与失效策略

### 阶段 4：审计与运维

- 记录用户最后一次路由加载结果
- 记录权限变更日志
- 增加异常菜单树诊断接口

## 附：实现 TODO（基于当前仓库）

下面的 TODO 是结合当前项目代码（已有 `AuthController`/`SecurityConfig`/`TokenAuthenticationFilter` 等）给出的优先级与执行建议：

1. 数据库与迁移

- 新增 `sys_menu`、`sys_role_menu`、`sys_user_role` 的建表 SQL，并在项目的迁移脚本或部署流程中加入（MIGRATION）。

2. 后端模型与仓库

- 新增 `Menu` 实体、`MenuRepository`（使用 Spring Data JPA 或 MyBatis），并编写基本的 CRUD 方法。

3. 服务层与路由生成

- 实现 `MenuService`，提供 `List<MenuVO> buildMenuTreeForUser(Long userId)` 方法；该方法应基于用户角色查询 `sys_role_menu` 并返回树形结构。

4. 控制器与 API

- 新增 `GET /auth/routes`：返回当前用户可访问的路由树（无须返回前端组件路径，只返回 `menuCode/componentCode/path/title/permissionCodes` 等元数据）。
- 新增管理 API：`/admin/menus` 的 `GET/POST/PUT/DELETE`，并在 `SecurityConfig` 中仅允许 `ROLE_admin`/`ROLE_super_admin` 访问。
- （可选）新增 `GET /auth/me` 返回当前用户基本信息与角色数组，便于前端在启动时恢复状态。

5. 会话失效与一致性

- 复用现有 `AuthSessionStore` / `tokenVersion` 机制：在角色或菜单权限变更时更新 `tokenVersion` 或删除相关会话，以保证旧 token 在刷新时失效。

6. 前端对接文档

- 在仓库 `docs/` 中补充前端对接说明，示例：如何将后端返回的 `menuCode/componentCode` 映射到本地 `routeMap`。

7. 测试与验收

- 为 `MenuService` 和 `MenuController` 编写单元测试与集成测试，覆盖权限过滤与路由树生成逻辑。

优先级建议：先做 1-4 达成最小闭环（MVP），再推进 5-7。

## 11. 验收标准

- 登录后，前端只展示当前角色允许访问的菜单
- 刷新 `/home`、`/admin/project` 等受保护页面不再跳 404
- 角色变更后，旧会话在重新加载路由时自动失效
- 后端菜单配置变更后，前端无需发版即可生效

## 12. 落地建议

如果当前希望尽快上线，建议先做最小闭环：

1. 后端先实现 `GET /auth/routes`
2. 路由树只支持一级/二级菜单
3. 前端继续保留本地 routeMap
4. 菜单管理页后置到第二阶段

这样可以先把“谁能看到哪些页面”统一收口，再逐步演进到完整的菜单权限体系。
