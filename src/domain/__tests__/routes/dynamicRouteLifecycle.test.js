/**
 * F05 单元测试：动态路由生命周期
 * 覆盖 src/router/permission.js：
 * - injectRoutes 保存 remover、resetInjectedRoutes 卸载并恢复静态兜底路由
 * - 重复注入不产生名称/路径冲突
 * - fetchAndInjectBackendRoutes 空树/失败/非数组语义、角色切换替换旧路由
 * - bootstrapRoutesFromStorage 按身份/TTL/版本读取缓存与旧缓存迁移
 * - resetDynamicRouteState 联动卸载路由
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bootstrapRoutesFromStorage,
  fetchAndInjectBackendRoutes,
  injectRoutes,
  resetInjectedRoutes,
} from '@/router/permission';
import {
  menuTree,
  setDynamicMenuTree,
  resetDynamicRouteState,
  setDynamicRoutesReady,
  routesReady,
} from '@/domain/dynamicRoutes/dynamicRouteState';
import {
  MENU_TREE_LEGACY_STORAGE_KEY,
  getMenuCacheKey,
  readStoredMenuTree,
  writeStoredMenuTree,
} from '@/domain/dynamicRoutes/dynamicRouteMenu';

const { getAuthRoutesMock } = vi.hoisted(() => ({
  getAuthRoutesMock: vi.fn(),
}));

vi.mock('@/api/user', () => ({
  userApi: {
    getAuthRoutes: getAuthRoutesMock,
  },
}));

const ADMIN = { id: 1, username: 'admin', role: 'admin' };
const NORMAL = { id: 2, username: 'normal', role: 'normal' };

const ADMIN_NODES = [
  {
    menuCode: 'adminUsers',
    path: '/admin/users',
    routeName: 'adminUsers',
    title: '用户管理',
    componentCode: 'admin-user',
    roles: ['admin'],
    permissionCodes: ['admin:user:view'],
  },
];

const NORMAL_NODES = [
  {
    menuCode: 'normalSubmission',
    path: '/normal/submission',
    routeName: 'normalSubmission',
    title: '提交作业',
    componentCode: 'normal-submission',
    roles: ['normal'],
  },
  {
    menuCode: 'home',
    path: '/home',
    routeName: 'home',
    title: '首页',
    componentCode: 'normal-home',
  },
];

function setCurrentUser(user) {
  if (user) localStorage.setItem('userInfo', JSON.stringify(user));
  else localStorage.removeItem('userInfo');
}

function setToken(value = 'test-token') {
  if (value) localStorage.setItem('accessToken', value);
  else localStorage.removeItem('accessToken');
}

/**
 * 模拟 vue-router 的 addRoute/removeRoute/hasRoute/getRoutes：
 * - addRoute 返回 remover，重复 name 会抛错
 * - getRoutes 返回记录副本
 */
function createFakeRouter(initialRoutes = [], { throwOnRemover = false } = {}) {
  const records = new Map();
  const stats = { removerCalls: 0, addCalls: [], removeCalls: [] };

  const router = {
    addRoute(parentName, route) {
      if (route == null || route.path == null) throw new Error('invalid route');
      if (route.name && records.has(route.name)) {
        throw new Error(`duplicate route name: ${route.name}`);
      }
      const stored = { ...route, meta: { ...(route.meta || {}) } };
      records.set(route.name, stored);
      stats.addCalls.push({ parentName, name: route.name, path: route.path });
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        stats.removerCalls += 1;
        if (throwOnRemover) throw new Error('remover failed');
        records.delete(route.name);
      };
    },
    removeRoute(name) {
      stats.removeCalls.push(name);
      records.delete(name);
    },
    hasRoute(name) {
      return records.has(name);
    },
    getRoutes() {
      return Array.from(records.values()).map((route) => ({
        ...route,
        meta: { ...(route.meta || {}) },
      }));
    },
  };

  initialRoutes.forEach((route) => {
    records.set(route.name, { ...route, meta: { ...(route.meta || {}) } });
  });

  return { router, stats };
}

function createStaticRoutes() {
  return [
    { path: '/', name: 'mainLayout', component: () => null, meta: { requireAuth: true } },
    {
      path: '/home',
      name: 'home',
      component: () => 'static-home',
      meta: { title: '首页', requireAuth: true, staticFallback: true },
    },
    { path: '/404', name: 'notFound', component: () => null, meta: {} },
  ];
}

