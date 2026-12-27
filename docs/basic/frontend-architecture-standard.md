# 课题项目打分系统前端架构规范

> 适用范围：本仓库 `GameEvaluate-frontend` 后续所有前端页面、组件、路由、权限、接口、状态管理与 UI 改造。
>
> 核心结论：继续保留当前 Vue 3 + Vite + Pinia + Element Plus 技术栈，不整体迁移到 Vben Admin；以 Vben Admin 的企业后台规范为参考，渐进吸收其路由权限、布局、配置化、组件分层和质量门禁思想。

## 1. 架构决策

### 1.1 不整体迁移到 Vben Admin

当前项目已经沉淀了以下自有资产：

- 业务页面：用户、项目、评审组、项目组、评分标准、提交物、项目评分、统计、系统监控、菜单管理。
- 权限体系：`super_admin`、`admin`、`scorer`、`normal` 四类角色，以及路由 `meta.roles` / `meta.permissionCodes`。
- 动态路由：后端 `/auth/routes` 返回菜单/路由树，前端通过 `routeMap` 做 `componentCode -> component` 白名单映射。
- 领域逻辑：`src/domain/dynamicRoutes`、`src/domain/menu`、`src/domain/auth` 已经形成独立规则层。
- 通用组件：`PagePanel`、`DataTableColums`、`SearchInput`、`StatCard`、`BaseForm`、`BaseModal` 等。
- 工程基础：Vite、ESLint、Vitest、mock、Docker/Nginx 部署文档、上传 BFF。

因此，后续方向不是重做基座，而是把现有系统规范化。

### 1.2 借鉴 Vben 的范围

可以借鉴：

- 后台系统布局：侧边栏、顶栏、面包屑、标签页、主题切换、全局 loading、403/404。
- 权限模型：路由级权限、按钮级权限、菜单树和路由树统一。
- 配置化思想：表格列、表单项、路由 meta、菜单字段使用稳定数据结构。
- 工程分层：页面只负责编排，业务逻辑下沉到 composables/domain/api。
- 质量门禁：lint、unit test、build 作为交付前检查。

暂不引入：

- Monorepo。
- 全量 TypeScript 改造。
- Tailwind/Shadcn UI 替换 Element Plus。
- 完整国际化框架。
- 复杂主题配置中心。

## 2. 总体分层

当前项目推荐维持以下分层：

```plain text
src/
├── api/                 # API 请求封装，只描述接口，不承载页面状态
├── assets/              # 全局样式、主题变量、静态资源
├── components/          # 可复用组件
│   ├── common/          # 跨业务通用组件
│   └── business/        # 可跨页面复用的业务组件
├── composables/         # 可复用页面状态、流程、交互逻辑
├── directives/          # 全局/局部指令，如 v-dev、权限指令
├── domain/              # 纯业务规则、数据转换、权限判断、菜单树处理
├── layouts/             # 主布局、侧边栏、顶栏、页面面板
├── pages/               # 路由页面，按角色和业务模块组织
├── router/              # 静态公共路由、动态路由注入、组件白名单映射
├── stores/              # Pinia 全局状态
├── test/                # 测试辅助与测试页面
└── utils/               # 通用工具、请求实例、格式化、缓存等
```

分层原则：

- `api` 只做请求函数封装，不直接弹窗、不操作路由、不写页面状态。
- `domain` 只做纯规则和数据转换，不依赖 Vue 组件实例，不发请求，不操作 DOM。
- `composables` 管理页面状态、请求流程、弹窗开关、分页、筛选、提交动作。
- `pages` 负责组织页面结构、调用 composables、连接组件和路由参数。
- `components/common` 只处理通用 UI 能力，不包含具体业务接口。
- `components/business` 可以理解业务对象，但不直接拥有整页状态。
- `stores` 存放跨页面共享状态，例如用户、主题、动态路由状态、评分缓存。

## 3. 目录与命名规范

### 3.1 页面目录

页面继续按角色和业务域组织：

