/**
 * 白盒测试 - permission.js
 *
 * 覆盖目标：
 * - normalizeStringList: 语句覆盖, 分支覆盖 (null/undefined/非数组, 空值过滤, 去重)
 * - hasAnyIntersection: 分支覆盖 (source/target为空, 有交集/无交集)
 * - hasAllItems: 分支覆盖 (required为空, granted为空, 全部包含/缺失)
 * - canAccessRouteByRoles: 分支覆盖 (routeRoles为空/非空, 用户角色字符串/数组, 角色匹配/不匹配/缺失)
 * - canAccessRouteByPermissions: 分支覆盖 (routePermissions为空, userPermissions为空/缺失, any/all 模式)
 * - canAccessRouteByPermissionRules: 分支覆盖 (meta 空, any/all/别名/组合)
 * - 条件覆盖: 所有布尔表达式取真/假
 */
import { describe, expect, it } from 'vitest';
import {
  canAccessRouteByPermissionRules,
  canAccessRouteByPermissions,
  canAccessRouteByRoles,
  hasAllItems,
  hasAnyIntersection,
  normalizeStringList,
} from '../../auth/permission';

describe('[白盒] permission.js - 语句与分支覆盖', () => {
  /* ============ normalizeStringList ============ */
  describe('normalizeStringList', () => {
    it('语句覆盖：非数组分支 → 返回 []', () => {
      // if (!Array.isArray(value)) return [];
      expect(normalizeStringList(null)).toEqual([]);
      expect(normalizeStringList(undefined)).toEqual([]);
      expect(normalizeStringList('abc')).toEqual([]);
      expect(normalizeStringList(123)).toEqual([]);
    });

    it('分支覆盖：数组含空/null/重复 → 过滤+去重', () => {
      // .map(trim) → .filter(Boolean) → .filter(去重)
      expect(normalizeStringList([' a ', '', null, 'b', 'a', 'b'])).toEqual(['a', 'b']);
    });

    it('分支覆盖：空数组 → []', () => {
      expect(normalizeStringList([])).toEqual([]);
    });

    it('条件覆盖：去重逻辑 indexOf 分支', () => {
      // list.indexOf(item) === index 为 true → 保留
      // 为 false → 跳过
      expect(normalizeStringList(['a', 'b', 'a', 'c', 'b'])).toEqual(['a', 'b', 'c']);
    });
  });

  /* ============ hasAnyIntersection ============ */
  describe('hasAnyIntersection', () => {
    it('分支覆盖：source 为空 → false', () => {
      expect(hasAnyIntersection([], ['a'])).toBe(false);
    });
    it('分支覆盖：target 为空 → false', () => {
      expect(hasAnyIntersection(['a'], [])).toBe(false);
    });
    it('条件覆盖：有交集 → true', () => {
      expect(hasAnyIntersection(['a', 'b'], ['b', 'c'])).toBe(true);
    });
    it('条件覆盖：无交集 → false', () => {
      expect(hasAnyIntersection(['a'], ['b'])).toBe(false);
    });
  });

  /* ============ hasAllItems ============ */
  describe('hasAllItems', () => {
    it('分支覆盖：required 为空 → true', () => {
      expect(hasAllItems([], [])).toBe(true);
      expect(hasAllItems([], ['a'])).toBe(true);
    });
    it('分支覆盖：required 非空且 granted 为空 → false', () => {
      expect(hasAllItems(['a'], [])).toBe(false);
    });
    it('条件覆盖：全部包含 → true；缺失 → false', () => {
      expect(hasAllItems(['a', 'b'], ['a', 'b', 'c'])).toBe(true);
      expect(hasAllItems(['a', 'b'], ['a'])).toBe(false);
    });
  });

  /* ============ canAccessRouteByRoles ============ */
  describe('canAccessRouteByRoles', () => {
    it('分支覆盖：routeRoles 为空 → true', () => {
      expect(canAccessRouteByRoles([], 'admin')).toBe(true);
      expect(canAccessRouteByRoles(null, 'admin')).toBe(true);
      expect(canAccessRouteByRoles(undefined, 'admin')).toBe(true);
    });
    it('分支覆盖：routeRoles 含目标角色 → true', () => {
      expect(canAccessRouteByRoles(['super_admin', 'admin'], 'admin')).toBe(true);
    });
    it('分支覆盖：routeRoles 不含目标角色 → false', () => {
      expect(canAccessRouteByRoles(['super_admin'], 'admin')).toBe(false);
    });
    it('分支覆盖：用户角色为数组（profile.roles）时任一命中即可', () => {
      expect(canAccessRouteByRoles(['admin'], ['normal', 'admin'])).toBe(true);
      expect(canAccessRouteByRoles(['admin'], ['normal'])).toBe(false);
    });
    it('分支覆盖：用户角色为空或缺失且路由有角色要求 → false', () => {
      expect(canAccessRouteByRoles(['admin'], '')).toBe(false);
      expect(canAccessRouteByRoles(['admin'], undefined)).toBe(false);
      expect(canAccessRouteByRoles(['admin'], [])).toBe(false);
    });
  });

  /* ============ canAccessRouteByPermissions ============ */
  describe('canAccessRouteByPermissions', () => {
    it('分支覆盖：routePermissions 为空 → true', () => {
      expect(canAccessRouteByPermissions([], ['perm:view'])).toBe(true);
      expect(canAccessRouteByPermissions(null, ['perm:view'])).toBe(true);
      expect(canAccessRouteByPermissions([], [])).toBe(true);
    });
    it('分支覆盖：userPermissions 为空/缺失且 routePermissions 非空 → false（收紧语义）', () => {
      expect(canAccessRouteByPermissions(['perm:a'], [])).toBe(false);
      expect(canAccessRouteByPermissions(['perm:a'], undefined)).toBe(false);
      expect(canAccessRouteByPermissions(['perm:a'], null)).toBe(false);
    });
    it('分支覆盖：any 模式有交集 → true', () => {
      expect(canAccessRouteByPermissions(['perm:a'], ['perm:a', 'perm:b'])).toBe(true);
    });
    it('分支覆盖：any 模式无交集 → false', () => {
      expect(canAccessRouteByPermissions(['perm:a'], ['perm:b'])).toBe(false);
    });
    it('分支覆盖：all 模式全部包含 → true；缺一 → false', () => {
      expect(canAccessRouteByPermissions(['perm:a', 'perm:b'], ['perm:a', 'perm:b'], { mode: 'all' })).toBe(true);
      expect(canAccessRouteByPermissions(['perm:a', 'perm:b'], ['perm:a'], 'all')).toBe(false);
      expect(canAccessRouteByPermissions(['perm:a'], ['perm:a'], 'ALL')).toBe(true);
    });
    it('分支覆盖：模式缺省/非法值回退 any；all 模式下无用户权限直接 false', () => {
      expect(canAccessRouteByPermissions(['perm:a'], ['perm:a'], { mode: 'unknown' })).toBe(true);
      expect(canAccessRouteByPermissions(['perm:a'], ['perm:a'], 'weird')).toBe(true);
      expect(canAccessRouteByPermissions(['perm:a'], [], 'all')).toBe(false);
    });
  });

  /* ============ canAccessRouteByPermissionRules ============ */
  describe('canAccessRouteByPermissionRules', () => {
    it('分支覆盖：meta 为空/非对象 → true', () => {
      expect(canAccessRouteByPermissionRules(null, [])).toBe(true);
      expect(canAccessRouteByPermissionRules(undefined, [])).toBe(true);
      expect(canAccessRouteByPermissionRules('meta', [])).toBe(true);
    });
    it('分支覆盖：permissionCodes 为空 → 回退 permissions 别名', () => {
      expect(canAccessRouteByPermissionRules({ permissionCodes: [], permissions: ['perm:a'] }, ['perm:a'])).toBe(true);
      expect(canAccessRouteByPermissionRules({ permissionCodes: [], permissions: ['perm:a'] }, ['perm:b'])).toBe(false);
      expect(canAccessRouteByPermissionRules({ permissionCodes: [], permissions: [] }, [])).toBe(true);
    });
    it('分支覆盖：permissionCodesAll 为空 → 回退 permissionsAll 别名', () => {
      expect(
        canAccessRouteByPermissionRules({ permissionCodesAll: [], permissionsAll: ['perm:a', 'perm:b'] }, ['perm:a', 'perm:b']),
      ).toBe(true);
      expect(
        canAccessRouteByPermissionRules({ permissionCodesAll: [], permissionsAll: ['perm:a', 'perm:b'] }, ['perm:a']),
      ).toBe(false);
    });
    it('分支覆盖：any 未命中直接 false', () => {
      expect(canAccessRouteByPermissionRules({ permissionCodes: ['perm:a'] }, ['perm:b'])).toBe(false);
    });
    it('分支覆盖：any 通过后 all 未命中 → false；都命中 → true', () => {
      const meta = { permissionCodes: ['perm:a'], permissionCodesAll: ['perm:b'] };
      expect(canAccessRouteByPermissionRules(meta, ['perm:a'])).toBe(false);
      expect(canAccessRouteByPermissionRules(meta, ['perm:a', 'perm:b'])).toBe(true);
    });
    it('分支覆盖：仅 all 要求，命中/未命中', () => {
      expect(canAccessRouteByPermissionRules({ permissionCodesAll: ['perm:a'] }, ['perm:a'])).toBe(true);
      expect(canAccessRouteByPermissionRules({ permissionCodesAll: ['perm:a'] }, [])).toBe(false);
    });
  });
});
