# 业务逻辑抽离到 Domain 的落地方案

更新时间：2026-05-29

## 0. 实施进度

> 2026-05-30 进度更新：本方案已进入落地阶段，当前已完成菜单领域、权限领域、动态路由领域的核心抽离，并且相关单测和构建验证已通过。

已完成的核心迁移：

- `src/domain/menu/*`
- `src/domain/auth/permission.js`
- `src/domain/dynamicRoutes/*`
- `src/pages/super-admin/menu/composables/useMenuManagement.js`
- `src/router/index.js`
- `src/stores/modules/userStore.js`

2026-05-31 补充收口：

- 菜单页的响应提取、统计摘要、调试摘要、删除确认文案、保存成功文案继续下沉到 `src/domain/menu/menuView.js`
- `useMenuManagement` 进一步收窄为页面状态编排和 API 事件分发

验证结果：

- `eslint` 通过
- `vitest` 通过
- `vite build` 通过

## 1. 结论

当前项目**有必要**把一部分业务逻辑抽离到 `src/domain`。

原因不是“为了分层而分层”，而是当前代码里已经出现了这些典型信号：

- 同一类业务规则散落在 `pages`、`composables`、`router`、`stores` 中
- 菜单、路由、权限、SQL 生成等逻辑已经具备明显的领域边界
- 这些逻辑需要被单元测试、复用和统一契约约束
- `pages` 层已经开始承载过多“数据规范化 + 权限判断 + SQL 拼装 + 路由映射”职责

但也不是所有逻辑都该进 `domain`。

建议原则：

- `domain` 放“业务规则”和“纯转换逻辑”
- `composables` 放“页面状态编排”
- `pages/components` 放“UI 渲染和交互”
- `router/stores/api` 放“基础设施和状态入口”

---

## 2. 当前项目为什么适合抽

### 2.1 已经存在明显的领域对象

项目里已经有这些业务边界：

- 菜单管理
- 动态路由
- 权限控制
- 在线用户管理
- 项目/评分/统计相关业务

这些都不是单纯 UI，它们都有稳定的规则和数据契约。

### 2.2 现有逻辑已经有重复和膨胀迹象

以菜单管理为例，当前 `useMenuManagement.js` 里已经混入了：

- 菜单树规范化
- 角色范围处理
- 菜单类型归一化
- SQL 生成
- 后端 SQL 回包提取
- 菜单搜索/过滤/展开状态管理

这说明它已经不只是“页面 composable”，而是带有明显业务规则的模块。

### 2.3 动态路由已经形成 domain 雏形

当前项目里的 `src/domain/dynamicRoutes` 已经说明这条路是对的：

- `dynamicRouteConverter.js`
- `dynamicRouteState.js`
- `dynamicRouteMenu.js`

这套结构的价值在于：

- 规则集中
- 纯函数可测
- 页面只消费结果，不重复写转换规则

---

## 3. 建议抽离的业务域

### 3.1 菜单领域 `domain/menu`

适合抽离的内容：

- 菜单类型归一化
- 角色范围归一化
- 菜单树扁平化/层级处理
- 菜单表单 payload 组装
- SQL 生成
- 保存/更新后后端 SQL 结果标准化
- 菜单详情与列表的结构 normalize

建议输出：

- `normalizeMenuType(value)`
- `normalizeRoleCodes(value)`
- `normalizeMenuTree(nodes)`
- `buildMenuPayload(formData)`
- `buildMenuBackupSql(payload)`
- `extractMenuSqlResponse(response)`

### 3.2 动态路由领域 `domain/dynamicRoutes`

这个域已经存在，建议继续完善：

- 后端路由节点转换
- 路由状态持久化
- 菜单树与路由树分离
- `roles` / `permissionCodes` 的契约透传

建议继续保持：

- 转换器纯函数
- state 独立
- UI 不直接处理路由契约

### 3.3 权限领域 `domain/auth`

建议抽离的内容：

- `canAccessRouteByRoles`
- `canAccessRouteByPermissions`
- 当前用户权限集合 normalize
- 角色与权限码的判定规则

这样 `router/index.js` 只负责调用 domain 函数，不再堆判断逻辑。

### 3.4 复制/提示工具不必强行进 domain

像 `useClipboard` 这种更偏“通用能力”：

- 可以保留在 `composables`
- 不需要强行放进 `domain`

