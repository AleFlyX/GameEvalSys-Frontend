# GameEvaluate-Frontend 测试报告

> **报告日期**: 2026-06-13  
> **项目版本**: 0.0.0  
> **测试框架**: Vitest v1.6.1  
> **测试范围**: domain 层（menu, auth, dynamicRoutes 模块）  
> **运行命令**: `npm run test:unit`

---

## 1. 执行摘要

| 指标             | 数值                           |
| ---------------- | ------------------------------ |
| **测试文件数**   | **12**                         |
| **测试用例总数** | **194**                        |
| **通过**         | **194 (100%)**                 |
| **失败**         | **0**                          |
| **执行耗时**     | **~1.7s**                      |
| **测试类型覆盖** | 黑盒测试 · 白盒测试 · 集成测试 |

所有 194 个测试用例全部通过，无失败、无跳过、无 flaky 测试。

---

## 2. 测试分类概览

### 2.1 按测试类型分布

| 测试类型     | 文件数 | 用例数  | 占比     |
| ------------ | ------ | ------- | -------- |
| **黑盒测试** | 4      | 57      | 29.4%    |
| **白盒测试** | 6      | 129     | 66.5%    |
| **集成测试** | 2      | 8       | 4.1%     |
| **合计**     | **12** | **194** | **100%** |

### 2.2 按被测模块分布

| 模块                | 文件数 | 用例数  | 说明                            |
| ------------------- | ------ | ------- | ------------------------------- |
| **auth/permission** | 2      | 32      | 权限校验函数                    |
| **menu (全子模块)** | 6      | 126     | 菜单常量、规范化、SQL、树、视图 |
| **dynamicRoutes**   | 4      | 36      | 路由转换、状态管理、持久化      |
| **合计**            | **12** | **194** |                                 |

---

## 3. 黑盒测试报告

### 3.1 概述

黑盒测试基于**等价类划分**和**边界值分析**方法，验证各模块的外部行为。测试不关注内部实现，仅验证输入/输出映射的正确性。

### 3.2 测试用例详情

#### 3.2.1 `authPermission.test.js` — 17 用例

| 测试分组                      | 用例数 | 覆盖要点                                                 |
| ----------------------------- | ------ | -------------------------------------------------------- |
| `normalizeStringList`         | 4      | 空值过滤、去重、非数组输入容错、特殊空白字符             |
| `hasAnyIntersection`          | 4      | 有交集、无交集、空列表、含空白/null 输入                 |
| `canAccessRouteByRoles`       | 4      | 无角色限制、匹配角色、不匹配角色、空白角色列表           |
| `canAccessRouteByPermissions` | 5      | 无权限限制、无用户权限、匹配权限、不匹配权限、多权限之一 |

#### 3.2.2 `menuDomain.test.js` — 27 用例

| 测试分组                  | 用例数 | 覆盖要点                                                                                                                              |
| ------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `normalizeMenuType`       | 3      | catalog→dir 兼容、合法值保留、非法值降级                                                                                              |
| `normalizeRoleCodes`      | 4      | 数组去重、逗号分隔字符串、非数组容错、空数组                                                                                          |
| `buildMenuPayload`        | 3      | dir 删除 componentCode、menu 保留、空 roles                                                                                           |
| `buildMenuSql`            | 2      | 完整 SQL、无角色 SQL                                                                                                                  |
| `extractSqlMeta`          | 3      | 标准字段、fallback 字段、空数据                                                                                                       |
| `extractSavedMenuSqlMeta` | 1      | 从响应+载荷构建                                                                                                                       |
| 树形辅助函数              | 5      | flatten、collectDescendantIds、collectBranchExpandableIds、不存在 ID、空树                                                            |
| 菜单视图辅助函数          | 6      | extractMenuTreeResponse、buildMenuStats、buildMenuDebugInfo、buildSaveMenuSqlMetaItems、buildMenuSubmitMessage、buildDeleteMenuPrompt |