```plain text
src/pages/
├── public/
│   ├── login/
│   ├── 403/
│   ├── 404/
│   └── about/
├── normal/
│   ├── home/
│   ├── submission/
│   └── scoring/
├── admin/
│   ├── user/
│   ├── project/
│   ├── project-group/
│   ├── reviewer-group/
│   ├── scoring-std/
│   ├── submission/
│   └── statistic/
└── super-admin/
    ├── menu/
    └── monitor/
```

单个复杂页面推荐结构：

```plain text
src/pages/admin/project/
├── list/
│   └── index.vue
├── edit/
│   ├── index.vue
│   └── components/
├── components/
├── composables/
├── config/
│   ├── data-table/
│   └── form-rules/
└── statistic/
```

约定：

- 路由入口页面统一使用 `index.vue`。
- 页面私有组件放当前页面的 `components/`。
- 页面私有逻辑放当前页面的 `composables/`。
- 表格列、表单规则、状态映射等配置放 `config/`。
- 跨多个页面复用的业务组件再移动到 `src/components/business/`。

### 3.2 命名

- 文件夹：`kebab-case`，如 `project-group`、`scoring-std`。
- Vue 组件：`PascalCase.vue`，如 `UserForm.vue`、`ProjectConfirm.vue`。
- 页面入口：`index.vue`。
- 组合函数：`useXxx.js` / `useXxx.ts`，如 `useUserList.js`。
- 配置文件：按用途命名，如 `projectList.js`、`userFormRules.js`。
- 普通变量/函数：`camelCase`。
- 常量：`UPPER_SNAKE_CASE`。
- 路由 name：稳定、唯一、可读，优先与 `routeName` / `menuCode` 对齐。

## 4. 路由与权限规范

### 4.1 当前标准

路由权限采用“后端单一来源 + 前端白名单渲染”：

- 后端 `/auth/routes` 返回当前用户可访问的菜单/路由树。
- 前端 `src/router/routeMap.js` 维护 `componentCode -> component` 白名单。
- 前端 `src/domain/dynamicRoutes/dynamicRouteConverter.js` 只做结构转换，不根据路径推断权限。
- 路由守卫使用 `meta.roles` 和 `meta.permissionCodes` 做二次保护。
- 菜单展示使用动态菜单树，不再维护前端静态业务菜单。

### 4.2 后端路由字段契约

后端返回的每个节点建议统一为：

```json
{
  "id": 1,
  "parentId": 0,
  "menuCode": "admin-project-list",
  "path": "/admin/project/list",
  "routeName": "adminProjectList",
  "title": "项目管理",
  "icon": "FolderOpened",
  "componentCode": "admin-project-list",
  "hidden": false,
  "order": 10,
  "roles": ["super_admin", "admin"],
  "permissionCodes": ["project:list:view"],
  "children": []
}
```

字段要求：

- `menuCode`：菜单唯一编码，稳定，不随标题变化。
- `path`：路由路径，支持顶级绝对路径和子级相对路径，但同一接口内风格应尽量统一。
- `routeName`：Vue Router name，必须全局唯一。
- `title`：页面标题和菜单展示名称。
- `icon`：Element Plus 图标名，必须能被 `elementIconMap` 识别。
- `componentCode`：前端组件白名单 key，必须存在于 `routeMap`。
- `hidden`：是否不在侧边栏展示，隐藏不等于无权限。
- `order`：同级菜单排序字段。
- `roles`：路由级角色范围。
- `permissionCodes`：按钮/操作级权限范围。

### 4.3 routeMap 规则

`src/router/routeMap.js` 是安全边界，新增页面必须同步登记：

```js
export const routeMap = {
  'admin-project-list': () => import('@/pages/admin/project/list/index.vue'),
};
```

要求：

- `componentCode` 使用 `kebab-case`，并体现角色/业务模块。
- 未登记的 `componentCode` 只能进入 404 兜底，不允许动态拼接组件路径。
- 测试路由只能在 `VITE_SHOW_TEST_ROUTES === 'true'` 时加入。
- 删除或移动页面前，必须先确认后端菜单表中不再引用该 `componentCode`。

