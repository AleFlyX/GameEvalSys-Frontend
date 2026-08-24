/**
 * 集成测试 - 菜单模块
 *
 * 测试菜单模块各子模块之间的交互：
 * 1. menuConstants → menuNormalizer → menuSql: 从表单模型到SQL的完整流程
 * 2. menuNormalizer → menuTree: 规范化后的树形操作
 * 3. menuTree → menuView: 树形数据到视图展示
 * 4. menuSql → menuView: SQL元数据到视图展示
 */
import { describe, expect, it } from 'vitest';
import { createDefaultMenuFormModel } from '../../menu/menuConstants';
import {
  cloneMenuTree,
  normalizeMenuType,
} from '../../menu/menuNormalizer';
import { buildMenuPayload, buildMenuSql, extractSavedMenuSqlMeta, extractSqlMeta, extractSqlText } from '../../menu/menuSql';
import {
  applyKeywordFilter,
  applyStatusFilter,
  collectBranchExpandableIds,
  collectDescendantIds,
  flattenMenus,
  flattenRenderedMenus,
} from '../../menu/menuTree';
import {
  buildDeleteMenuPrompt,
  buildMenuDebugInfo,
  buildMenuStats,
  buildMenuSubmitMessage,
  buildSaveMenuSqlMetaItems,
} from '../../menu/menuView';