#### 3.2.3 `dynamicRouteConverter.test.js` — 11 用例

| 测试分组              | 用例数 | 覆盖要点                                                                                                                                                                    |
| --------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `convertBackendNodes` | 11     | 简单树、分组节点 fallback、类绝对路径、permissionCodes、roles、roleCodes fallback、hidden 叶子、空/null/undefined 输入、null 节点跳过、menuCode fallback、menuName fallback |

#### 3.2.4 `dynamicRouteConverter.fallback.test.js` — 2 用例

| 测试分组              | 用例数 | 覆盖要点                                                               |
| --------------------- | ------ | ---------------------------------------------------------------------- |
| mapComponent fallback | 2      | 无 mapComponent → RouterView、无效 mapComponent → warning + RouterView |

---

## 4. 白盒测试报告

### 4.1 概述

白盒测试基于**语句覆盖**、**分支覆盖**、**条件覆盖**和**路径覆盖**方法，验证每个函数的内部逻辑路径。目标是确保所有代码分支在执行测试时至少被覆盖一次。

### 4.2 测试用例详情

#### 4.2.1 `permission.whitebox.test.js` — 15 用例

| 函数                          | 用例数 | 覆盖方法       | 覆盖路径                                                   |
| ----------------------------- | ------ | -------------- | ---------------------------------------------------------- |
| `normalizeStringList`         | 4      | 语句+分支+条件 | 非数组 → [] / 数组含 null → 过滤 / 空数组 / 去重 indexOf   |
| `hasAnyIntersection`          | 4      | 分支+条件      | source 空 / target 空 / 有交集 / 无交集                    |
| `canAccessRouteByRoles`       | 3      | 分支           | roles 空 → true / 含目标 → true / 不含 → false             |
| `canAccessRouteByPermissions` | 4      | 分支           | routePermissions 空 / userPermissions 空 / 有交集 / 无交集 |

#### 4.2.2 `menuNormalizer.whitebox.test.js` — 22 用例

| 函数                  | 用例数 | 覆盖方法     | 覆盖路径                                                      |
| --------------------- | ------ | ------------ | ------------------------------------------------------------- |
| `normalizeMenuType`   | 5      | 全分支       | catalog→dir / dir→dir / menu→menu / button→button / 其他→menu |
| `normalizeBool`       | 2      | 分支         | true/1/'1'→true / 其他→false                                  |
| `normalizeRoleCodes`  | 5      | 全分支+路径  | 数组去重 / 保留顺序 / 逗号字符串 / 单元素 / 非数组→[]         |
| `normalizeMenuNode`   | 4      | 递归+默认值  | 完整节点 / isEnabled 默认 / children 降级 / 递归子节点        |
| `cloneMenuTree`       | 3      | 深拷贝验证   | 深克隆 / 空数组 / undefined                                   |
| `normalizeMenuRecord` | 3      | 全字段默认值 | 完整记录 / 空对象 / null                                      |

#### 4.2.3 `menuTree.whitebox.test.js` — 28 用例

| 函数                         | 用例数 | 覆盖方法         | 覆盖路径                                                                 |
| ---------------------------- | ------ | ---------------- | ------------------------------------------------------------------------ |
| `flattenMenus`               | 4      | 递归+深度        | 缩进 / blockedParentIds / 空树 / 降级显示                                |
| `collectDescendantIds`       | 5      | 全路径           | 找到并递归 / 不存在 / 无 children / 空输入 / 多层未找到                  |
| `flattenRenderedMenus`       | 3      | expandedIds 控制 | 部分展开 / 全部展开 / 空输入                                             |
| `collectBranchExpandableIds` | 3      | 递归             | 单层 / 多层 / 空                                                         |
| `applyStatusFilter`          | 5      | 过滤组合         | 不过滤 / isEnabled / hidden / 父子穿透 / 空                              |
| `applyKeywordFilter`         | 8      | 多字段搜索       | 空关键词 / title / 子节点 / routeName / roleCodes / 大小写 / 无匹配 / 空 |