### 4.4 权限判断规则

路由级：

- `meta.roles` 为空数组时表示不限制角色。
- `meta.roles` 非空时，用户角色必须命中。
- `meta.permissionCodes` 为空数组时表示不限制权限码。
- `meta.permissionCodes` 非空时，用户权限码必须至少命中一个。

按钮级：

- 新增、编辑、删除、启停、导出、批量操作等危险或高价值操作，后续应统一接入权限码。
- 权限码建议命名为 `domain:resource:action`，如 `project:list:view`、`project:item:update`、`user:item:disable`。
- 前端按钮隐藏只是体验优化，后端接口仍必须做权限校验。

禁止：

- 禁止根据 `path`、`menuCode` 或标题猜测角色。
- 禁止给未知路由默认扩权到 `admin`。
- 禁止在页面组件中重复写角色判断逻辑，通用判断应下沉到 `domain/auth` 或权限指令。

## 5. 布局与导航规范

### 5.1 主布局

主布局由以下部分组成：

- `src/layouts/MainLayout.vue`：整体框架、滚动容器、全局 loading、PageAgent 接入。
- `src/layouts/components/side-bar/index.vue`：动态菜单、折叠、PageAgent 入口。
- `src/layouts/components/head-bar/index.vue`：页面标题、主题切换、用户信息、登出、个人信息。
- `src/layouts/PagePanel.vue`：后台列表页标准容器。

约定：

- 业务页面不直接重写主框架。
- 管理端列表页优先使用 `PagePanel`。
- 侧边栏菜单来自动态菜单树，不从页面中硬编码。
- 顶栏标题优先来自 `route.meta.title`。
- 全局主题变量统一放在 `src/assets/main.css`。

### 5.2 后续可补齐能力

可按优先级逐步补齐：

1. 面包屑：根据动态菜单树和当前路由计算。
2. 多标签页：记录打开过的路由，支持关闭、刷新、固定首页。
3. 页面刷新：当前路由局部刷新，不整页 reload。
4. 菜单搜索：适用于菜单数量增加后的超级管理员端。
5. 异常页统一：403、404、500、网络错误页统一视觉。

## 6. 页面开发规范

### 6.1 标准列表页结构

管理端列表页推荐使用：

```vue
<template>
  <PagePanel>
    <template #header>
      <!-- StatCard / OverviewCard -->
    </template>

    <!-- SearchInput / 筛选项 / 批量操作 -->

    <template #main-table>
      <!-- el-table + DataTableColums + 操作列 -->
    </template>

    <template #footer>
      <!-- el-pagination -->
    </template>

    <template #modals>
      <!-- 新增 / 编辑 / 详情 / 确认弹窗 -->
    </template>
  </PagePanel>
</template>
```

页面职责：

- 读取路由参数。
- 调用 composables 获取页面状态和动作。
- 组织 UI 插槽。
- 将数据传给业务组件。

页面不应承担：

- 大量数据转换。
- 复杂权限判断。
- API URL 拼接。
- 重复的分页、搜索、弹窗流程。

### 6.2 复杂页面拆分

当一个页面满足任一条件时，必须拆分：

- `index.vue` 超过约 300 行。
- 同时包含列表、详情、表单、弹窗、批量操作。
- 有 3 个以上异步请求流程。
- 有多个可复用状态或计算逻辑。

拆分方式：

- UI 小块拆到 `components/`。
- 状态流程拆到 `composables/useXxx.js`。
- 表格列拆到 `config/data-table/xxx.js`。
- 表单规则拆到 `config/form-rules/xxx.js`。
- 纯函数拆到 `utils/` 或 `domain/`。

## 7. 组件规范

### 7.1 组件分层

基础通用组件：

