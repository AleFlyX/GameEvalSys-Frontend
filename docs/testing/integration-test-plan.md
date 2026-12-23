# 集成测试方案

## 1. 概述

本文档定义 GameEvaluate-Frontend 项目的集成测试策略。集成测试的目标是验证各独立模块之间的交互是否符合预期，确保数据在模块间传递时的一致性、完整性和正确性。

## 2. 测试范围

### 2.1 被测模块

| 模块              | 子模块                                                     | 说明                                         |
| ----------------- | ---------------------------------------------------------- | -------------------------------------------- |
| **menu**          | menuConstants, menuNormalizer, menuSql, menuTree, menuView | 菜单管理 - 表单→SQL→树形操作→视图展示        |
| **dynamicRoutes** | dynamicRouteConverter, dynamicRouteState, dynamicRouteMenu | 动态路由 - 后端数据→路由记录→状态管理→持久化 |
| **auth**          | permission                                                 | 权限校验 - 角色/权限码路由级访问控制         |

### 2.2 测试层次

```
┌──────────────────────────────────────────────────┐
│                   集成测试                         │
│  ┌────────────┐  ┌────────────┐  ┌────────────┐  │
│  │ 跨子模块     │  │ 跨模块      │  │ 外部系统     │  │
│  │ 交互        │  │ 协同        │  │ 集成        │  │
│  └────────────┘  └────────────┘  └────────────┘  │
│  menu内各文件     menu+auth+      localStorage    │
│  交互测试        dynamicRoutes   持久化测试        │
└──────────────────────────────────────────────────┘
```

## 3. 集成测试场景

### 3.1 场景 1: 菜单创建端到端流程

**路径**: `menuConstants → menuNormalizer → menuSql → menuView`

**测试要点**:

- `createDefaultMenuFormModel()` 生成基准表单
- `normalizeMenuType()` 规范化菜单类型
- `buildMenuPayload()` → `buildMenuSql()` 生成 SQL
- `extractSqlText()` / `extractSqlMeta()` / `extractSavedMenuSqlMeta()` 提取后端返回值
- `buildSaveMenuSqlMetaItems()` / `buildMenuSubmitMessage()` 构造视图数据

**数据流**:

```
表单模型 → 规范化 → Payload构建 → SQL生成 → 后端响应解析 → 视图展示
```

### 3.2 场景 2: 菜单树操作完整管道

**路径**: `menuNormalizer → menuTree → menuView`

**测试要点**:

- `cloneMenuTree()` + `normalizeMenuNode()` 递归规范化整棵树
- `flattenMenus()` 扁平化 → `collectBranchExpandableIds()` 收集展开节点
- `collectDescendantIds()` 获取后代 → `applyStatusFilter()` 状态过滤
- `applyKeywordFilter()` 关键词搜索 → `buildMenuStats()` 统计
- `buildMenuDebugInfo()` 调试信息 → `buildDeleteMenuPrompt()` 删除确认

### 3.3 场景 3: 后端路由数据 → 路由记录 → 权限校验

**路径**: `dynamicRouteConverter → auth/permission`

**测试要点**:

- `convertBackendNodes()` 将后端节点转换为 vue-router RouteRecord
- 验证 path 拼接（绝对路径/类绝对路径/相对路径/:param）
- 验证 roles / permissionCodes 传递
- `canAccessRouteByRoles()` / `canAccessRouteByPermissions()` 对生成的路由进行权限判定

### 3.4 场景 4: 菜单树持久化与状态恢复

**路径**: `dynamicRouteMenu(localStorage) ↔ dynamicRouteState(vue ref)`

**测试要点**:

- `writeStoredMenuTree()` → `readStoredMenuTree()` 持久化读写
- `setDynamicMenuTree()` 同时更新内存和 localStorage
- `hydrateDynamicMenuTree()` 从 localStorage 恢复
- `clearDynamicMenuTree()` / `resetDynamicRouteState()` 清除
- 非法 JSON / null / 非数组数据的容错处理

### 3.5 场景 5: 复杂嵌套 + 权限过滤 + 树渲染联动

**路径**: `menuNormalizer → menuTree(过滤+展开+渲染) → menuView`

**测试要点**:

- 多层嵌套菜单树的 `applyStatusFilter`
- 关键词搜索后 `applyKeywordFilter`
- 搜索结果上的 `collectBranchExpandableIds` + `flattenRenderedMenus`

## 4. 执行策略

### 4.1 工具与配置

- **测试框架**: Vitest (已配置)
- **运行命令**: `npm run test:unit`
- **测试文件位置**: `src/domain/__tests__/integration/*.integration.test.js`

### 4.2 执行顺序

1. 单元测试（黑盒 + 白盒）先行通过
2. 集成测试在单元测试通过后执行
3. 所有测试应可独立运行，无相互依赖

### 4.3 质量门禁

| 指标                | 要求                  |
| ------------------- | --------------------- |
| domain 层测试覆盖率 | ≥ 90%                 |
| 所有集成测试通过    | 100%                  |
| 无 flaky 测试       | 连续 3 次运行结果一致 |

## 5. 测试桩 (Stub) 与模拟 (Mock) 策略

| 外部依赖     | 策略                             | 说明                               |
| ------------ | -------------------------------- | ---------------------------------- |
| localStorage | 直接使用 (vitest 环境下可用模拟) | 模拟浏览器 localStorage            |
| vue-router   | `RouterView` 直接引用            | 不模拟路由导航，只验证路由记录结构 |
| API 后端     | 手动构造响应对象                 | `{ data: { ... } }` 格式           |

## 6. 测试用例清单

| ID         | 场景                           | 文件                                          | 用例数 |
| ---------- | ------------------------------ | --------------------------------------------- | ------ |
| IT-MENU-01 | 创建目录菜单完整流程           | `menuModule.integration.test.js`              | 1      |
| IT-MENU-02 | 规范化树→树操作→统计→视图      | `menuModule.integration.test.js`              | 1      |
| IT-MENU-03 | 创建菜单→SQL→保存后元数据→视图 | `menuModule.integration.test.js`              | 1      |
| IT-MENU-04 | 树形过滤+展开+渲染联动         | `menuModule.integration.test.js`              | 1      |
| IT-DR-01   | 后端菜单树→路由记录→权限校验   | `dynamicRouteIntegration.integration.test.js` | 1      |
| IT-DR-02   | localStorage 持久化与状态恢复  | `dynamicRouteIntegration.integration.test.js` | 1      |
| IT-DR-03   | 复杂嵌套路径路由生成与权限     | `dynamicRouteIntegration.integration.test.js` | 1      |
| IT-DR-04   | localStorage 无效数据容错      | `dynamicRouteIntegration.integration.test.js` | 1      |