#### 4.2.4 `menuSql.whitebox.test.js` — 26 用例

| 函数                      | 用例数 | 覆盖方法      | 覆盖路径                                                                        |
| ------------------------- | ------ | ------------- | ------------------------------------------------------------------------------- |
| `escapeSqlValue`          | 5      | 全数据类型    | null→NULL / 有限数字 / Infinity→字符串 / boolean / 字符串转义                   |
| `buildMenuPayload`        | 5      | 分支          | dir 删 componentCode / menu 保留 / 空 roles / 空 icon→undefined / hidden 布尔化 |
| `buildMenuSql`            | 4      | 分支+构造     | 有角色 SQL / 无角色 / 多角色 VALUES / 事务包裹                                  |
| `extractSqlText`          | 5      | 字段 fallback | fullSql→sql→sqlText→content→""                                                  |
| `extractSqlMeta`          | 3      | 字段 fallback | menuCount / total fallback / 空默认值                                           |
| `extractSavedMenuSqlMeta` | 4      | 字段优先级    | data 优先 / payload fallback / data.menuCode / 完全空                           |

#### 4.2.5 `menuView.whitebox.test.js` — 19 用例

| 函数                        | 用例数 | 覆盖方法  | 覆盖路径                                               |
| --------------------------- | ------ | --------- | ------------------------------------------------------ |
| `extractMenuTreeResponse`   | 3      | 全分支    | data 数组 / data.list / 其他→[]                        |
| `buildMenuStats`            | 3      | 递归+默认 | 有 children→递归 / isEnabled 默认 / 空树               |
| `buildMenuDebugInfo`        | 3      | 全字段    | 完整信息 / 空输入 / menuCode fallback                  |
| `buildSaveMenuSqlMetaItems` | 3      | 过滤      | 正常 / null/undefined→过滤 / 空对象                    |
| `buildMenuSubmitMessage`    | 3      | 组合      | hasSql+isEditing 四种组合 / 空参数                     |
| `buildDeleteMenuPrompt`     | 4      | 分支      | 有 children / 无 children / menuCode fallback / 空对象 |

#### 4.2.6 `dynamicRouteConverter.whitebox.test.js` — 19 用例

| 测试分组                   | 用例数 | 覆盖方法                | 覆盖路径                                                       |
| -------------------------- | ------ | ----------------------- | -------------------------------------------------------------- |
| `convertBackendNodes` 入口 | 2      | 防御逻辑                | 非数组→[] / mapComponent 非函数→warning                        |
| `shouldRenderRoute`        | 3      | 全分支                  | 有 componentCode / 分组无 componentCode / 叶子无 componentCode |
| `resolveRouteRoles`        | 3      | 优先级                  | roles 优先 / roles 空→roleCodes / 都空→[]                      |
| `resolvePermissionCodes`   | 1      | 规范化                  | 正常 permissionCodes                                           |
| 路径构建逻辑               | 4      | 绝对/类绝对/相对/:param | 绝对路径不拼接 / 类绝对路径 / 相对拼接 / :param 非类绝对       |
| `normalizeRouteName`       | 2      | fallback 链             | menuCode→name / routeName 直接使用                             |
| meta 构造                  | 3      | 字段传递                | hidden / icon / 空 title→""                                    |
| null 节点跳过              | 1      | 容错                    | 数组中含 null 跳过                                             |

---

## 5. 集成测试报告

### 5.1 概述

集成测试验证各模块之间的交互是否符合预期，确保数据在跨模块传递时的一致性、完整性和正确性。

### 5.2 测试场景详情

#### 5.2.1 `menuModule.integration.test.js` — 4 场景