- 位置：`src/components/common/`
- 示例：`BaseModal`、`BaseForm`、`DataTableColums`、`SearchInput`、`StatCard`。
- 特点：不依赖具体业务接口，不知道具体业务角色。

业务通用组件：

- 位置：`src/components/business/`
- 示例：用户选择弹窗、项目详情、项目组详情。
- 特点：可以理解业务字段，但仍尽量通过 props/emits 交互。

页面私有组件：

- 位置：`src/pages/**/components/`
- 特点：只服务当前页面或当前模块。

### 7.2 props / emits

约定：

- 组件使用 `props` 接收数据，不直接修改父级对象。
- 双向状态使用 `v-model` / `update:xxx`。
- 弹窗统一优先使用 `v-model:visible`。
- 表单保存成功后使用 `refresh` 或更明确的事件名通知父级刷新。
- 事件名使用动词，如 `submit`、`cancel`、`refresh`、`select`、`update:visible`。

### 7.3 弹窗

弹窗分三类：

- 确认弹窗：删除、禁用、结束项目等危险操作。
- 表单弹窗：新增、编辑。
- 详情弹窗：只读展示。

要求：

- 危险操作必须有确认文案。
- 表单弹窗关闭前如有未保存更改，后续应补充二次确认。
- 提交按钮必须有 loading / disabled 状态。
- 弹窗关闭后清理临时状态，避免下次打开残留。

## 8. API 与请求规范

### 8.1 API 文件

所有接口放在 `src/api/`，按业务模块拆分：

```plain text
src/api/
├── user.js
├── project.js
├── project-group.js
├── reviewer-group.js
├── scoring.js
├── submission.js
├── statistic.js
├── menu.js
└── monitor.js
```

约定：

- API 函数只返回 Promise，不直接处理 UI。
- 参数对象命名为 `params` 或 `data`，语义清晰。
- GET 查询使用 `{ params }`。
- POST/PUT/PATCH 请求体直接传对象。
- API 文件内保留必要 JSDoc，说明关键字段。

### 8.2 请求拦截

`src/utils/request.js` 统一负责：

- `baseURL`。
- `Authorization`。
- token refresh。
- 401 重新登录提示。
- 通用错误处理。
- 请求超时。

页面不重复处理：

- token 拼接。
- 401 跳登录。
- refresh token。
- 通用错误弹窗。

### 8.3 页面请求流程

页面请求推荐流程：

1. composable 暴露 `loading`、`data`、`queryParams`、`fetchList`。
2. 页面 `onMounted` 调用初始化。
3. 搜索、分页、筛选只修改参数并触发 `fetchList`。
4. 新增/编辑/删除成功后统一调用 `refresh`。
5. 错误信息由请求层或 composable 做最小处理，页面不堆重复 `try/catch`。

## 9. 状态管理规范

### 9.1 Pinia 使用边界

适合放入 Pinia：

- 用户登录态、用户信息、权限码。
- 主题状态。
- 动态路由准备状态、菜单树。
- 跨页面共享的评分缓存或 loading 状态。

不适合放入 Pinia：

- 单个列表页的搜索关键字。
- 单个弹窗的开关。
- 只在一个页面内使用的表单数据。
- 可通过 URL 参数恢复的临时状态。

### 9.2 localStorage

允许持久化：

- token / sid / expireTime。
- userInfo。
- 动态菜单树缓存。
- 主题设置。

要求：

- 所有 key 在对应模块集中定义。
- 登出时必须清理认证相关 key。
- 权限变化后，应刷新动态菜单树或让会话失效。

## 10. UI/UX 规范

### 10.1 后台产品风格

本系统是业务管理与评分工具，不是营销站点。界面应优先：

- 清晰。
- 稳定。
- 信息密度适中。
- 可扫描。
- 可重复操作。
- 少装饰，多反馈。

避免：

- 大面积营销式 hero。
- 过度渐变和装饰性光效。
- 卡片套卡片。
- 每个页面使用不同视觉语言。
- 图标、颜色、按钮样式随意混用。

