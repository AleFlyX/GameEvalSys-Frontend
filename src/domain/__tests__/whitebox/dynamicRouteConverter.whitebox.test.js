/**
 * 白盒测试 - dynamicRouteConverter.js
 *
 * 覆盖目标：
 * - normalizeRouteName: null/undefined/path fallback, 特殊字符替换
 * - normalizeStringList: 委托测试（同 permission 逻辑）
 * - resolveRouteRoles: roles/roleCodes fallback, 规范化
 * - resolvePermissionCodes: permissionCodes 规范化
 * - normalizeAbsolutePath: 空/非空, 前导 / 处理
 * - isAbsoluteLikePath: 空/以/开头/已知segment开头/其他
 * - buildFullPath: 子路径绝对化, 拼接, 空fallback
 * - toChildPath: 去除前导 /
 * - shouldRenderRoute: 有componentCode, 无componentCode但有children/无children
 * - convertNode: 路由记录构造, meta合并, RouterView fallback
 * - flattenBackendNodes: 递归, null节点跳过
 * - convertBackendNodes: 入口防御, mapComponent验证
 */
import { describe, expect, it } from 'vitest';
import { RouterView } from 'vue-router';
import { convertBackendNodes } from '../../dynamicRoutes/dynamicRouteConverter';

describe('[白盒] dynamicRouteConverter.js - 语句与分支覆盖', () => {
  /* ============ convertBackendNodes 入口防御 ============ */
  describe('convertBackendNodes 入口', () => {
    it('非数组输入返回 []', () => {
      expect(convertBackendNodes(null)).toEqual([]);
      expect(convertBackendNodes(undefined)).toEqual([]);
      expect(convertBackendNodes({})).toEqual([]);
    });

    it('mapComponent 非函数时发出 warning 并忽略', () => {
      const data = [{ menuCode: 'x', path: '/x', routeName: 'x', title: 'X', componentCode: 'c' }];
      const records = convertBackendNodes(data, { invalid: true });
      expect(records).toHaveLength(1);
      expect(records[0].component).toBe(RouterView);
    });
  });

  /* ============ shouldRenderRoute ============ */
  describe('shouldRenderRoute (通过行为间接测试)', () => {
    it('有 componentCode → 渲染', () => {
      const data = [{ menuCode: 'a', path: '/a', routeName: 'a', title: 'A', componentCode: 'c' }];
      expect(convertBackendNodes(data, (c) => () => c)).toHaveLength(1);
    });

    it('无 componentCode 但有 children → 不渲染(分组节点), 子节点正常', () => {
      const data = [{
        menuCode: 'p', path: '/p', routeName: 'p', title: 'P',
        children: [{ menuCode: 'c', path: '/p/c', routeName: 'c', title: 'C', componentCode: 'c' }],
      }];
      const records = convertBackendNodes(data, (c) => () => c);
      expect(records).toHaveLength(1);
      expect(records[0].name).toBe('c');
    });

    it('无 componentCode 且无 children (叶子) → 渲染(无 mapComponent 且无 componentCode, component 为 undefined)', () => {
      const data = [{ menuCode: 'leaf', path: '/leaf', routeName: 'leaf', title: 'Leaf' }];
      const records = convertBackendNodes(data);
      expect(records).toHaveLength(1);
      expect(records[0].name).toBe('leaf');
      // 没有 mapComponent 且没有 componentCode → component 为 undefined
      expect(records[0].component).toBeUndefined();
    });
  });

  /* ============ resolveRouteRoles ============ */
  describe('resolveRouteRoles (间接)', () => {
    it('roles 优先于 roleCodes', () => {
      const data = [{
        menuCode: 'r1', path: '/r1', routeName: 'r1', title: 'R1',
        componentCode: 'c', roles: ['super_admin'], roleCodes: ['admin'],
      }];
      const records = convertBackendNodes(data, (c) => () => c);
      expect(records[0].meta.roles).toEqual(['super_admin']);
    });

    it('roles 为空时使用 roleCodes', () => {
      const data = [{
        menuCode: 'r2', path: '/r2', routeName: 'r2', title: 'R2',
        componentCode: 'c', roles: [], roleCodes: ['admin', 'scorer'],
      }];
      const records = convertBackendNodes(data, (c) => () => c);
      expect(records[0].meta.roles).toEqual(['admin', 'scorer']);
    });

    it('两者都为空 → []', () => {
      const data = [{
        menuCode: 'r3', path: '/r3', routeName: 'r3', title: 'R3', componentCode: 'c',
      }];
      const records = convertBackendNodes(data, (c) => () => c);
      expect(records[0].meta.roles).toEqual([]);
    });
  });

  /* ============ resolvePermissionCodes ============ */
  describe('resolvePermissionCodes (间接)', () => {
    it('正常 permissionCodes', () => {
      const data = [{
        menuCode: 'p1', path: '/p1', routeName: 'p1', title: 'P1',
        componentCode: 'c', permissionCodes: ['menu:view', 'menu:edit'],
      }];
      const records = convertBackendNodes(data, (c) => () => c);
      expect(records[0].meta.permissionCodes).toEqual(['menu:view', 'menu:edit']);
    });
  });

  /* ============ buildFullPath / isAbsoluteLikePath / normalizeAbsolutePath ============ */
  describe('路径构建逻辑 (间接)', () => {
    it('绝对路径子节点不拼接父路径', () => {
      const data = [{
        menuCode: 'p', path: '/admin', routeName: 'p', title: 'P',
        children: [{ menuCode: 'c', path: '/admin/sub', routeName: 'c', title: 'C', componentCode: 'c' }],
      }];
      const records = convertBackendNodes(data, (c) => () => c);
      expect(records[0].path).toBe('admin/sub');
    });

    it('以 admin/scoring/home/super-admin 开头的路径视为类绝对路径', () => {
      const data = [{
        menuCode: 'p', path: '/parent', routeName: 'p', title: 'P',
        children: [
          { menuCode: 'c1', path: 'admin/users', routeName: 'c1', title: 'C1', componentCode: 'c' },
          { menuCode: 'c2', path: 'scoring/list', routeName: 'c2', title: 'C2', componentCode: 'c' },
          { menuCode: 'c3', path: 'home/dash', routeName: 'c3', title: 'C3', componentCode: 'c' },
          { menuCode: 'c4', path: 'super-admin/config', routeName: 'c4', title: 'C4', componentCode: 'c' },
        ],
      }];
      const records = convertBackendNodes(data, (c) => () => c);
      // 类绝对路径不会被父路径前缀，路径保持原样
      expect(records.find(r => r.name === 'c1').path).toBe('admin/users');
      expect(records.find(r => r.name === 'c2').path).toBe('scoring/list');
      expect(records.find(r => r.name === 'c3').path).toBe('home/dash');
      expect(records.find(r => r.name === 'c4').path).toBe('super-admin/config');
    });

    it('相对路径子节点拼接父路径', () => {
      const data = [{
        menuCode: 'p', path: '/parent', routeName: 'p', title: 'P',
        children: [{ menuCode: 'c', path: 'child', routeName: 'c', title: 'C', componentCode: 'c' }],
      }];
      const records = convertBackendNodes(data, (c) => () => c);
      expect(records.find(r => r.name === 'c').path).toBe('parent/child');
    });

    it(':param 动态路径不视为类绝对路径', () => {
      const data = [{
        menuCode: 'p', path: '/scoring', routeName: 'p', title: 'P',
        children: [{ menuCode: 'c', path: ':projectId', routeName: 'c', title: 'C', componentCode: 'c' }],
      }];
      const records = convertBackendNodes(data, (c) => () => c);
      expect(records.find(r => r.name === 'c').path).toBe('scoring/:projectId');
    });
  });

  /* ============ normalizeRouteName ============ */
  describe('normalizeRouteName (间接)', () => {
    it('纯 menuCode 不含 routeName → 使用 menuCode', () => {
      const data = [{ menuCode: 'my-unique-code', path: '/x', title: 'X', componentCode: 'c' }];
      const records = convertBackendNodes(data, (c) => () => c);
      expect(records[0].name).toBe('my-unique-code');
    });

    it('normalizeRouteName 是最后 fallback, 当 routeName 存在时直接使用原值', () => {
      // normalizeRouteName 只在 routeName/menuCode/path 都缺失时调用
      const data = [{ menuCode: 'x', path: '/x', routeName: 'hello.world@test!', title: 'X', componentCode: 'c' }];
      const records = convertBackendNodes(data, (c) => () => c);
      // routeName 直接作为 name 使用, 不经过 normalizeRouteName
      expect(records[0].name).toBe('hello.world@test!');
    });
  });

  /* ============ meta 构造 ============ */
  describe('meta 构造', () => {
    it('hidden 布尔值传递', () => {
      const data = [{ menuCode: 'h', path: '/h', routeName: 'h', title: 'H', componentCode: 'c', hidden: true }];
      const records = convertBackendNodes(data, (c) => () => c);
      expect(records[0].meta.hidden).toBe(true);
    });

    it('icon 传递', () => {
      const data = [{ menuCode: 'i', path: '/i', routeName: 'i', title: 'I', componentCode: 'c', icon: 'el-icon' }];
      const records = convertBackendNodes(data, (c) => () => c);
      expect(records[0].meta.icon).toBe('el-icon');
    });

    it('空 title → ""', () => {
      const data = [{ menuCode: 't', path: '/t', routeName: 't', componentCode: 'c' }];
      const records = convertBackendNodes(data, (c) => () => c);
      expect(records[0].meta.title).toBe('');
    });
  });

  /* ============ null 节点跳过 ============ */
  describe('null 节点跳过', () => {
    it('数组中含 null', () => {
      const data = [null, { menuCode: 'ok', path: '/ok', routeName: 'ok', title: 'OK', componentCode: 'c' }];
      const records = convertBackendNodes(data, (c) => () => c);
      expect(records).toHaveLength(1);
      expect(records[0].name).toBe('ok');
    });
  });
});
