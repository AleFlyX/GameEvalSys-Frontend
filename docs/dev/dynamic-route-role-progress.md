# 动态路由权限问题处理进度

更新时间：2026-05-29

## 1. 背景

在菜单管理中新增了一个仅允许 `super_admin` 访问的路由 `/sqlDir`。  
但在前端通过 `routerTreeData` 查看 `$route.fullPath` 时，发现该路由的 `meta.roles` 被渲染成了：

```json
["super_admin", "admin"]
```

这与数据库中的角色菜单绑定结果不一致。数据库确认只有 `super_admin` 绑定了该菜单，`admin` 账户也确实无法在菜单中看到该项。

## 2. 问题现象

- `/sqlDir` 这类菜单在前端路由树中出现了错误的角色范围。
- 前端路由权限展示和真实数据库绑定不一致。
- 说明问题不在后端 `sys_role_menu` 数据，而在前端动态路由转换逻辑。

## 3. 根因分析

当前前端在 `src/domain/dynamicRoutes/dynamicRouteConverter.js` 中生成路由时，不是完全使用后端返回的权限信息，而是会根据 `path`、`menuCode` 等字段推断 `meta.roles`。

原有逻辑存在这些问题：

- 对 `/admin`、`/scoring`、`/home` 等路径做了路径级别的角色猜测。
- 未命中的路由默认回落到 `["super_admin", "admin"]`。
- 这会导致像 `/sqlDir` 这种本应只给 `super_admin` 的菜单，被错误扩成 `admin` 也可访问。

## 4. 已完成修复

### 4.1 前端修复

已调整 `convertBackendNodes()` 的角色解析策略：

- 优先读取后端返回的 `roleCodes` / `roles`
- 仅在后端没有提供角色信息时，才保留旧的路径兜底逻辑
- 去掉“未知路由默认给 `admin`”的扩权行为

### 4.2 新增回归测试

已补充测试用例，验证：

- 输入路由 `/sqlDir`
- 且 `roleCodes = ["super_admin"]`

最终生成的 `meta.roles` 只能是：

```json
["super_admin"]
```

不会再被扩展为 `["super_admin", "admin"]`。

## 5. 验证结果

已通过以下检查：

- `vitest` 相关测试通过
- `eslint` 检查通过

## 6. 接口设计问题补充

当前 `/auth/routes` 返回的数据结构只有 `permissionCodes`，没有明确的 `roles` 字段。  
这会导致前端无法可靠判断路由的角色访问范围，只能做路径推断。

### 建议的返回字段

建议后端动态路由接口补充：

- `menuCode`
- `path`
- `routeName`
- `title`
- `icon`
- `hidden`
- `componentCode`
- `permissionCodes`
- `roles`
- `children`

其中：

- `roles` 用于路由级访问控制
- `permissionCodes` 用于按钮/操作级权限控制

## 7. 后续建议

### 7.1 短期

- 后端补充 `roles` 字段
- 前端路由转换逻辑尽量只做“结构转换”，不要再做权限推断

### 7.2 中期

- 统一动态路由接口契约
- 将“角色控制”和“权限码控制”分层处理
- 清理前端中所有基于 `path` 的权限猜测逻辑

### 7.3 长期

- 路由权限完全由后端下发
- 前端只负责渲染、注入、展示，不再持有业务权限规则

## 8. 当前状态

- 问题已定位
- 前端扩权 bug 已修复
- 回归测试已补
- 接口契约问题已明确，待后端统一字段后可进一步简化前端路由处理