### 10.2 布局

后台列表页推荐结构：

- 顶部概览卡片。
- 搜索筛选区。
- 主表格或主列表。
- 分页。
- 弹窗。

要求：

- 页面内容区域使用稳定宽度和间距。
- 表格操作列固定在可扫描位置。
- 批量操作必须显示“已选 N 项”。
- 移动端至少保证无横向溢出；复杂表格可允许表格内部横向滚动。
- 固定顶栏/侧栏不能遮挡内容。

### 10.3 颜色与主题

**页面负责布局，组件负责交互，主题系统负责配色。** 页面和组件按用途引用 [全局语义变量](../../src/assets/main.css)，不写死文字、背景和边框颜色，也不在局部样式中维护 `[data-theme]`、`html.dark` 或 `prefers-color-scheme` 分支。

| 用途 | 变量 |
| --- | --- |
| 页面、实色面板、卡片 | `--bg-primary`、`--surface`、`--card-bg` |
| 次级底色、悬停、边框 | `--bg-secondary`、`--bg-hover`、`--border` |
| 正文、辅助文字、禁用文字 | `--text`、`--text-secondary`、`--text-disabled` |
| 链接、悬停链接 | `--link-primary`、`--link-hover` |
| 状态标签 | `--info`、`--success`、`--warning`、`--danger` 搭配对应的 `-light` 底色 |
| 主按钮、危险按钮 | `--btn-primary`、`--danger-solid` 搭配 `--on-accent` 文字 |

- 新增配色先查现有变量。确需新增时，在 `src/assets/main.css` 的 `:root` 定义默认值，在 `html[data-theme="dark"]` 集中覆盖。Element Plus 的主题映射、加载层和挂到 `body` 的浮层也在这里维护。
- 全站复用 `src/components/common/ThemeToggle.vue`。应用入口统一调用 `initTheme(pinia)`，页面无需读写 `login_theme`、操作根节点或注册系统配色监听。
- Canvas、ECharts 等需要实际色值时，监听 `useTheme().effectiveTheme`，切换后从根节点读取最新计算样式并重绘。可参考 [统计页](../../src/pages/admin/statistic/StatisticPannel.vue)。
- 改动主题后执行 `npm run test:unit -- src/domain/__tests__/theme.test.js src/domain/__tests__/themeStyles.test.js`。在浅色和深色下检查正文、状态提示、输入焦点、加载遮罩和弹层，确认切换时已打开的页面与图表同步更新。

### 10.4 表格

表格列配置优先放在 `config/data-table/`。

要求：

- 状态字段使用 tag，并明确文案。
- 时间、分数、数量使用统一格式化函数。
- 长文本使用省略号时，应能查看完整内容。
- 操作按钮顺序保持稳定：查看、编辑、启用/停用、删除。
- 删除、停用、结束项目等操作必须确认。

### 10.5 表单

表单规则优先放在 `config/form-rules/`。

要求：

- 必填项必须有明确标识。
- 校验错误显示在字段附近。
- 提交时禁用重复点击。
- 表单默认值和接口 DTO 分离，避免直接污染原始对象。
- 编辑表单必须能处理初始数据异步加载。

## 11. 测试与质量门禁

### 11.1 必测模块

必须优先覆盖：

- `src/domain/auth/permission.js`
- `src/domain/dynamicRoutes/`
- `src/domain/menu/`
- 数据格式化、评分计算、状态转换等纯函数。
- 高风险 composables，例如批量操作、分页、动态路由刷新。

### 11.2 测试策略

- 纯函数：单元测试。
- 动态路由与权限：白盒 + 集成测试。
- 页面 composable：使用 mock API 做状态流测试。
- UI 组件：只对复杂通用组件补测试，不追求所有展示组件覆盖。

### 11.3 交付前命令

提交前建议执行：

```bash
npm run lint:check:base
npm run test:gate
npm run build
```

若改动涉及代码格式：

```bash
npm run format
```