function dynamicRoute(name, path, meta = {}) {
  return {
    name,
    path,
    component: () => `dynamic-${name}`,
    meta: { title: name, ...meta },
  };
}

function storedMenuKeys() {
  const keys = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key && (key === 'menuTree' || key.startsWith('menuTree:'))) keys.push(key);
  }
  return keys.sort();
}

describe('[F05] 动态路由生命周期与注入/卸载', () => {
  beforeEach(() => {
    localStorage.clear();
    getAuthRoutesMock.mockReset();
    setCurrentUser(null);
    setToken(null);
    resetDynamicRouteState();
  });

  afterEach(() => {
    resetDynamicRouteState();
    getAuthRoutesMock.mockReset();
    localStorage.clear();
  });

  describe('injectRoutes / resetInjectedRoutes', () => {
    it('注入成功时保存 remover，resetInjectedRoutes 卸载动态路由且不影响静态公共路由', () => {
      const { router, stats } = createFakeRouter(createStaticRoutes());
      const added = injectRoutes(router, [
        dynamicRoute('adminUsers', 'admin/users'),
        dynamicRoute('adminProjects', 'admin/projects'),
      ]);

      expect(added).toEqual(['adminUsers', 'adminProjects']);
      expect(router.hasRoute('adminUsers')).toBe(true);
      expect(router.hasRoute('adminProjects')).toBe(true);
      expect(stats.addCalls.map((call) => call.parentName)).toEqual(['mainLayout', 'mainLayout']);
      // 静态公共路由保留
      expect(router.hasRoute('mainLayout')).toBe(true);
      expect(router.hasRoute('home')).toBe(true);
      expect(router.hasRoute('notFound')).toBe(true);

      const removed = resetInjectedRoutes(router);
      expect(removed).toBe(2);
      expect(stats.removerCalls).toBe(2);
      expect(router.hasRoute('adminUsers')).toBe(false);
      expect(router.hasRoute('adminProjects')).toBe(false);
      expect(router.hasRoute('mainLayout')).toBe(true);
      expect(router.hasRoute('home')).toBe(true);
      expect(router.hasRoute('notFound')).toBe(true);

      // 幂等：重复 reset 不重复调用 remover
      expect(resetInjectedRoutes(router)).toBe(0);
      expect(stats.removerCalls).toBe(2);
    });

    it('重复注入相同路由不产生名称/路径冲突，也不会重复 addRoute', () => {
      const { router, stats } = createFakeRouter(createStaticRoutes());
      const routes = [
        dynamicRoute('adminUsers', 'admin/users'),
        dynamicRoute('scoringProject', 'scoring/:projectId'),
      ];

      expect(() => injectRoutes(router, routes)).not.toThrow();
      expect(() => injectRoutes(router, routes)).not.toThrow();

      expect(stats.addCalls.map((call) => call.name)).toEqual(['adminUsers', 'scoringProject']);
      expect(router.getRoutes().filter((route) => route.name === 'adminUsers')).toHaveLength(1);
      expect(router.getRoutes().filter((route) => route.name === 'scoringProject')).toHaveLength(1);

      // 同路径不同名称的重复注入同样被跳过
      expect(injectRoutes(router, [dynamicRoute('adminUsersAlias', 'admin/users')])).toEqual([]);
      expect(router.hasRoute('adminUsersAlias')).toBe(false);

      resetInjectedRoutes(router);
      expect(router.hasRoute('adminUsers')).toBe(false);
    });

    it('动态路由覆盖静态兜底（staticFallback），reset 后恢复静态兜底路由', () => {
      const { router } = createFakeRouter(createStaticRoutes());
      const added = injectRoutes(router, [
        dynamicRoute('home', 'home', { title: '动态首页', roles: ['admin'] }),
      ]);
      expect(added).toEqual(['home']);

      // 动态路由已覆盖静态兜底
      const dynamicHome = router.getRoutes().find((route) => route.name === 'home');
      expect(dynamicHome.meta.roles).toEqual(['admin']);
      expect(dynamicHome.meta.staticFallback).toBeUndefined();
      expect(typeof dynamicHome.component).toBe('function');
      expect(dynamicHome.component()).toBe('dynamic-home');

      // 再次注入同一路由：跳过，不重复记录兜底快照
      expect(injectRoutes(router, [dynamicRoute('home', 'home', { roles: ['admin'] })])).toEqual([]);

      const removed = resetInjectedRoutes(router);
      expect(removed).toBe(1);
      expect(router.hasRoute('home')).toBe(true);
      expect(router.getRoutes().filter((route) => route.name === 'home')).toHaveLength(1);
      const restoredHome = router.getRoutes().find((route) => route.name === 'home');
      expect(restoredHome.meta.staticFallback).toBe(true);
      expect(restoredHome.meta.requireAuth).toBe(true);
      expect(restoredHome.component()).toBe('static-home');
    });

    it('同名静态兜底（路径不同）也会被动态路由覆盖并在 reset 后恢复', () => {
      const { router } = createFakeRouter([
        ...createStaticRoutes(),
        {
          path: '/profile',
          name: 'profile',
          component: () => 'static-profile',
          meta: { staticFallback: true },
        },
      ]);
      const added = injectRoutes(router, [dynamicRoute('profile', 'me', { roles: ['admin'] })]);
      expect(added).toEqual(['profile']);
      expect(router.getRoutes().find((route) => route.name === 'profile').path).toBe('me');

      resetInjectedRoutes(router);
      const restored = router.getRoutes().find((route) => route.name === 'profile');
      expect(restored.path).toBe('/profile');
      expect(restored.meta.staticFallback).toBe(true);
      expect(restored.component()).toBe('static-profile');
    });

    it('非静态兜底的已存在路由不会被覆盖', () => {
      const { router, stats } = createFakeRouter([
        ...createStaticRoutes(),
        { path: '/about', name: 'about', component: () => 'about', meta: {} },
      ]);
      const added = injectRoutes(router, [dynamicRoute('about', 'about')]);
      expect(added).toEqual([]);
      expect(stats.addCalls).toHaveLength(0);
      expect(router.getRoutes().find((route) => route.name === 'about').component()).toBe('about');
    });

    it('resetInjectedRoutes(router) 只清理指定 router；不传参时清理全部', () => {
      const { router: routerA } = createFakeRouter(createStaticRoutes());
      const { router: routerB } = createFakeRouter(createStaticRoutes());
      injectRoutes(routerA, [dynamicRoute('a-route', 'a')]);
      injectRoutes(routerB, [dynamicRoute('b-route', 'b')]);

      expect(resetInjectedRoutes(routerA)).toBe(1);
      expect(routerA.hasRoute('a-route')).toBe(false);
      expect(routerB.hasRoute('b-route')).toBe(true);

      expect(resetInjectedRoutes()).toBe(1);
      expect(routerB.hasRoute('b-route')).toBe(false);
    });

    it('remover 抛错时回退到 removeRoute(name)，仍能卸载动态路由', () => {
      const { router, stats } = createFakeRouter(createStaticRoutes(), { throwOnRemover: true });
      injectRoutes(router, [dynamicRoute('adminUsers', 'admin/users')]);
      expect(router.hasRoute('adminUsers')).toBe(true);

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        expect(resetInjectedRoutes(router)).toBe(1);
        expect(router.hasRoute('adminUsers')).toBe(false);
        expect(stats.removeCalls).toContain('adminUsers');
        expect(warnSpy).toHaveBeenCalled();
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('router 缺失/异常输入安全降级', () => {
      expect(() => injectRoutes(null, [dynamicRoute('x', 'x')])).not.toThrow();
      expect(injectRoutes(null, [])).toEqual([]);
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        expect(() => injectRoutes({}, [dynamicRoute('x', 'x')])).not.toThrow();
        expect(warnSpy).toHaveBeenCalled();
      } finally {
        warnSpy.mockRestore();
      }
      expect(() => resetInjectedRoutes()).not.toThrow();
    });

    it('resetDynamicRouteState 联动卸载已注入动态路由并恢复静态兜底、清空菜单缓存', () => {
      setCurrentUser(ADMIN);
      const { router } = createFakeRouter(createStaticRoutes());
      injectRoutes(router, [dynamicRoute('home', 'home', { roles: ['admin'] })]);
      setDynamicMenuTree(ADMIN_NODES);
      setDynamicRoutesReady(true);
      expect(router.getRoutes().find((route) => route.name === 'home').meta.staticFallback).toBeUndefined();

      resetDynamicRouteState();

      expect(router.hasRoute('home')).toBe(true);
      expect(router.getRoutes().find((route) => route.name === 'home').meta.staticFallback).toBe(true);
      expect(menuTree.value).toEqual([]);
      expect(routesReady.value).toBe(false);
      expect(readStoredMenuTree()).toEqual([]);
      expect(storedMenuKeys()).toEqual([]);
    });

    it('resetDynamicRouteState 幂等且无 router/无 window 时安全', () => {
      expect(typeof window).toBe('undefined');
      setCurrentUser(ADMIN);
      injectRoutes(createFakeRouter(createStaticRoutes()).router, [dynamicRoute('home', 'home')]);
      setDynamicMenuTree(ADMIN_NODES);
      setDynamicRoutesReady(true);

      expect(() => resetDynamicRouteState()).not.toThrow();
      expect(() => resetDynamicRouteState()).not.toThrow();
      expect(routesReady.value).toBe(false);
      expect(menuTree.value).toEqual([]);
    });
  });

  describe('bootstrapRoutesFromStorage', () => {
    it('无 token 时直接返回 false 且不注入路由', () => {
      const { router, stats } = createFakeRouter(createStaticRoutes());
      setCurrentUser(ADMIN);
      setDynamicMenuTree(ADMIN_NODES);
      setToken(null);

      expect(bootstrapRoutesFromStorage(router)).toBe(false);
      expect(stats.addCalls).toHaveLength(0);
      expect(router.hasRoute('adminUsers')).toBe(false);
    });

    it('按当前身份缓存恢复路由并水合菜单', () => {
      setCurrentUser(ADMIN);
      setToken();
      setDynamicMenuTree(ADMIN_NODES);
      const { router, stats } = createFakeRouter(createStaticRoutes());

      expect(bootstrapRoutesFromStorage(router)).toBe(true);
      expect(router.hasRoute('adminUsers')).toBe(true);
      expect(stats.addCalls[0].parentName).toBe('mainLayout');
      expect(menuTree.value).toEqual(ADMIN_NODES);
      expect(router.getRoutes().find((route) => route.name === 'adminUsers').meta.roles).toEqual([
        'admin',
      ]);
    });

    it('缓存身份与当前用户不一致时不恢复路由（管理员缓存不能被普通账号复用）', () => {
      setCurrentUser(ADMIN);
      setDynamicMenuTree(ADMIN_NODES);

      setCurrentUser(NORMAL);
      setToken();
      const { router, stats } = createFakeRouter(createStaticRoutes());

      expect(bootstrapRoutesFromStorage(router)).toBe(false);
      expect(stats.addCalls).toHaveLength(0);
      expect(router.hasRoute('adminUsers')).toBe(false);
      expect(menuTree.value).toEqual([]);
    });

    it('过期缓存不恢复且会被清理', () => {
      setCurrentUser(ADMIN);
      setToken();
      writeStoredMenuTree(ADMIN_NODES, { now: Date.now() - 25 * 60 * 60 * 1000 });
      const { router } = createFakeRouter(createStaticRoutes());

      expect(bootstrapRoutesFromStorage(router)).toBe(false);
      expect(router.hasRoute('adminUsers')).toBe(false);
      expect(localStorage.getItem(getMenuCacheKey(ADMIN))).toBeNull();
    });

    it('损坏缓存不恢复且会被清理', () => {
      setCurrentUser(ADMIN);
      setToken();
      localStorage.setItem(getMenuCacheKey(ADMIN), '{bad-json');
      const { router } = createFakeRouter(createStaticRoutes());

      expect(bootstrapRoutesFromStorage(router)).toBe(false);
      expect(router.hasRoute('adminUsers')).toBe(false);
      expect(localStorage.getItem(getMenuCacheKey(ADMIN))).toBeNull();
    });

    it('兼容旧版裸 menuTree 缓存：迁移后恢复路由并删除旧 key', () => {
      setCurrentUser(ADMIN);
      setToken();
      localStorage.setItem(MENU_TREE_LEGACY_STORAGE_KEY, JSON.stringify(ADMIN_NODES));
      const { router } = createFakeRouter(createStaticRoutes());

      expect(bootstrapRoutesFromStorage(router)).toBe(true);
      expect(router.hasRoute('adminUsers')).toBe(true);
      expect(localStorage.getItem(MENU_TREE_LEGACY_STORAGE_KEY)).toBeNull();
      expect(localStorage.getItem(getMenuCacheKey(ADMIN))).not.toBeNull();
      expect(readStoredMenuTree()).toEqual(ADMIN_NODES);
    });

    it('恢复前会卸载旧动态路由，避免新旧路由混杂', () => {
      setCurrentUser(ADMIN);
      setToken();
      setDynamicMenuTree(ADMIN_NODES);
      const { router, stats } = createFakeRouter(createStaticRoutes());
      injectRoutes(router, [dynamicRoute('staleRoute', 'stale/path')]);
      expect(router.hasRoute('staleRoute')).toBe(true);

      expect(bootstrapRoutesFromStorage(router)).toBe(true);
      expect(router.hasRoute('staleRoute')).toBe(false);
      expect(router.hasRoute('adminUsers')).toBe(true);
      expect(stats.removerCalls).toBe(1);
    });
  });

  describe('fetchAndInjectBackendRoutes', () => {
    it('无 token 时返回 false 且不请求后端', async () => {
      setToken(null);
      const { router } = createFakeRouter(createStaticRoutes());
      await expect(fetchAndInjectBackendRoutes(router)).resolves.toBe(false);
      expect(getAuthRoutesMock).not.toHaveBeenCalled();
    });

    it('合法路由树：返回 true，注入路由、写入菜单状态与当前身份缓存', async () => {
      setCurrentUser(ADMIN);
      setToken();
      getAuthRoutesMock.mockResolvedValue({ code: 200, data: ADMIN_NODES });
      const { router } = createFakeRouter(createStaticRoutes());

      await expect(fetchAndInjectBackendRoutes(router)).resolves.toBe(true);
      expect(getAuthRoutesMock).toHaveBeenCalledTimes(1);
      expect(router.hasRoute('adminUsers')).toBe(true);
      expect(menuTree.value).toEqual(ADMIN_NODES);
      expect(readStoredMenuTree()).toEqual(ADMIN_NODES);
      expect(JSON.parse(localStorage.getItem(getMenuCacheKey(ADMIN))).tree).toEqual(ADMIN_NODES);
      expect(router.hasRoute('mainLayout')).toBe(true);
      expect(router.hasRoute('notFound')).toBe(true);
    });

    it('兼容直接返回数组（未包装 { data }）', async () => {
      setCurrentUser(ADMIN);
      setToken();
      getAuthRoutesMock.mockResolvedValue(ADMIN_NODES);
      const { router } = createFakeRouter(createStaticRoutes());

      await expect(fetchAndInjectBackendRoutes(router)).resolves.toBe(true);
      expect(router.hasRoute('adminUsers')).toBe(true);
    });

    it('合法空数组：返回 true，卸载旧动态路由、清空旧菜单缓存且不回退旧菜单', async () => {
      setCurrentUser(ADMIN);
      setToken();
      getAuthRoutesMock.mockResolvedValueOnce({ code: 200, data: ADMIN_NODES });
      const { router } = createFakeRouter(createStaticRoutes());
      await fetchAndInjectBackendRoutes(router);
      expect(router.hasRoute('adminUsers')).toBe(true);
      // 模拟管理员覆盖了静态 home 兜底
      localStorage.setItem(MENU_TREE_LEGACY_STORAGE_KEY, JSON.stringify(ADMIN_NODES));

      getAuthRoutesMock.mockResolvedValueOnce({ code: 200, data: [] });
      await expect(fetchAndInjectBackendRoutes(router)).resolves.toBe(true);

      expect(getAuthRoutesMock).toHaveBeenCalledTimes(2);
      expect(router.hasRoute('adminUsers')).toBe(false);
      expect(menuTree.value).toEqual([]);
      expect(readStoredMenuTree()).toEqual([]);
      // 旧菜单/旧身份缓存全部清理，只保留当前身份空树
      expect(storedMenuKeys()).toEqual([getMenuCacheKey(ADMIN)]);
      expect(localStorage.getItem(MENU_TREE_LEGACY_STORAGE_KEY)).toBeNull();
      expect(JSON.parse(localStorage.getItem(getMenuCacheKey(ADMIN))).tree).toEqual([]);
    });

    it('空数组且此前覆盖过静态兜底路由时，卸载动态路由并恢复静态兜底', async () => {
      setCurrentUser(ADMIN);
      setToken();
      getAuthRoutesMock.mockResolvedValue({
        data: [
          {
            menuCode: 'home',
            path: '/home',
            routeName: 'home',
            title: '首页',
            componentCode: 'normal-home',
            roles: ['admin'],
          },
        ],
      });
      const { router } = createFakeRouter(createStaticRoutes());
      await fetchAndInjectBackendRoutes(router);
      expect(router.getRoutes().find((route) => route.name === 'home').meta.staticFallback).toBeUndefined();

      getAuthRoutesMock.mockResolvedValue({ data: [] });
      await expect(fetchAndInjectBackendRoutes(router)).resolves.toBe(true);

      const home = router.getRoutes().find((route) => route.name === 'home');
      expect(home.meta.staticFallback).toBe(true);
      expect(home.component()).toBe('static-home');
    });

    it('请求异常：返回 false，卸载旧动态路由并保留当前身份缓存供回退', async () => {
      setCurrentUser(ADMIN);
      setToken();
      // 先建立一次正常会话与缓存
      getAuthRoutesMock.mockResolvedValueOnce({ data: ADMIN_NODES });
      const { router } = createFakeRouter(createStaticRoutes());
      await fetchAndInjectBackendRoutes(router);
      expect(router.hasRoute('adminUsers')).toBe(true);

      getAuthRoutesMock.mockRejectedValueOnce(new Error('network down'));
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        await expect(fetchAndInjectBackendRoutes(router)).resolves.toBe(false);
        // 旧动态路由被卸载，避免失败后仍可访问旧账号路由
        expect(router.hasRoute('adminUsers')).toBe(false);
        // 缓存保留，菜单按当前身份重新水合
        expect(readStoredMenuTree()).toEqual(ADMIN_NODES);
        expect(menuTree.value).toEqual(ADMIN_NODES);

        // 上层回退：从缓存恢复路由
        expect(bootstrapRoutesFromStorage(router)).toBe(true);
        expect(router.hasRoute('adminUsers')).toBe(true);
      } finally {
        warnSpy.mockRestore();
      }
    });

    it.each([
      ['null data', { code: 200, data: null }],
      ['对象 data', { code: 200, data: { list: [] } }],
      ['字符串 data', 'unexpected'],
      ['空对象响应', {}],
    ])('非数组响应（%s）：返回 false 并触发失败清理', async (_label, response) => {
      setCurrentUser(ADMIN);
      setToken();
      getAuthRoutesMock.mockResolvedValue(response);
      const { router } = createFakeRouter(createStaticRoutes());
      injectRoutes(router, [dynamicRoute('staleAdminRoute', 'admin/stale')]);

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        await expect(fetchAndInjectBackendRoutes(router)).resolves.toBe(false);
        expect(router.hasRoute('staleAdminRoute')).toBe(false);
        // 失败不破坏已有缓存：若此前有合法缓存仍可回退
        expect(router.hasRoute('mainLayout')).toBe(true);
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('非数组失败时保留此前合法缓存，供上层 bootstrap 回退', async () => {
      setCurrentUser(ADMIN);
      setToken();
      getAuthRoutesMock.mockResolvedValueOnce({ data: ADMIN_NODES });
      const { router } = createFakeRouter(createStaticRoutes());
      await fetchAndInjectBackendRoutes(router);

      getAuthRoutesMock.mockResolvedValueOnce({ data: null });
      await expect(fetchAndInjectBackendRoutes(router)).resolves.toBe(false);
      expect(readStoredMenuTree()).toEqual(ADMIN_NODES);
      expect(bootstrapRoutesFromStorage(router)).toBe(true);
      expect(router.hasRoute('adminUsers')).toBe(true);
    });

    it('角色切换：普通账号重新拉取后旧管理员路由被卸载，缓存按身份隔离', async () => {
      setCurrentUser(ADMIN);
      setToken();
      getAuthRoutesMock.mockResolvedValueOnce({ data: ADMIN_NODES });
      const { router } = createFakeRouter(createStaticRoutes());
      await fetchAndInjectBackendRoutes(router);
      expect(router.hasRoute('adminUsers')).toBe(true);

      // 未显式 reset 的情况下切换到普通账号（例如重新登录）
      setCurrentUser(NORMAL);
      getAuthRoutesMock.mockResolvedValueOnce({ data: NORMAL_NODES });
      await expect(fetchAndInjectBackendRoutes(router)).resolves.toBe(true);

      expect(router.hasRoute('adminUsers')).toBe(false);
      expect(router.hasRoute('normalSubmission')).toBe(true);
      expect(readStoredMenuTree()).toEqual(NORMAL_NODES);

      // 管理员缓存仍在自己的身份下，不被普通账号覆盖；但普通账号无法读取
      setCurrentUser(ADMIN);
      expect(readStoredMenuTree()).toEqual(ADMIN_NODES);
      setCurrentUser(NORMAL);
      expect(readStoredMenuTree()).toEqual(NORMAL_NODES);
    });

    it('管理员 → 普通账号（空树）后旧管理员路由不可用，切回管理员也不会自动回流', async () => {
      setCurrentUser(ADMIN);
      setToken();
      getAuthRoutesMock.mockResolvedValueOnce({ data: ADMIN_NODES });
      const { router } = createFakeRouter(createStaticRoutes());
      await fetchAndInjectBackendRoutes(router);

      setCurrentUser(NORMAL);
      getAuthRoutesMock.mockResolvedValueOnce({ data: [] });
      await expect(fetchAndInjectBackendRoutes(router)).resolves.toBe(true);
      expect(router.hasRoute('adminUsers')).toBe(false);
      expect(readStoredMenuTree()).toEqual([]);

      setCurrentUser(ADMIN);
      expect(readStoredMenuTree()).toEqual([]);
      expect(bootstrapRoutesFromStorage(router)).toBe(false);
      expect(router.hasRoute('adminUsers')).toBe(false);
    });

    it('router 缺失时返回 false', async () => {
      setCurrentUser(ADMIN);
      setToken();
      await expect(fetchAndInjectBackendRoutes(null)).resolves.toBe(false);
      expect(getAuthRoutesMock).not.toHaveBeenCalled();
    });
  });

  describe('缓存隔离与 reset 的端到端联动', () => {
    it('缓存写入不改变路由权限元信息：转换后的 roles/permissionCodes 仍来自后端', async () => {
      setCurrentUser(ADMIN);
      setToken();
      getAuthRoutesMock.mockResolvedValue({ data: ADMIN_NODES });
      const { router } = createFakeRouter(createStaticRoutes());
      await fetchAndInjectBackendRoutes(router);

      const route = router.getRoutes().find((item) => item.name === 'adminUsers');
      expect(route.meta.roles).toEqual(['admin']);
      expect(route.meta.permissionCodes).toEqual(['admin:user:view']);

      // 缓存内容与后端菜单一致（不含额外权限放宽字段）
      const cache = JSON.parse(localStorage.getItem(getMenuCacheKey(ADMIN)));
      expect(cache.tree[0].roles).toEqual(['admin']);
    });

    it('resetDynamicRouteState 后缓存与路由全部清理，再以普通账号 bootstrap 无法拿到管理员缓存', async () => {
      setCurrentUser(ADMIN);
      setToken();
      getAuthRoutesMock.mockResolvedValue({ data: ADMIN_NODES });
      const { router } = createFakeRouter(createStaticRoutes());
      await fetchAndInjectBackendRoutes(router);

      resetDynamicRouteState();
      expect(router.hasRoute('adminUsers')).toBe(false);
      expect(storedMenuKeys()).toEqual([]);

      // 切换普通账号后从缓存恢复：不得复用管理员缓存
      setCurrentUser(NORMAL);
      expect(bootstrapRoutesFromStorage(router)).toBe(false);
      expect(router.hasRoute('adminUsers')).toBe(false);
    });
  });
});
