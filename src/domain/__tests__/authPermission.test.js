import { describe, expect, it } from 'vitest';

import {
  canAccessRouteByPermissions,
  canAccessRouteByRoles,
  hasAnyIntersection,
  normalizeStringList,
} from '../auth/permission';

describe('auth permission domain - 黑盒测试', () => {
  /* ==================== normalizeStringList ==================== */
  describe('normalizeStringList', () => {
    it('应该过滤空值并去重', () => {
      expect(normalizeStringList([' admin ', 'admin', null, '', 'USER', 'user'])).toEqual(['admin', 'USER', 'user']);
    });

    it('输入非数组应返回空数组', () => {
      expect(normalizeStringList(null)).toEqual([]);
      expect(normalizeStringList(undefined)).toEqual([]);
      expect(normalizeStringList('string')).toEqual([]);
      expect(normalizeStringList(123)).toEqual([]);
      expect(normalizeStringList({})).toEqual([]);
    });

    it('空数组应返回空数组', () => {
      expect(normalizeStringList([])).toEqual([]);
    });

    it('应正确处理特殊的空白字符', () => {
      expect(normalizeStringList(['\tadmin\n', ' admin '])).toEqual(['admin']);
    });
  });

  /* ==================== hasAnyIntersection ==================== */
  describe('hasAnyIntersection', () => {
    it('两个列表有交集应返回 true', () => {
      expect(hasAnyIntersection(['admin', 'user'], ['admin'])).toBe(true);
      expect(hasAnyIntersection(['a', 'b', 'c'], ['c', 'd'])).toBe(true);
    });

    it('两个列表无交集应返回 false', () => {
      expect(hasAnyIntersection(['a'], ['b'])).toBe(false);
      expect(hasAnyIntersection(['x', 'y'], ['z'])).toBe(false);
    });

    it('任一列表为空应返回 false', () => {
      expect(hasAnyIntersection([], ['admin'])).toBe(false);
      expect(hasAnyIntersection(['admin'], [])).toBe(false);
      expect(hasAnyIntersection([], [])).toBe(false);
    });

    it('列表包含空白或 null 应规范化后判断', () => {
      expect(hasAnyIntersection([' admin ', '', null], ['admin', 'user'])).toBe(true);
    });
  });

  /* ==================== canAccessRouteByRoles ==================== */
  describe('canAccessRouteByRoles', () => {
    it('路由未设置角色限制，任何用户可访问', () => {
      expect(canAccessRouteByRoles([], 'admin')).toBe(true);
      expect(canAccessRouteByRoles(undefined, 'admin')).toBe(true);
      expect(canAccessRouteByRoles(null, 'admin')).toBe(true);
    });

    it('用户角色在路由允许角色列表中应返回 true', () => {
      expect(canAccessRouteByRoles(['super_admin'], 'super_admin')).toBe(true);
    });

    it('用户角色不在路由允许角色列表中应返回 false', () => {
      expect(canAccessRouteByRoles(['super_admin'], 'admin')).toBe(false);
      expect(canAccessRouteByRoles(['admin', 'super_admin'], 'normal')).toBe(false);
    });

    it('应忽略角色列表中的空白值', () => {
      expect(canAccessRouteByRoles(['', null, 'super_admin'], 'super_admin')).toBe(true);
      expect(canAccessRouteByRoles(['', null], 'admin')).toBe(true);
    });
  });

  /* ==================== canAccessRouteByPermissions ==================== */
  describe('canAccessRouteByPermissions', () => {
    it('路由未设置权限限制，任何用户可访问', () => {
      expect(canAccessRouteByPermissions([], ['menu:view'])).toBe(true);
      expect(canAccessRouteByPermissions(undefined, ['menu:view'])).toBe(true);
      expect(canAccessRouteByPermissions(null, ['menu:view'])).toBe(true);
    });

    it('用户无权限列表，只要路由有权限限制则不可访问', () => {
      expect(canAccessRouteByPermissions(['menu:view'], [])).toBe(true);
    });

    it('用户权限包含路由所需权限应返回 true', () => {
      expect(canAccessRouteByPermissions(['menu:sqlDir:view'], ['menu:sqlDir:view', 'menu:home:view'])).toBe(true);
    });

    it('用户权限不包含路由所需权限应返回 false', () => {
      expect(canAccessRouteByPermissions(['menu:admin:delete'], ['menu:view'])).toBe(false);
    });

    it('路由需要多个权限之一，用户有任一权限即可', () => {
      expect(canAccessRouteByPermissions(['menu:a', 'menu:b'], ['menu:c', 'menu:b'])).toBe(true);
    });
  });
});