若改动涉及依赖或构建配置，必须额外执行完整构建。

## 12. 渐进演进路线

### 12.1 第一阶段：规范收敛

目标：不大改功能，先让现有系统更一致。

- 固化本规范为主开发标准。
- 清理页面内重复的 API 流程和权限判断。
- 统一列表页结构：`PagePanel + SearchInput + DataTableColums + Pagination + Modals`。
- 统一 `routeMap` 命名和后端 `componentCode` 契约。
- 补齐动态路由、菜单树、权限判断测试。

### 12.2 第二阶段：后台体验增强

目标：向成熟后台管理系统体验靠拢。

- 增加面包屑。
- 增加多标签页。
- 增加统一异常页。
- 增加菜单搜索。
- 优化侧边栏折叠态和移动端可用性。
- 补齐按钮级权限指令。

### 12.3 第三阶段：类型与模型增强

目标：提升大型维护能力。

- 从 `domain` 层开始渐进引入 TypeScript。
- 定义 `RouteNode`、`MenuNode`、`UserInfo`、`PermissionCode`、`PageQuery` 等类型。
- API 返回 DTO 逐步类型化。
- 复杂配置如表格列、表单规则建立类型约束。

### 12.4 第四阶段：设计系统沉淀

目标：让 UI 不再靠单页发挥。

- 整理通用颜色、间距、圆角、阴影、字号 token。
- 重构 `BaseCard`、`StatCard`、`SearchInput`、`BaseModal`、`BaseForm` 的视觉一致性。
- 为管理端、评分端、超级管理员端定义页面模板。
- 建立 UI 走查清单。

## 13. 新功能开发检查清单

新增一个后台功能时，按此检查：

- [ ] 是否已有对应后端菜单节点和 `componentCode`。
- [ ] 是否已在 `src/router/routeMap.js` 登记组件映射。
- [ ] 是否明确 `roles` 和 `permissionCodes`。
- [ ] 页面是否放在正确角色目录下。
- [ ] API 是否放在 `src/api/` 对应模块。
- [ ] 页面状态是否需要 composable。
- [ ] 表格列/表单规则是否已配置化。
- [ ] 危险操作是否有确认弹窗。
- [ ] loading、empty、error 状态是否齐全。
- [ ] 是否复用全局语义变量，并按第 10.3 节检查浅色和深色下的可读性。
- [ ] 是否复用了现有 `PagePanel`、`SearchInput`、`DataTableColums`、`BaseModal` 等组件。
- [ ] 是否补充或更新了 `domain` / composable 测试。
- [ ] 是否通过 lint、test、build。

## 14. 不推荐做法

- 不要为了“更像 Vben”整体替换技术栈。
- 不要在页面里硬编码菜单。
- 不要动态 import 后端传来的任意组件路径。
- 不要在页面里散落角色判断。
- 不要把单页临时状态塞进 Pinia。
- 不要让 API 层直接弹窗或跳转。
- 不要把业务页面组件放进 `components/common`。
- 不要让表格列、表单规则散落在大模板里。
- 不要无确认执行删除、禁用、结束项目等危险操作。
- 不要只做浅色主题，忘记暗色主题可读性。

## 15. 推荐参考文件

现有代码中可作为当前规范参考的文件：

- `src/router/routeMap.js`
- `src/router/permission.js`
- `src/domain/dynamicRoutes/dynamicRouteConverter.js`
- `src/domain/auth/permission.js`
- `src/domain/menu/menuTree.js`
- `src/layouts/MainLayout.vue`
- `src/layouts/PagePanel.vue`
- `src/layouts/components/side-bar/index.vue`
- `src/layouts/components/head-bar/index.vue`
- `src/pages/admin/user/index.vue`
- `src/pages/admin/project/list/index.vue`
- `src/pages/admin/reviewer-group/composables/`
- `src/pages/admin/project/config/`
- `src/domain/__tests__/`

这份规范后续应和代码一起演进。若实际实现发生变化，以本文件同步更新为准。
