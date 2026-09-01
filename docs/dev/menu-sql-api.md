# 菜单 SQL 接口设计

本文档用于约定菜单管理页的 SQL 生成与查询接口，方便前端展示、复制和后端落库备份。

## 1. 保存菜单并返回标准 SQL

### `POST /api/v1/admin/menus`

创建菜单时，后端在完成 `sys_menu` 和 `sys_role_menu` 写入后，返回本次保存对应的标准 SQL。

#### 请求体

```json
{
  "parentId": 0,
  "menuCode": "admin-menu",
  "menuType": "menu",
  "title": "菜单管理",
  "path": "/admin/menu",
  "routeName": "adminMenu",
  "icon": "Grid",
  "hidden": false,
  "componentCode": "admin-menu-list",
  "sortNum": 10,
  "isEnabled": true,
  "roleCodes": ["admin", "super_admin"]
}
```

#### 响应体

```json
{
  "code": 0,
  "message": "success",
  "data": {
    "id": 123,
    "sql": "INSERT INTO `sys_menu` ...",
    "fullSql": "START TRANSACTION; ... COMMIT;"
  }
}
```

### `PUT /api/v1/admin/menus/{id}`

更新菜单时，后端同样返回本次更新对应的标准 SQL。

#### 响应体

```json
{
  "code": 0,
  "message": "success",
  "data": {
    "id": 123,
    "sql": "UPDATE ...",
    "fullSql": "START TRANSACTION; ... COMMIT;"
  }
}
```

## 2. 查询全部菜单 SQL

### `GET /api/v1/admin/menus/sql`

用于菜单管理页搜索栏中的“查看全部 SQL”按钮。

#### 响应体

```json
{
  "code": 0,
  "message": "success",
  "data": {
    "menuCount": 18,
    "generatedAt": "2026-05-29 16:30:00",
    "sql": "START TRANSACTION; ... COMMIT;"
  }
}
```

## 3. 前端约定

前端会优先读取以下字段作为 SQL 文本：

1. `data.fullSql`
2. `data.sql`
3. `data.sqlText`
4. `data.content`

如果后端只返回单条 SQL，前端会直接展示单条 SQL。

## 4. 菜单类型约定

前端统一使用：

- `dir`
- `menu`
- `button`

其中目录类型对应后端表中 `menu_type = 'dir'`。
