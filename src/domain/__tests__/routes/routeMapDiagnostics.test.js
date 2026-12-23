/**
 * F05 单元测试：未知 componentCode 诊断
 * 覆盖 routeMap.mapComponent 与 dynamicRouteConverter 的未知组件日志、meta 标记与降级行为
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RouterView } from 'vue-router';
import {
  isFallbackComponent,
  isKnownComponentCode,
  mapComponent,
  routeMap,
  warnUnknownComponentCode,
} from '@/router/routeMap';
import { convertBackendNodes } from '../../dynamicRoutes/dynamicRouteConverter';

function spyWarn() {
  return vi.spyOn(console, 'warn').mockImplementation(() => {});
}

function warnMessages(spy) {
  return spy.mock.calls.map((call) => call.map((part) => String(part)).join(' ')).join('\n');
}

describe('[F05] 未知 componentCode 可诊断', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('routeMap.mapComponent', () => {
    it('已知 componentCode 返回本地映射的加载器且不告警', () => {
      const spy = spyWarn();
      expect(isKnownComponentCode('normal-home')).toBe(true);
      expect(isKnownComponentCode('admin-user')).toBe(true);
      expect(mapComponent('normal-home')).toBe(routeMap['normal-home']);
      expect(spy).not.toHaveBeenCalled();
    });

    it('未知 componentCode 返回 404 兜底组件，并输出含 componentCode/menuCode/routeName/path 的日志', () => {
      const spy = spyWarn();
      const component = mapComponent('not-exist-component', {
        menuCode: 'menuX',
        routeName: 'routeX',
        path: '/admin/unknown',
      });
      expect(typeof component).toBe('function');
      expect(isFallbackComponent(component)).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
      const message = warnMessages(spy);
      expect(message).toContain('not-exist-component');
      expect(message).toContain('menuCode=menuX');
      expect(message).toContain('routeName=routeX');
      expect(message).toContain('path=/admin/unknown');
      expect(message).toContain('NotFound');
    });

    it('缺失 componentCode 返回 null 且不告警', () => {
      const spy = spyWarn();
      expect(mapComponent('')).toBeNull();
      expect(mapComponent(undefined)).toBeNull();
      expect(spy).not.toHaveBeenCalled();
    });

    it('原型链 key（toString/constructor）不会被误判为已知组件', () => {
      const spy = spyWarn();
      expect(isKnownComponentCode('toString')).toBe(false);
      expect(isKnownComponentCode('constructor')).toBe(false);
      for (const code of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
        const component = mapComponent(code);
        expect(isFallbackComponent(component)).toBe(true);
      }
      expect(spy).toHaveBeenCalledTimes(4);
    });

    it('诊断日志只包含白名单字段并截断超长值，不泄露完整后端节点', () => {
      const spy = spyWarn();
      warnUnknownComponentCode(`unknown-${'x'.repeat(300)}`, {
        menuCode: 'm'.repeat(300),
        routeName: 'r'.repeat(300),
        path: '/p',
      });
      const message = warnMessages(spy);
      expect(message).toContain('componentCode=unknown-');
      expect(message).toContain('...');
      expect(message.length).toBeLessThan(700);
    });
  });

  describe('convertBackendNodes 诊断集成', () => {
    it('配合 routeMap.mapComponent：未知组件回退 404 组件，meta 标记 unknownComponent，且只告警一次', () => {
      const spy = spyWarn();
      const data = [
        {
          menuCode: 'menuUnknown',
          path: '/admin/unknown',
          routeName: 'routeUnknown',
          title: '未知页面',
          componentCode: 'totally-unknown',
          roles: ['admin'],
          permissionCodes: ['secret:perm'],
          token: 'secret-token',
        },
      ];

      const records = convertBackendNodes(data, mapComponent);
      expect(records).toHaveLength(1);
      const record = records[0];
      expect(record.name).toBe('routeUnknown');
      expect(record.path).toBe('admin/unknown');
      expect(isFallbackComponent(record.component)).toBe(true);
      expect(record.meta.unknownComponent).toBe(true);
      expect(record.meta.componentCode).toBe('totally-unknown');
      // 权限元信息仍保留（由守卫继续校验，不因组件未知而放宽）
      expect(record.meta.roles).toEqual(['admin']);
      expect(record.meta.permissionCodes).toEqual(['secret:perm']);

      expect(spy).toHaveBeenCalledTimes(1);
      const message = warnMessages(spy);
      expect(message).toContain('totally-unknown');
      expect(message).toContain('menuCode=menuUnknown');
      expect(message).toContain('routeName=routeUnknown');
      expect(message).not.toContain('secret:perm');
      expect(message).not.toContain('secret-token');
      expect(message).not.toContain('roles');
    });

    it('已知组件不产生未知标记与告警', () => {
      const spy = spyWarn();
      const data = [
        {
          menuCode: 'menuUser',
          path: '/admin/users',
          routeName: 'routeUser',
          title: '用户管理',
          componentCode: 'admin-user',
        },
      ];
      const records = convertBackendNodes(data, mapComponent);
      expect(records[0].component).toBe(routeMap['admin-user']);
      expect(records[0].meta.unknownComponent).toBeUndefined();
      expect(records[0].meta.componentCode).toBeUndefined();
      expect(spy).not.toHaveBeenCalled();
    });

    it('自定义 mapper 返回空值时：回退 RouterView、meta 标记并告警含定位信息', () => {
      const spy = spyWarn();
      const mapper = vi.fn(() => null);
      const data = [
        {
          menuCode: 'menuCustom',
          path: '/admin/custom',
          routeName: 'routeCustom',
          title: '自定义',
          componentCode: 'custom-unknown',
          roles: ['admin'],
        },
      ];
      const records = convertBackendNodes(data, mapper);
      expect(records).toHaveLength(1);
      expect(records[0].component).toBe(RouterView);
      expect(records[0].meta.unknownComponent).toBe(true);
      expect(records[0].meta.componentCode).toBe('custom-unknown');
      expect(mapper).toHaveBeenCalledTimes(1);
      // mapper 会收到诊断上下文（不包含完整节点）
      expect(mapper.mock.calls[0][1]).toEqual({
        menuCode: 'menuCustom',
        routeName: 'routeCustom',
        path: '/admin/custom',
      });

      expect(spy).toHaveBeenCalledTimes(1);
      const message = warnMessages(spy);
      expect(message).toContain('custom-unknown');
      expect(message).toContain('menuCode=menuCustom');
      expect(message).toContain('routeName=routeCustom');
      expect(message).toContain('path=/admin/custom');
      expect(message).not.toContain('roles');
    });

    it('未提供 mapper 时保持原行为：RouterView 兜底、不标记未知组件、不告警', () => {
      const spy = spyWarn();
      const data = [
        {
          menuCode: 'menuNoMapper',
          path: '/x',
          routeName: 'routeNoMapper',
          componentCode: 'some-code',
        },
      ];
      const records = convertBackendNodes(data);
      expect(records[0].component).toBe(RouterView);
      expect(records[0].meta.unknownComponent).toBeUndefined();
      expect(spy).not.toHaveBeenCalled();
    });

    it('嵌套路径下未知组件日志包含完整路径', () => {
      const spy = spyWarn();
      const data = [
        {
          menuCode: 'adminRoot',
          path: '/admin',
          routeName: 'adminRoot',
          title: '管理',
          children: [
            {
              menuCode: 'nestedUnknown',
              path: 'users',
              routeName: 'nestedUnknown',
              title: '嵌套未知',
              componentCode: 'nested-bad-code',
            },
          ],
        },
      ];
      const records = convertBackendNodes(data, mapComponent);
      expect(records).toHaveLength(1);
      expect(records[0].path).toBe('admin/users');
      expect(records[0].meta.unknownComponent).toBe(true);
      const message = warnMessages(spy);
      expect(message).toContain('nested-bad-code');
      expect(message).toContain('menuCode=nestedUnknown');
      expect(message).toContain('path=/admin/users');
    });

    it('mapComponent 非函数时忽略 mapper 并回退 RouterView（不误报未知组件）', () => {
      const spy = spyWarn();
      const data = [{ menuCode: 'm', path: '/m', routeName: 'r', componentCode: 'c' }];
      const records = convertBackendNodes(data, { not: 'function' });
      expect(records[0].component).toBe(RouterView);
      expect(records[0].meta.unknownComponent).toBeUndefined();
      const message = warnMessages(spy);
      expect(message).toContain('mapComponent is not a function');
      expect(message).not.toContain('Unknown componentCode');
    });
  });
});