describe('[集成] 菜单模块 - 跨子模块交互', () => {
  /* ==================== 场景1: 创建目录菜单的完整流程 ==================== */
  it('场景1: 创建目录菜单 - 表单→规范化→SQL→元数据', () => {
    // Step 1: 从常量模型创建表单数据
    const formData = {
      ...createDefaultMenuFormModel(),
      menuCode: 'system-mgmt',
      menuType: 'dir',
      title: '系统管理',
      path: '/system',
      routeName: 'systemMgmt',
      icon: 'el-icon-setting',
      sortNum: 1,
      isEnabled: true,
      roleCodes: ['super_admin', 'admin'],
    };

    // Step 2: 规范化
    const normalizedType = normalizeMenuType(formData.menuType);
    expect(normalizedType).toBe('dir');

    // Step 3: 构建 Payload
    const payload = buildMenuPayload(formData, normalizeMenuType);
    expect(payload.menuType).toBe('dir');
    expect(payload.componentCode).toBeUndefined(); // dir 类型删除 componentCode
    expect(payload.menuCode).toBe('system-mgmt');

    // Step 4: 构建 SQL
    const sql = buildMenuSql(formData, normalizeMenuType);
    expect(sql.fullSql).toContain('INSERT INTO `sys_menu`');
    expect(sql.fullSql).toContain("'system-mgmt'");
    expect(sql.fullSql).toContain('INSERT INTO `sys_role_menu`');
    expect(sql.fullSql).toContain("'super_admin'");
    expect(sql.fullSql).toContain("'admin'");

    // Step 5: 提取 SQL 文本
    const extractedText = extractSqlText({ data: { fullSql: sql.fullSql } });
    expect(extractedText).toBe(sql.fullSql);

    // Step 6: 提取 SQL 元数据（模拟后端返回）
    const meta = extractSavedMenuSqlMeta(
      { data: { id: 100, menuCode: 'system-mgmt' } },
      payload,
    );
    expect(meta.menuId).toBe(100);
    expect(meta.menuCode).toBe('system-mgmt');
  });

  /* ==================== 场景2: 规范化树 → 树操作 → 统计 → 视图 ==================== */
  it('场景2: 从原始后端数据到视图展示的完整管道', () => {
    // Step 1: 模拟原始后端数据（非规范化）
    const rawTree = [
      {
        id: 1,
        menuCode: 'dashboard',
        menuType: 'catalog', // 旧格式
        title: '仪表盘',
        hidden: 0,
        isEnabled: 1,
        roleCodes: 'admin, super_admin', // 逗号分隔字符串
        children: [
          {
            id: 2,
            menuCode: 'overview',
            menuType: 'menu',
            title: '概览',
            hidden: false,
            isEnabled: true,
            roleCodes: ['admin'],
            children: [],
          },
        ],
      },
    ];

    // Step 2: 规范化（normalizeMenuNode 递归处理整棵树）
    const normalized = cloneMenuTree(rawTree);
    expect(normalized[0].menuType).toBe('dir'); // catalog → dir
    expect(normalized[0].hidden).toBe(false); // 0 → false
    expect(normalized[0].roleCodes).toEqual(['admin', 'super_admin']); // 字符串→数组
    expect(normalized[0].children[0].menuType).toBe('menu');

    // Step 3: 扁平化
    const flat = flattenMenus(normalized);
    expect(flat).toHaveLength(2);

    // Step 4: 收集可展开节点
    const expandable = collectBranchExpandableIds(normalized);
    expect(expandable).toEqual([1]);

    // Step 5: 获取后代 ID
    const descendants = collectDescendantIds(normalized, 1);
    expect(descendants).toEqual([2]);

    // Step 6: 应用状态过滤（只显示启用的）
    const filtered = applyStatusFilter(normalized, { isEnabled: true, hidden: '' });
    expect(filtered[0].children).toHaveLength(1);
    expect(filtered[0].children[0].id).toBe(2);

    // Step 7: 关键词搜索
    const searched = applyKeywordFilter(normalized, '概览');
    expect(searched).toHaveLength(1);
    expect(searched[0].children).toHaveLength(1);
    expect(searched[0].children[0].title).toBe('概览');

    // Step 8: 统计
    const stats = buildMenuStats(normalized);
    expect(stats.total).toBe(2);
    expect(stats.enabled).toBe(2);
    expect(stats.leaf).toBe(1);

    // Step 9: 调试信息
    const debugInfo = buildMenuDebugInfo({
      menuTree: normalized,
      visibleMenus: normalized,
      renderedMenus: flat,
      expandedMenuIds: new Set(expandable),
    });
    expect(debugInfo.rootCount).toBe(1);
    expect(debugInfo.visibleCount).toBe(2);
    expect(debugInfo.renderedCount).toBe(2);

    // Step 10: 删除提示
    const deletePrompt = buildDeleteMenuPrompt(normalized[0]);
    expect(deletePrompt.hasChildren).toBe(true);
    expect(deletePrompt.content).toContain('子菜单也会一并删除');
  });

  /* ==================== 场景3: 创建菜单 → SQL → 保存后元数据展示 ==================== */
  it('场景3: 创建菜单表单→SQL→保存后元数据→视图', () => {
    const formData = {
      ...createDefaultMenuFormModel(),
      menuCode: 'user-mgmt',
      menuType: 'menu',
      title: '用户管理',
      path: '/system/users',
      routeName: 'userMgmt',
      componentCode: 'admin-user-mgmt',
      icon: 'el-icon-user',
      sortNum: 2,
      isEnabled: true,
      roleCodes: ['super_admin'],
    };

    // 规范化
    const normalizedType = normalizeMenuType(formData.menuType);
    expect(normalizedType).toBe('menu');

    // 构建 payload
    const payload = buildMenuPayload(formData, normalizeMenuType);
    expect(payload.menuType).toBe('menu');
    expect(payload.componentCode).toBe('admin-user-mgmt');
    expect(payload.roleCodes).toEqual(['super_admin']);

    // 构建 SQL
    const sql = buildMenuSql(formData, normalizeMenuType);
    expect(sql.fullSql).toContain("'user-mgmt'");

    // 模拟后端返回保存结果
    const saveResponse = { data: { id: 101, menuCode: 'user-mgmt', generatedAt: '2026-06-13T10:00:00Z' } };
    const sqlMeta = extractSqlMeta(saveResponse);
    expect(sqlMeta.menuCount).toBe(0); // 没有 menuCount/total 字段
    expect(sqlMeta.generatedAt).toBe('2026-06-13T10:00:00Z');

    const savedMeta = extractSavedMenuSqlMeta(saveResponse, payload);
    expect(savedMeta.menuId).toBe(101);
    expect(savedMeta.menuCode).toBe('user-mgmt');

    // 视图展示
    const viewItems = buildSaveMenuSqlMetaItems(savedMeta);
    expect(viewItems).toEqual([
      { label: '菜单ID', value: 101 },
      { label: '菜单编码', value: 'user-mgmt' },
    ]);

    const message = buildMenuSubmitMessage({ isEditing: false, hasSql: true });
    expect(message).toBe('菜单已创建，后端已返回标准 SQL');
  });

  /* ==================== 场景4: 菜单树状态持久化与恢复 ==================== */
  it('场景4: 树形过滤+展开+渲染的联动', () => {
    const tree = [
      {
        id: 1, title: '系统管理', isEnabled: true, hidden: false,
        children: [
          {
            id: 2, title: '用户管理', isEnabled: true, hidden: false,
            children: [
              { id: 3, title: '添加用户', isEnabled: false, hidden: false, children: [] },
              { id: 4, title: '用户列表', isEnabled: true, hidden: true, children: [] },
            ],
          },
          { id: 5, title: '角色管理', isEnabled: true, hidden: false, children: [] },
        ],
      },
    ];

    // 应用状态过滤：只显示启用且不隐藏的
    const statusFiltered = applyStatusFilter(tree, { isEnabled: true, hidden: false });
    // 父节点"系统管理"匹配 → 包含; 子节点"用户管理"(isEnabled=true,hidden=false)也匹配(但其子节点不匹配);
    // "角色管理"(isEnabled=true,hidden=false)也匹配
    expect(statusFiltered[0].children).toHaveLength(2);
    expect(statusFiltered[0].children[0].id).toBe(2); // 用户管理（自身匹配，子节点被过滤掉）
    expect(statusFiltered[0].children[1].id).toBe(5); // 角色管理

    // 关键词搜索 '用户' (父节点"系统管理"不匹配, 但子节点"用户管理"匹配)
    const searched = applyKeywordFilter(tree, '用户');
    expect(searched).toHaveLength(1);
    // 父节点自身不匹配, 但子节点匹配 → 父节点保留, 子节点为匹配的节点
    expect(searched[0].children).toHaveLength(1);
    expect(searched[0].children[0].id).toBe(2); // 用户管理

    // flattenRenderedMenus: 展开所有可展开节点
    // 注: applyKeywordFilter 对匹配的节点保留原始 children, 所以 id=2 的 children 仍是原始[id=3, id=4]
    const expandableIds = new Set(collectBranchExpandableIds(searched));
    const rendered = flattenRenderedMenus(searched, expandableIds);
    expect(rendered).toHaveLength(4); // 系统管理 + 用户管理 + 添加用户 + 用户列表
    expect(rendered[0].depth).toBe(0); // 系统管理
    expect(rendered[1].depth).toBe(1); // 用户管理
    expect(rendered[2].depth).toBe(2); // 添加用户
    expect(rendered[3].depth).toBe(2); // 用户列表
  });
});