因为它不是业务规则，而是基础交互能力。

---

## 4. 不建议抽到 Domain 的内容

以下内容建议继续放在页面或 composables 层：

- 弹窗开关
- 表单显隐
- 列表 loading 状态
- 交互按钮点击
- 分页、搜索框、展开态
- Element Plus 组件绑定

判断标准很简单：

- 如果是“业务规则”，放 domain
- 如果是“页面状态”，放 composable
- 如果是“展示”，放组件

---

## 5. 当前项目的推荐目录结构

建议逐步收敛为：

```text
src/
  domain/
    auth/
      permissionGuard.js
      userPermission.js
    dynamicRoutes/
      dynamicRouteConverter.js
      dynamicRouteState.js
      dynamicRouteMenu.js
    menu/
      menuNormalizer.js
      menuPayload.js
      menuSqlBuilder.js
      menuTree.js
  composables/
    useClipboard.js
    useMessage.js
  pages/
    super-admin/menu/
      composables/useMenuManagement.js
      components/...
```

其中：

- `domain` 只放可复用、可测试、与 UI 解耦的规则
- `pages` 只做页面级编排

---

## 6. 适合优先迁移的逻辑

### 第一优先级：菜单领域

这是当前最值得抽的，因为它已经明显超出了页面职责。

建议先迁移：

- `normalizeMenuType`
- `normalizeRoleCodes`
- `buildMenuPayload`
- `buildMenuSql`
- `extractSqlText`
- `extractSqlMeta`

迁移目标：

- `useMenuManagement.js` 里只剩页面状态和事件处理
- 菜单 SQL 生成逻辑统一在 domain

### 第二优先级：权限领域

建议迁移：

- `canAccessRouteByRoles`
- `canAccessRouteByPermissions`
- `normalizeStringList`

迁移目标：

- `router/index.js` 只负责调用 domain 规则
- 后续如果权限策略变化，只改 domain，不改 router 守卫

### 第三优先级：路由领域继续规范化

建议继续收口：

- 路由节点转换
- `roles` / `permissionCodes` 的透传
- 后端菜单树的 normalize

---

## 7. 推荐落地顺序

### Phase 1：先抽菜单规则

目标：

- 让菜单管理页面“只负责交互”
- 菜单 payload 和 SQL 生成搬到 `domain/menu`

验收：

- 页面里不再出现 SQL 拼接细节
- 页面里不再出现菜单类型/角色范围的规则代码

### Phase 2：再抽权限规则

目标：

- 让路由守卫变薄
- 角色/权限判断集中到 `domain/auth`

验收：

- `router/index.js` 中只保留流程控制
- 权限判断单测可独立覆盖

### Phase 3：继续收口动态路由

目标：

- 后端路由节点转换规则全部纯函数化

验收：

- `convertBackendNodes` 的输入输出契约稳定
- 动态路由相关测试覆盖关键边界

---

## 8. 对当前仓库的具体建议

### 已经可以保留的

- `src/domain/dynamicRoutes/*`
- `src/composables/useClipboard.js`
- `src/composables/useMessage.js`

### 建议尽快迁移的

- `src/pages/super-admin/menu/composables/useMenuManagement.js` 中的：
  - SQL 生成
  - 菜单 payload 组装
  - 菜单类型归一化
  - 角色范围归一化

- `src/router/index.js` 中的：
  - 角色鉴权
  - 权限码鉴权

### 可后续再迁移的

- 统计、项目、评分等领域里重复的状态转换和数据规范化逻辑

---

## 9. 落地收益

如果按上面的顺序抽离，会得到这些收益：

- 页面 composable 变薄，阅读成本下降
- 业务规则集中，后续改动只改一处
- 纯逻辑可写单测，减少回归风险
- 业务契约更清晰，前后端协作更稳定

---

## 10. 风险与边界

抽离 `domain` 时要避免两种过度：

- 过度抽象，把简单 UI 状态也搬进去
- 过度碎片化，把 domain 切得太散

建议保持一个原则：

- 只要逻辑会被多个页面复用，或只要它影响权限/数据契约，就值得进 domain

---

## 11. 最终建议

当前项目**建议抽**，优先级排序如下：

1. 菜单领域
2. 权限领域
3. 动态路由领域继续规范化

如果只做一件事，先把菜单管理页面里的“数据规则 + SQL 规则”抽出去，这是最直接能降低复杂度的地方。
