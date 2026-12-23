/**
 * 白盒测试 - menuView.js
 *
 * 覆盖目标：
 * - extractMenuTreeList (extractMenuTreeResponse): data为数组/data.list/其他
 * - buildMenuStats: 递归统计 total/enabled/hidden/leaf, 有children/无children分支
 * - buildMenuDebugInfo: 根节点统计, 可见菜单, 已渲染数量, 展开数量, rootSummaryText
 * - buildSaveMenuSqlMetaItems: 过滤空值
 * - buildMenuSubmitMessage: isEditing/hasSql 组合
 * - buildDeleteMenuPrompt: 有children/无children
 */
import { describe, expect, it } from 'vitest';
import {
  buildDeleteMenuPrompt,
  buildMenuDebugInfo,
  buildMenuStats,
  buildMenuSubmitMessage,
  buildSaveMenuSqlMetaItems,
  extractMenuTreeResponse,
} from '../../menu/menuView';

describe('[白盒] menuView.js - 语句与分支覆盖', () => {
  /* ============ extractMenuTreeResponse ============ */
  describe('extractMenuTreeResponse', () => {
    it('分支1: response.data 为数组 → 直接返回', () => {
      const data = [{ id: 1 }];
      expect(extractMenuTreeResponse({ data })).toEqual(data);
    });

    it('分支2: response.data.list 为数组 → 返回 list', () => {
      const list = [{ id: 1 }];
      expect(extractMenuTreeResponse({ data: { list } })).toEqual(list);
    });

    it('分支3(else): 非数组且无 list → 返回 []', () => {
      expect(extractMenuTreeResponse({ data: null })).toEqual([]);
      expect(extractMenuTreeResponse({ data: { notList: true } })).toEqual([]);
      expect(extractMenuTreeResponse({})).toEqual([]);
      expect(extractMenuTreeResponse(null)).toEqual([]);
    });
  });

  /* ============ buildMenuStats ============ */
  describe('buildMenuStats', () => {
    it('路径覆盖: 有children节点 → 递归, leaf不加1; 无children → leaf+1', () => {
      const tree = [
        {
          id: 1, isEnabled: true, hidden: false, children: [
            { id: 2, isEnabled: true, hidden: false, children: [] },
          ]
        },
        { id: 3, isEnabled: false, hidden: true, children: [] },
      ];
      const stats = buildMenuStats(tree);
      // total=3, enabled=2(isEnabled !== false), hidden=1, leaf=2 (id:2, id:3)
      expect(stats).toEqual({ total: 3, enabled: 2, hidden: 1, leaf: 2 });
    });

    it('isEnabled 为 undefined 视为 enabled', () => {
      const tree = [{ id: 1, hidden: false, children: [] }];
      const stats = buildMenuStats(tree);
      expect(stats.enabled).toBe(1);
    });

    it('空树 → 全0', () => {
      expect(buildMenuStats([])).toEqual({ total: 0, enabled: 0, hidden: 0, leaf: 0 });
      expect(buildMenuStats()).toEqual({ total: 0, enabled: 0, hidden: 0, leaf: 0 });
    });
  });

  /* ============ buildMenuDebugInfo ============ */
  describe('buildMenuDebugInfo', () => {
    it('完整的调试信息', () => {
      const tree = [
        { id: 1, title: 'root', children: [{ id: 2, title: 'child', children: [] }] },
      ];
      const info = buildMenuDebugInfo({
        menuTree: tree,
        visibleMenus: tree,
        renderedMenus: [{ id: 1 }, { id: 2 }],
        expandedMenuIds: new Set([1]),
      });
      expect(info.rootCount).toBe(1);
      expect(info.visibleCount).toBe(2);
      expect(info.renderedCount).toBe(2);
      expect(info.expandedCount).toBe(1);
      expect(info.rootSummaryText).toBe('1:root(1)');
    });

    it('空输入 → 默认值', () => {
      const info = buildMenuDebugInfo({});
      expect(info.rootCount).toBe(0);
      expect(info.visibleCount).toBe(0);
      expect(info.renderedCount).toBe(0);
      expect(info.expandedCount).toBe(0);
      expect(info.rootSummaryText).toBe('-');
    });

    it('rootSummaryText 使用 menuCode fallback', () => {
      const tree = [{ id: 1, menuCode: 'codeOnly', children: [] }];
      const info = buildMenuDebugInfo({ menuTree: tree, visibleMenus: [] });
      expect(info.rootSummaryText).toContain('codeOnly(0)');
    });
  });

  /* ============ buildSaveMenuSqlMetaItems ============ */
  describe('buildSaveMenuSqlMetaItems', () => {
    it('过滤空值', () => {
      expect(buildSaveMenuSqlMetaItems({ menuId: 1, menuCode: 'code' })).toEqual([
        { label: '菜单ID', value: 1 },
        { label: '菜单编码', value: 'code' },
      ]);
    });

    it('null/undefined/空值 → 被过滤', () => {
      expect(buildSaveMenuSqlMetaItems({ menuId: null, menuCode: '' })).toEqual([]);
      expect(buildSaveMenuSqlMetaItems({ menuId: undefined, menuCode: '' })).toEqual([]);
    });

    it('空对象 → []', () => {
      expect(buildSaveMenuSqlMetaItems({})).toEqual([]);
    });
  });

  /* ============ buildMenuSubmitMessage ============ */
  describe('buildMenuSubmitMessage', () => {
    it('hasSql=true + isEditing 组合', () => {
      expect(buildMenuSubmitMessage({ isEditing: false, hasSql: true })).toBe('菜单已创建，后端已返回标准 SQL');
      expect(buildMenuSubmitMessage({ isEditing: true, hasSql: true })).toBe('菜单已更新，后端已返回标准 SQL');
    });
    it('hasSql=false + isEditing 组合', () => {
      expect(buildMenuSubmitMessage({ isEditing: false, hasSql: false })).toBe('菜单已创建');
      expect(buildMenuSubmitMessage({ isEditing: true, hasSql: false })).toBe('菜单已更新');
    });
    it('空参数 → 默认值', () => {
      expect(buildMenuSubmitMessage({})).toBe('菜单已创建');
      expect(buildMenuSubmitMessage()).toBe('菜单已创建');
    });
  });

  /* ============ buildDeleteMenuPrompt ============ */
  describe('buildDeleteMenuPrompt', () => {
    it('分支1: 有 children → 包含子菜单提示', () => {
      const prompt = buildDeleteMenuPrompt({ title: 'root', children: [{ id: 2 }] });
      expect(prompt.title).toBe('删除菜单');
      expect(prompt.content).toContain('子菜单也会一并删除');
      expect(prompt.hasChildren).toBe(true);
    });

    it('分支2: 无 children → 简洁提示', () => {
      const prompt = buildDeleteMenuPrompt({ title: 'leaf', children: [] });
      expect(prompt.hasChildren).toBe(false);
      expect(prompt.content).not.toContain('子菜单');
    });

    it('分支3: 使用 menuCode fallback', () => {
      const prompt = buildDeleteMenuPrompt({ menuCode: 'myCode' });
      expect(prompt.content).toContain('myCode');
    });

    it('分支4: 空对象 → 显示"菜单"', () => {
      const prompt = buildDeleteMenuPrompt({});
      expect(prompt.content).toContain('菜单');
      expect(prompt.hasChildren).toBe(false);
    });
  });
});
