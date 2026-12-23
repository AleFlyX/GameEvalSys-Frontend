import { describe, expect, it } from 'vitest';

import {
  canAccessRouteByPermissionRules,
  canAccessRouteByPermissions,
  canAccessRouteByRoles,
  hasAllItems,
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

  /* ==================== hasAllItems ==================== */
  describe('hasAllItems', () => {
    it('全部包含应返回 true', () => {
      expect(hasAllItems(['a', 'b'], ['a', 'b', 'c'])).toBe(true);
    });

    it('缺少任一应返回 false', () => {
      expect(hasAllItems(['a', 'b'], ['a', 'c'])).toBe(false);
    });

    it('空要求返回 true，空用户权限返回 false', () => {
      expect(hasAllItems([], ['a'])).toBe(true);
      expect(hasAllItems([], [])).toBe(true);
      expect(hasAllItems(['a'], [])).toBe(false);
    });
  });

  /* ==================== canAccessRouteByRoles ==================== */
  describe('canAccessRouteByRoles', () => {
    it('路由未设置角色限制，任何用户可访问', () => {
      expect(canAccessRouteByRoles([], 'admin')).toBe(true);
      expect(canAccessRouteByRoles(undefined, 'admin')).toBe(true);
      expect(canAccessRouteByRoles(null, 'admin')).toBe(true);
      // 用户角色缺失也不影响“无角色要求”的路由
      expect(canAccessRouteByRoles([], '')).toBe(true);
      expect(canAccessRouteByRoles([], [])).toBe(true);
    });

    it('用户角色在路由允许角色列表中应返回 true', () => {
      expect(canAccessRouteByRoles(['super_admin'], 'super_admin')).toBe(true);
    });

    it('用户角色不在路由允许角色列表中应返回 false', () => {
      expect(canAccessRouteByRoles(['super_admin'], 'admin')).toBe(false);
      expect(canAccessRouteByRoles(['admin', 'super_admin'], 'normal')).toBe(false);
    });

    it('用户角色为空或缺失且路由有角色要求时应拒绝', () => {
      expect(canAccessRouteByRoles(['admin'], '')).toBe(false);
      expect(canAccessRouteByRoles(['admin'], undefined)).toBe(false);
      expect(canAccessRouteByRoles(['admin'], [])).toBe(false);
    });

    it('支持 profile.roles 角色数组：任一角色命中即可', () => {
      expect(canAccessRouteByRoles(['admin', 'super_admin'], ['normal', 'admin'])).toBe(true);
      expect(canAccessRouteByRoles(['scorer'], ['admin', 'super_admin'])).toBe(false);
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
      // 空要求 + 空用户权限（未水合/为空）也应允许
      expect(canAccessRouteByPermissions([], [])).toBe(true);
      expect(canAccessRouteByPermissions([], undefined)).toBe(true);
    });

    it('用户权限为空、缺失或未水合，而路由有权限要求时应拒绝', () => {
      expect(canAccessRouteByPermissions(['menu:view'], [])).toBe(false);
      expect(canAccessRouteByPermissions(['menu:view'], undefined)).toBe(false);
      expect(canAccessRouteByPermissions(['menu:view'], null)).toBe(false);
      expect(canAccessRouteByPermissions(['menu:view'], [''])).toBe(false);
    });

    it('用户权限包含路由所需权限应返回 true', () => {
      expect(canAccessRouteByPermissions(['menu:sqlDir:view'], ['menu:sqlDir:view', 'menu:home:view'])).toBe(true);
    });

    it('用户权限不包含路由所需权限应返回 false', () => {
      expect(canAccessRouteByPermissions(['menu:admin:delete'], ['menu:view'])).toBe(false);
    });

    it('默认 any 语义：路由需要多个权限之一，用户有任一权限即可', () => {
      expect(canAccessRouteByPermissions(['menu:a', 'menu:b'], ['menu:c', 'menu:b'])).toBe(true);
      expect(canAccessRouteByPermissions(['menu:a', 'menu:b'], ['menu:c'])).toBe(false);
    });

    it('all 语义：用户必须拥有全部所需权限', () => {
      expect(canAccessRouteByPermissions(['menu:a', 'menu:b'], ['menu:a', 'menu:b', 'menu:c'], { mode: 'all' })).toBe(true);
      expect(canAccessRouteByPermissions(['menu:a', 'menu:b'], ['menu:a'], { mode: 'all' })).toBe(false);
      expect(canAccessRouteByPermissions(['menu:a', 'menu:b'], [], { mode: 'all' })).toBe(false);
      // 字符串形式 mode 也支持
      expect(canAccessRouteByPermissions(['menu:a', 'menu:b'], ['menu:a', 'menu:b'], 'all')).toBe(true);
      expect(canAccessRouteByPermissions(['menu:a', 'menu:b'], ['menu:a'], 'all')).toBe(false);
    });

    it('all 语义下空要求仍允许', () => {
      expect(canAccessRouteByPermissions([], [], { mode: 'all' })).toBe(true);
    });
  });

  /* ==================== canAccessRouteByPermissionRules ==================== */
  describe('canAccessRouteByPermissionRules', () => {
    it('meta 为空或无权限要求时允许', () => {
      expect(canAccessRouteByPermissionRules(null, [])).toBe(true);
      expect(canAccessRouteByPermissionRules(undefined, [])).toBe(true);
      expect(canAccessRouteByPermissionRules({}, [])).toBe(true);
      expect(canAccessRouteByPermissionRules({ permissionCodes: [], permissionCodesAll: [] }, [])).toBe(true);
    });

    it('permissionCodes 作为 any：有任一命中即允许', () => {
      const meta = { permissionCodes: ['menu:a', 'menu:b'] };
      expect(canAccessRouteByPermissionRules(meta, ['menu:b'])).toBe(true);
      expect(canAccessRouteByPermissionRules(meta, ['menu:c'])).toBe(false);
      expect(canAccessRouteByPermissionRules(meta, [])).toBe(false);
    });

    it('permissionCodesAll 作为 all：必须全部命中', () => {
      const meta = { permissionCodesAll: ['menu:a', 'menu:b'] };
      expect(canAccessRouteByPermissionRules(meta, ['menu:a', 'menu:b'])).toBe(true);
      expect(canAccessRouteByPermissionRules(meta, ['menu:a'])).toBe(false);
      expect(canAccessRouteByPermissionRules(meta, [])).toBe(false);
    });

    it('permissionsAll 是 permissionCodesAll 的兼容别名', () => {
      const meta = { permissionsAll: ['menu:a', 'menu:b'] };
      expect(canAccessRouteByPermissionRules(meta, ['menu:a', 'menu:b'])).toBe(true);
      expect(canAccessRouteByPermissionRules(meta, ['menu:a'])).toBe(false);
    });

    it('permissions 是 permissionCodes 为空时的 any 别名', () => {
      expect(canAccessRouteByPermissionRules({ permissions: ['menu:a', 'menu:b'] }, ['menu:a'])).toBe(true);
      expect(canAccessRouteByPermissionRules({ permissions: ['menu:a'] }, [])).toBe(false);
    });

    it('any 与 all 同时存在时必须同时满足', () => {
      const meta = { permissionCodes: ['menu:a', 'menu:b'], permissionCodesAll: ['menu:a', 'menu:b'] };
      expect(canAccessRouteByPermissionRules(meta, ['menu:a', 'menu:b'])).toBe(true);
      // any 通过但 all 不通过
      expect(canAccessRouteByPermissionRules(meta, ['menu:a'])).toBe(false);
      // all 通过但 any 不通过（构造 all 中有 any 之外的权限）
      const mixed = { permissionCodes: ['menu:x'], permissionCodesAll: ['menu:a', 'menu:b'] };
      expect(canAccessRouteByPermissionRules(mixed, ['menu:a', 'menu:b'])).toBe(false);
      expect(canAccessRouteByPermissionRules(mixed, ['menu:a', 'menu:b', 'menu:x'])).toBe(true);
    });

    it('权限要求非空且用户权限为空/未水合时拒绝（无论 any/all）', () => {
      expect(canAccessRouteByPermissionRules({ permissionCodes: ['menu:a'] }, [])).toBe(false);
      expect(canAccessRouteByPermissionRules({ permissionCodesAll: ['menu:a'] }, undefined)).toBe(false);
    });
  });
});