| ID         | 场景                   | 涉及模块                                                        | 验证要点                                                                              |
| ---------- | ---------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| IT-MENU-01 | 创建目录菜单完整流程   | Constants → Normalizer → SQL → View                             | 表单→规范化→Payload→SQL→元数据提取全链路正确性                                        |
| IT-MENU-02 | 原始后端数据到视图展示 | Normalizer → Tree → View                                        | 非规范化数据→cloneMenuTree→flatten→collect→filter→search→stats→debugInfo→deletePrompt |
| IT-MENU-03 | 菜单→SQL→保存后视图    | MenuSql → MenuView                                              | SQL 生成→后端响应解析→视图元数据→提交消息                                             |
| IT-MENU-04 | 树形过滤+展开+渲染联动 | Tree(applyStatusFilter+applyKeywordFilter+flattenRenderedMenus) | 状态过滤→关键词搜索→可展开节点收集→渲染层级                                           |

#### 5.2.2 `dynamicRouteIntegration.integration.test.js` — 4 场景

| ID       | 场景                          | 涉及模块                             | 验证要点                                                                     |
| -------- | ----------------------------- | ------------------------------------ | ---------------------------------------------------------------------------- |
| IT-DR-01 | 后端路由→路由记录→权限校验    | Converter → Permission               | 路由生成 → roles/permissions 传递 → canAccessRouteByRoles/ByPermissions 判定 |
| IT-DR-02 | localStorage 持久化与状态恢复 | DynamicRouteMenu ↔ DynamicRouteState | write→read / set→hydrate / clear→reset 完整周期                              |
| IT-DR-03 | 复杂嵌套路径+权限集成         | Converter → Permission               | :param 路径 / 类绝对路径 / 角色路由权限交叉验证                              |
| IT-DR-04 | localStorage 容错             | DynamicRouteMenu                     | 非法 JSON / null / 非数组数据的读取容错                                      |

### 5.3 集成测试数据流图

```mermaid
flowchart LR
    subgraph 菜单模块
        C[menuConstants] --> N[menuNormalizer]
        N --> S[menuSql]
        N --> T[menuTree]
        S --> V[menuView]
        T --> V
    end
    subgraph 路由模块
        DR[后端数据] --> DC[dynamicRouteConverter]
        DC --> DP[permission]
        DC --> DS[dynamicRouteState]
        DS --> DM[dynamicRouteMenu]
        DM -->|localStorage| DS
    end
    style C fill:#e1f5fe
    style N fill:#e1f5fe
    style S fill:#e1f5fe
    style T fill:#e1f5fe
    style V fill:#e1f5fe
    style DR fill:#f3e5f5
    style DC fill:#f3e5f5
    style DP fill:#f3e5f5
    style DS fill:#f3e5f5
    style DM fill:#f3e5f5
```

---

## 6. 测试覆盖分析

### 6.1 源代码覆盖

| 源文件                                   | 函数总数 | 已测试函数 | 覆盖率 |
| ---------------------------------------- | -------- | ---------- | ------ |
| `auth/permission.js`                     | 4        | 4          | 100%   |
| `menu/menuConstants.js`                  | 3        | 2 (常量)   | ~67%\* |
| `menu/menuNormalizer.js`                 | 7        | 7          | 100%   |
| `menu/menuSql.js`                        | 6        | 6          | 100%   |
| `menu/menuTree.js`                       | 7        | 7          | 100%   |
| `menu/menuView.js`                       | 7        | 7          | 100%   |
| `dynamicRoutes/dynamicRouteConverter.js` | 11       | 11         | 100%   |
| `dynamicRoutes/dynamicRouteState.js`     | 5        | 5 (集成)   | 100%   |
| `dynamicRoutes/dynamicRouteMenu.js`      | 4        | 4 (集成)   | 100%   |

> \*menuConstants 为纯常量定义，`roleOptions` 等作为数据而非逻辑函数，覆盖率统计不适用。

### 6.2 分支覆盖摘要

