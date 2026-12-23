import { describe, expect, it } from 'vitest';

import { createDefaultMenuFormModel } from '../menu/menuConstants';
import { normalizeMenuType, normalizeRoleCodes } from '../menu/menuNormalizer';
import { buildMenuPayload, buildMenuSql, extractSqlText, extractSqlMeta, extractSavedMenuSqlMeta } from '../menu/menuSql';
import { collectBranchExpandableIds, collectDescendantIds, flattenMenus } from '../menu/menuTree';
import {
  buildDeleteMenuPrompt,
  buildMenuDebugInfo,
  buildMenuStats,
  buildMenuSubmitMessage,
  buildSaveMenuSqlMetaItems,
  extractMenuTreeResponse,
} from '../menu/menuView';

describe('menu domain - 黑盒测试', () => {
  /* ==================== normalizeMenuType / normalizeRoleCodes ==================== */
  describe('normalizeMenuType', () => {
    it('catalog 应转为 dir', () => {
      expect(normalizeMenuType('catalog')).toBe('dir');
    });
    it('合法值保持不变', () => {
      expect(normalizeMenuType('dir')).toBe('dir');
      expect(normalizeMenuType('menu')).toBe('menu');
      expect(normalizeMenuType('button')).toBe('button');
    });
    it('非法值降级为 menu', () => {
      expect(normalizeMenuType('invalid')).toBe('menu');
      expect(normalizeMenuType('')).toBe('menu');
      expect(normalizeMenuType(null)).toBe('menu');
      expect(normalizeMenuType(undefined)).toBe('menu');
    });
  });

  describe('normalizeRoleCodes', () => {
    it('数组去重并过滤空白', () => {
      // 注意: String(null) → 'null' (非空字符串), 所以 null 不会被过滤
      expect(normalizeRoleCodes(['admin', ' admin ', '', null])).toEqual(['admin', 'null']);
    });
    it('逗号分隔字符串', () => {
      expect(normalizeRoleCodes('admin, user, admin')).toEqual(['admin', 'user']);
    });
    it('非数组/字符串返回空数组', () => {
      expect(normalizeRoleCodes(null)).toEqual([]);
      expect(normalizeRoleCodes(undefined)).toEqual([]);
      expect(normalizeRoleCodes(123)).toEqual([]);
    });
    it('空数组返回空数组', () => {
      expect(normalizeRoleCodes([])).toEqual([]);
    });
  });

  /* ==================== buildMenuPayload / buildMenuSql ==================== */
  describe('buildMenuPayload', () => {
    it('构建目录类型载荷，componentCode 应被删除', () => {
      const formData = {
        ...createDefaultMenuFormModel(),
        menuCode: 'sqlDir', menuType: 'dir', title: '测试', path: '/sqlDir',
        routeName: 'sqlDir', componentCode: 'some-comp', roleCodes: ['super_admin'],
      };
      const payload = buildMenuPayload(formData, normalizeMenuType);
      expect(payload.menuType).toBe('dir');
      expect(payload.componentCode).toBeUndefined();
      expect(payload.menuCode).toBe('sqlDir');
      expect(payload.roleCodes).toEqual(['super_admin']);
    });

    it('构建菜单类型载荷保留 componentCode', () => {
      const formData = {
        ...createDefaultMenuFormModel(),
        menuCode: 'myMenu', menuType: 'menu', title: '菜单', path: '/menu',
        routeName: 'myMenu', componentCode: 'normal-page', roleCodes: [],
      };
      const payload = buildMenuPayload(formData, normalizeMenuType);
      expect(payload.menuType).toBe('menu');
      expect(payload.componentCode).toBe('normal-page');
    });

    it('空 roleCodes 保留为空的数组', () => {
      const payload = buildMenuPayload({ ...createDefaultMenuFormModel(), roleCodes: [] }, normalizeMenuType);
      expect(payload.roleCodes).toEqual([]);
    });
  });

  describe('buildMenuSql', () => {
    it('生成完整 SQL', () => {
      const formData = {
        ...createDefaultMenuFormModel(),
        menuCode: 'sqlDir', menuType: 'dir', title: '测试sqlDir',
        path: '/sqlDir', routeName: 'sqlDir', roleCodes: ['super_admin'],
      };
      const sql = buildMenuSql(formData, normalizeMenuType);
      expect(sql.fullSql).toContain('INSERT INTO `sys_menu`');
      expect(sql.fullSql).toContain('INSERT INTO `sys_role_menu`');
      expect(sql.fullSql).toContain('START TRANSACTION');
      expect(sql.fullSql).toContain('COMMIT');
      expect(extractSqlText({ data: { fullSql: sql.fullSql } })).toBe(sql.fullSql);
    });

    it('无角色时不生成 role_menu SQL', () => {
      const formData = { ...createDefaultMenuFormModel(), menuCode: 'noRole', menuType: 'menu', title: 'No Role' };
      const sql = buildMenuSql(formData, normalizeMenuType);
      expect(sql.fullSql).toContain('INSERT INTO `sys_menu`');
      expect(sql.fullSql).not.toContain('sys_role_menu');
    });
  });

  /* ==================== extractSqlMeta ==================== */
  describe('extractSqlMeta', () => {
    it('从响应中提取 SQL 元数据', () => {
      expect(extractSqlMeta({ data: { menuCount: 3, generatedAt: '2026-01-01' } })).toEqual({
        menuCount: 3, generatedAt: '2026-01-01',
      });
    });
    it('使用 fallback 字段名', () => {
      expect(extractSqlMeta({ data: { total: 5, createTime: '2026-02-01' } })).toEqual({
        menuCount: 5, generatedAt: '2026-02-01',
      });
    });
    it('无数据返回默认值', () => {
      expect(extractSqlMeta({})).toEqual({ menuCount: 0, generatedAt: '' });
    });
  });

  /* ==================== extractSavedMenuSqlMeta ==================== */
  describe('extractSavedMenuSqlMeta', () => {
    it('从响应+载荷构建保存元数据', () => {
      const meta = extractSavedMenuSqlMeta(
        { data: { id: 10 } },
        { menuCode: 'testCode', menuType: 'menu', title: '测试' },
      );
      expect(meta.menuId).toBe(10);
      expect(meta.menuCode).toBe('testCode');
    });
  });

  /* ==================== tree helpers ==================== */
  describe('树形结构辅助函数', () => {
    const tree = [
      { id: 1, title: 'root', children: [{ id: 2, title: 'child', children: [] }] },
    ];

    it('flattenMenus 展开为扁平列表', () => {
      expect(flattenMenus(tree).length).toBe(2);
    });
    it('collectDescendantIds 收集后代 ID', () => {
      expect(collectDescendantIds(tree, 1)).toEqual([2]);
    });
    it('collectBranchExpandableIds 收集可展开节点 ID', () => {
      expect(collectBranchExpandableIds(tree)).toEqual([1]);
    });
    it('collectDescendantIds 不存在的 ID 返回空数组', () => {
      expect(collectDescendantIds(tree, 999)).toEqual([]);
    });
    it('空树返回空数组', () => {
      expect(flattenMenus([])).toEqual([]);
      expect(collectDescendantIds([], 1)).toEqual([]);
      expect(collectBranchExpandableIds([])).toEqual([]);
    });
  });

  /* ==================== menu view helpers ==================== */
  describe('菜单视图辅助函数', () => {
    const tree = [
      {
        id: 1, title: 'root', isEnabled: true, hidden: false,
        children: [{ id: 2, title: 'child', isEnabled: false, hidden: true, children: [] }],
      },
    ];

    it('extractMenuTreeResponse 提取树结构', () => {
      expect(extractMenuTreeResponse({ data: tree })).toEqual(tree);
      expect(extractMenuTreeResponse({ data: { list: tree } })).toEqual(tree);
      expect(extractMenuTreeResponse({ data: null })).toEqual([]);
      expect(extractMenuTreeResponse({})).toEqual([]);
    });

    it('buildMenuStats 统计菜单', () => {
      expect(buildMenuStats(tree)).toEqual({ total: 2, enabled: 1, hidden: 1, leaf: 1 });
    });

    it('buildMenuDebugInfo 构建调试信息', () => {
      const info = buildMenuDebugInfo({
        menuTree: tree, visibleMenus: tree,
        renderedMenus: [{ id: 1 }, { id: 2 }], expandedMenuIds: new Set([1]),
      });
      expect(info).toMatchObject({ rootCount: 1, visibleCount: 2, renderedCount: 2, expandedCount: 1 });
      expect(info.rootSummaryText).toContain('1:root(1)');
      expect(buildMenuDebugInfo({}).rootSummaryText).toBe('-');
    });

    it('buildSaveMenuSqlMetaItems 过滤空值', () => {
      expect(buildSaveMenuSqlMetaItems({ menuId: 1, menuCode: 'sqlDir' })).toEqual([
        { label: '菜单ID', value: 1 }, { label: '菜单编码', value: 'sqlDir' },
      ]);
      expect(buildSaveMenuSqlMetaItems({ menuId: null, menuCode: '' })).toEqual([]);
    });

    it('buildMenuSubmitMessage 返回正确消息', () => {
      expect(buildMenuSubmitMessage({ isEditing: false, hasSql: true })).toBe('菜单已创建，后端已返回标准 SQL');
      expect(buildMenuSubmitMessage({ isEditing: true, hasSql: true })).toBe('菜单已更新，后端已返回标准 SQL');
      expect(buildMenuSubmitMessage({ isEditing: false, hasSql: false })).toBe('菜单已创建');
      expect(buildMenuSubmitMessage({ isEditing: true, hasSql: false })).toBe('菜单已更新');
    });

    it('buildDeleteMenuPrompt 构建删除确认', () => {
      expect(buildDeleteMenuPrompt({ title: 'root', children: [{ id: 2 }] })).toMatchObject({
        title: '删除菜单', hasChildren: true,
      });
      expect(buildDeleteMenuPrompt({ title: 'leaf' })).toMatchObject({
        title: '删除菜单', hasChildren: false,
      });
      expect(buildDeleteMenuPrompt({})).toMatchObject({
        title: '删除菜单', hasChildren: false,
      });
    });
  });
});
