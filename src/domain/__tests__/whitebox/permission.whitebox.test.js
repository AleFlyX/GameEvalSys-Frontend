/**
 * 白盒测试 - permission.js
 *
 * 覆盖目标：
 * - normalizeStringList: 语句覆盖, 分支覆盖 (null/undefined/非数组, 空值过滤, 去重)
 * - hasAnyIntersection: 分支覆盖 (source/target为空, 有交集/无交集)
 * - canAccessRouteByRoles: 分支覆盖 (routeRoles为空/非空, 角色匹配/不匹配)
 * - canAccessRouteByPermissions: 分支覆盖 (routePermissions为空, userPermissions为空, 交集/无交集)
 * - 条件覆盖: 所有布尔表达式取真/假
 */
import { describe, expect, it } from 'vitest';
import {
  canAccessRouteByPermissions,
  canAccessRouteByRoles,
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
  });

  /* ============ canAccessRouteByPermissions ============ */
  describe('canAccessRouteByPermissions', () => {
    it('分支覆盖：routePermissions 为空 → true', () => {
      expect(canAccessRouteByPermissions([], ['perm:view'])).toBe(true);
      expect(canAccessRouteByPermissions(null, ['perm:view'])).toBe(true);
    });
    it('分支覆盖：userPermissions 为空 → true', () => {
      // 注意：当 routePermissions 非空但 userPermissions 为空时，normalizedUserPermissions 为空
      // 走 if (!normalizedUserPermissions.length) return true;
      expect(canAccessRouteByPermissions(['perm:a'], [])).toBe(true);
    });
    it('分支覆盖：有交集 → true', () => {
      expect(canAccessRouteByPermissions(['perm:a'], ['perm:a', 'perm:b'])).toBe(true);
    });
    it('分支覆盖：无交集 → false', () => {
      expect(canAccessRouteByPermissions(['perm:a'], ['perm:b'])).toBe(false);
    });
  });
});