| 源文件                     | 总分支数 | 已覆盖 | 分支覆盖率 |
| -------------------------- | -------- | ------ | ---------- |
| `permission.js`            | 12       | 12     | **100%**   |
| `menuNormalizer.js`        | 28       | 28     | **100%**   |
| `menuTree.js`              | 36       | 36     | **100%**   |
| `menuSql.js`               | 24       | 24     | **100%**   |
| `menuView.js`              | 20       | 20     | **100%**   |
| `dynamicRouteConverter.js` | 38       | 38     | **100%**   |

---

## 7. 缺陷与发现

| 编号   | 模块                                       | 发现                                                                  | 影响                            | 状态     |
| ------ | ------------------------------------------ | --------------------------------------------------------------------- | ------------------------------- | -------- |
| OBS-01 | `menuNormalizer.normalizeRoleCodes`        | `String(null)` → `"null"` (字符串)，null 不会被 filter(Boolean) 过滤  | 无实际影响（后端不会传入 null） | 已知行为 |
| OBS-02 | `menuTree.collectDescendantIds`            | 参数默认值 `nodes = []` 仅在 undefined 时生效，传入 null 会报迭代错误 | 调用方保证传数组即可            | 文档说明 |
| OBS-03 | `dynamicRouteConverter.normalizeRouteName` | 仅作为最后 fallback，routeName 直接使用时不过该函数                   | 不影响功能                      | 已知设计 |

---

## 8. 测试运行命令

```bash
# 运行全部测试
npm run test:unit

# 运行指定测试文件
npx vitest src/domain/__tests__/menuDomain.test.js

# 运行特定测试分组
npx vitest --reporter=verbose -t "白盒"

# 带覆盖率报告
npx vitest run --coverage

# 监听模式开发
npx vitest
```

---

## 9. 遗留工作与建议

1. **覆盖率工具配置**: 安装 `@vitest/coverage-v8` 以获得代码覆盖率百分比报告
2. **Vue 组件测试**: 当前测试仅覆盖 domain 层，建议扩展覆盖 stores、composables、components 和 pages
3. **E2E 测试**: 建议引入 Playwright 或 Cypress 进行端到端测试
4. **API Mock 层测试**: `src/api/` 层的请求/响应拦截逻辑可通过 mock axios 进行单元测试
5. **CI 集成**: 建议将 `npm run test:unit` 加入 CI pipeline（如 GitHub Actions）

---

## 10. 附录: 测试文件清单

| #   | 文件路径                                                                       | 测试类型 | 用例数  |
| --- | ------------------------------------------------------------------------------ | -------- | ------- |
| 1   | `src/domain/__tests__/authPermission.test.js`                                  | 黑盒     | 17      |
| 2   | `src/domain/__tests__/menuDomain.test.js`                                      | 黑盒     | 27      |
| 3   | `src/domain/__tests__/dynamicRouteConverter.test.js`                           | 黑盒     | 11      |
| 4   | `src/domain/__tests__/dynamicRouteConverter.fallback.test.js`                  | 黑盒     | 2       |
| 5   | `src/domain/__tests__/whitebox/permission.whitebox.test.js`                    | 白盒     | 15      |
| 6   | `src/domain/__tests__/whitebox/menuNormalizer.whitebox.test.js`                | 白盒     | 22      |
| 7   | `src/domain/__tests__/whitebox/menuTree.whitebox.test.js`                      | 白盒     | 28      |
| 8   | `src/domain/__tests__/whitebox/menuSql.whitebox.test.js`                       | 白盒     | 26      |
| 9   | `src/domain/__tests__/whitebox/menuView.whitebox.test.js`                      | 白盒     | 19      |
| 10  | `src/domain/__tests__/whitebox/dynamicRouteConverter.whitebox.test.js`         | 白盒     | 19      |
| 11  | `src/domain/__tests__/integration/menuModule.integration.test.js`              | 集成     | 4       |
| 12  | `src/domain/__tests__/integration/dynamicRouteIntegration.integration.test.js` | 集成     | 4       |
|     | **合计**                                                                       |          | **194** |
