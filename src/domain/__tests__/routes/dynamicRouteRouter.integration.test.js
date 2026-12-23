/**
 * F05 集成测试：真实 vue-router（memory history）+ 动态路由生命周期
 * 模拟 router/index.js 的“守卫内注入 + 404 重入 + 权限校验”流程，验证：
 * - 刷新深链接（含查询参数）与 404 行为
 * - 嵌套/参数路径
 * - 重复注入不产生冲突
 * - 管理员退出/切换普通账号后旧动态路由不可访问（含静态兜底恢复）
 * - 缓存不能绕过权限（角色与权限码仍由守卫校验）
 * - 静态公共路由不受影响
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import {
  bootstrapRoutesFromStorage,
  fetchAndInjectBackendRoutes,
  injectRoutes,
  resetInjectedRoutes,
} from '@/router/permission';
import { mapComponent } from '@/router/routeMap';
import { convertBackendNodes } from '../../dynamicRoutes/dynamicRouteConverter';
import {
  menuTree,
  resetDynamicRouteState,
  routesReady,
  setDynamicRoutesReady,
} from '../../dynamicRoutes/dynamicRouteState';
import {
  getMenuCacheKey,
  readStoredMenuTree,
  writeStoredMenuTree,
} from '../../dynamicRoutes/dynamicRouteMenu';
import {
  canAccessRouteByPermissions,
  canAccessRouteByRoles,
} from '../../auth/permission';

const { getAuthRoutesMock } = vi.hoisted(() => ({
  getAuthRoutesMock: vi.fn(),
}));

vi.mock('@/api/user', () => ({
  userApi: {
    getAuthRoutes: getAuthRoutesMock,
  },
}));

// 集成测试聚焦路由生命周期；真实 routeMap 的 componentCode 映射到 .vue 懒加载模块，
// 在 node 测试环境无法解析，这里用等价的同步组件替换映射函数（真实映射与未知组件诊断由
// routeMapDiagnostics.test.js 覆盖）。
vi.mock('@/router/routeMap', () => {
  const makeComponent = (code) => ({ name: `Stub:${code}`, render: () => null });
  return {
    mapComponent: (code) => (code ? makeComponent(code) : null),
    default: { mapComponent: (code) => (code ? makeComponent(code) : null) },
  };
});

const Dummy = { name: 'Dummy', render: () => null };
const Layout = { name: 'Layout', render: () => null };
const StaticHome = { name: 'StaticHome', render: () => null };

const ADMIN_USER = {
  id: 1,
  username: 'admin',
  role: 'admin',
  permissions: ['admin:user:view'],
};
const NORMAL_USER = {
  id: 2,
  username: 'normal',
  role: 'normal',
  permissions: ['menu:home:view', 'normal:submission:view'],
};
const SCORER_USER = {
  id: 3,
  username: 'scorer',
  role: 'scorer',
  permissions: ['scoring:submit'],
};

const ADMIN_NODES = [
  {
    menuCode: 'home',
    path: '/home',
    routeName: 'home',
    title: '首页',
    componentCode: 'normal-home',
    roles: ['admin'],
  },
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
];

const SCORER_NODES = [
  {
    menuCode: 'scoringRoot',
    path: '/scoring',
    routeName: 'scoringRoot',
    title: '打分管理',
    roles: ['scorer'],
    children: [
      {
        menuCode: 'projectScoring',
        path: ':projectId',
        routeName: 'projectScoring',
        title: '项目打分',
        componentCode: 'normal-project-scoring',
        roles: ['scorer'],
        permissionCodes: ['scoring:submit'],
      },
    ],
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

function readToken() {
  return localStorage.getItem('accessToken') || localStorage.getItem('token') || '';
}

function createStaticRoutes() {
  return [
    { path: '/login', name: 'login', component: Dummy, meta: { title: '登录', requireAuth: false } },
    {
      path: '/',
      name: 'mainLayout',
      component: Layout,
      meta: { requireAuth: true },
      redirect: '/home',
      children: [
        {
          path: 'home',
          name: 'home',
          component: StaticHome,
          meta: { title: '首页', requireAuth: true, staticFallback: true },
        },
        {
          path: 'normal/submission',
          name: 'normal-submission',
          component: Dummy,
          meta: { title: '提交作业', requireAuth: true, staticFallback: true },
        },
      ],
    },
    { path: '/403', name: 'forbidden', component: Dummy, meta: { title: '无权限', requireAuth: false } },
    { path: '/404', name: 'notFound', component: Dummy, meta: { title: '页面不存在', requireAuth: false } },
    { path: '/:pathMatch(.*)*', redirect: '/404' },
  ];
}

/**
 * 构造与 router/index.js 等价语义的测试路由器：
 * - 未 ready 且有 token：拉取后端路由，失败回退缓存
 * - 注入完成后若当前落在 404，则带 query/hash 重入
 * - requireAuth 路由校验登录态、角色与权限码
 */
function createHarness() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: createStaticRoutes(),
  });
  let currentUser = null;

  router.beforeEach(async (to) => {
    if (!routesReady.value && readToken()) {
      let injected = false;
      try {
        injected = await fetchAndInjectBackendRoutes(router);
      } catch {
        injected = false;
      }
      if (!injected) {
        try {
          bootstrapRoutesFromStorage(router);
        } catch {
          // ignore
        }
      }
      setDynamicRoutesReady(true);

      const isNotFound = to.matched.length === 0 || to.matched.some((record) => record?.name === 'notFound');
      if (isNotFound) {
        const target = to.redirectedFrom?.fullPath || to.fullPath;
        return { path: target, query: to.query, hash: to.hash, replace: true };
      }
    }

    if (to.meta?.requireAuth) {
      if (!currentUser) return `/login?redirect=${encodeURIComponent(to.fullPath)}`;
      if (!canAccessRouteByRoles(to.meta.roles, currentUser.role)) return '/403';
      if (!canAccessRouteByPermissions(to.meta.permissionCodes, currentUser.permissions)) {
        return '/403';
      }
    }
    return true;
  });

  return {
    router,
    setUser(user) {
      currentUser = user
        ? { role: user.role || '', permissions: user.permissions || [] }
        : null;
    },
  };
}

function loginAs(user, { identityUser = user } = {}) {
  setCurrentUser(identityUser);
  setToken();
}

describe('[F05][集成] 真实 router：动态路由生命周期、刷新与权限', () => {
  beforeEach(() => {
    localStorage.clear();
    getAuthRoutesMock.mockReset();
    resetDynamicRouteState();
  });

  afterEach(() => {
    resetDynamicRouteState();
    getAuthRoutesMock.mockReset();
    localStorage.clear();
  });

  it('刷新深链接：先落在 404，注入后自动重入并保留路径、命名路由与查询参数', async () => {
    loginAs(ADMIN_USER);
    getAuthRoutesMock.mockResolvedValue({ code: 200, data: ADMIN_NODES });
    const { router, setUser } = createHarness();
    setUser(ADMIN_USER);

    await router.push('/admin/users?tab=2&page=3');

    const route = router.currentRoute.value;
    expect(route.name).toBe('adminUsers');
    expect(route.path).toBe('/admin/users');
    expect(route.query).toEqual({ tab: '2', page: '3' });
    expect(route.fullPath).toBe('/admin/users?tab=2&page=3');
    expect(route.matched.map((record) => record.name)).toEqual(['mainLayout', 'adminUsers']);
    expect(getAuthRoutesMock).toHaveBeenCalledTimes(1);
    expect(routesReady.value).toBe(true);

    // 静态公共路由与布局壳保留
    expect(router.hasRoute('mainLayout')).toBe(true);
    expect(router.hasRoute('login')).toBe(true);
    expect(router.hasRoute('notFound')).toBe(true);
    expect(router.hasRoute('forbidden')).toBe(true);
    // 管理员动态 home 覆盖了静态兜底
    expect(router.getRoutes().find((record) => record.name === 'home').meta.roles).toEqual(['admin']);
  });

  it('刷新时后端不可用：从当前身份缓存恢复动态路由并正确打开深链接（含 query）', async () => {
    // 第一次登录建立缓存
    loginAs(ADMIN_USER);
    getAuthRoutesMock.mockResolvedValueOnce({ code: 200, data: ADMIN_NODES });
    const first = createHarness();
    first.setUser(ADMIN_USER);
    await first.router.push('/admin/users');
    expect(first.router.currentRoute.value.name).toBe('adminUsers');
    expect(readStoredMenuTree()).toEqual(ADMIN_NODES);

    // 模拟页面刷新：新 router、路由为空、后端异常，但有当前身份缓存
    setDynamicRoutesReady(false);
    getAuthRoutesMock.mockRejectedValueOnce(new Error('service unavailable'));
    const second = createHarness();
    second.setUser(ADMIN_USER);
    await second.router.push('/admin/users?tab=9&from=refresh');

    const route = second.router.currentRoute.value;
    expect(route.name).toBe('adminUsers');
    expect(route.path).toBe('/admin/users');
    expect(route.query).toEqual({ tab: '9', from: 'refresh' });
    expect(route.matched.map((record) => record.name)).toEqual(['mainLayout', 'adminUsers']);
    expect(getAuthRoutesMock).toHaveBeenCalledTimes(2);
    expect(routesReady.value).toBe(true);
    expect(menuTree.value).toEqual(ADMIN_NODES);
  });

  it('嵌套分组 + 动态参数路径：可访问并正确解析 params/query', async () => {
    loginAs(SCORER_USER);
    getAuthRoutesMock.mockResolvedValue({ data: SCORER_NODES });
    const { router, setUser } = createHarness();
    setUser(SCORER_USER);

    await router.push('/scoring/42?tab=1&from=list');

    const route = router.currentRoute.value;
    expect(route.name).toBe('projectScoring');
    expect(route.path).toBe('/scoring/42');
    expect(route.params).toEqual({ projectId: '42' });
    expect(route.query).toEqual({ tab: '1', from: 'list' });
    expect(route.matched.map((record) => record.name)).toEqual(['mainLayout', 'projectScoring']);

    // 分组节点本身不生成路由记录，但子路由完整路径正确
    expect(router.hasRoute('scoringRoot')).toBe(false);
    expect(router.getRoutes().find((record) => record.name === 'projectScoring').path).toBe(
      '/scoring/:projectId',
    );
  });

  it('重复注入不产生名称/路径冲突；reset 后动态路由被卸载且静态兜底恢复', async () => {
    loginAs(ADMIN_USER);
    getAuthRoutesMock.mockResolvedValue({ data: ADMIN_NODES });
    const { router, setUser } = createHarness();
    setUser(ADMIN_USER);
    await router.push('/home');
    expect(router.currentRoute.value.name).toBe('home');

    const before = router.getRoutes().length;
    const records = convertBackendNodes(ADMIN_NODES, mapComponent);
    // 同一套记录重复注入：全部被跳过，不新增记录、不抛错
    expect(injectRoutes(router, records)).toEqual([]);
    expect(injectRoutes(router, records)).toEqual([]);
    expect(router.getRoutes().length).toBe(before);
    expect(router.getRoutes().filter((record) => record.name === 'adminUsers')).toHaveLength(1);

    // 导航到动态路由正常
    await router.push('/admin/users');
    expect(router.currentRoute.value.name).toBe('adminUsers');

    // reset 卸载动态路由并恢复静态 home 兜底
    expect(resetInjectedRoutes(router)).toBe(2);
    const home = router.getRoutes().find((record) => record.name === 'home');
    expect(home.meta.staticFallback).toBe(true);
    expect(home.components.default).toBe(StaticHome);
    expect(router.hasRoute('adminUsers')).toBe(false);
    expect(router.getRoutes().filter((record) => record.name === 'home')).toHaveLength(1);

    // 卸载后旧动态路径不再可访问（routesReady 仍为 true，直接走 404）
    await router.push('/admin/users');
    expect(router.currentRoute.value.name).toBe('notFound');
    expect(router.currentRoute.value.path).toBe('/404');
  });

  it('404 行为：未知路径经兜底跳转 /404，重入不会重复拉取路由或死循环', async () => {
    loginAs(ADMIN_USER);
    getAuthRoutesMock.mockResolvedValue({ data: ADMIN_NODES });
    const { router, setUser } = createHarness();
    setUser(ADMIN_USER);

    await router.push('/definitely-missing?keep=1');
    expect(router.currentRoute.value.name).toBe('notFound');
    expect(router.currentRoute.value.path).toBe('/404');
    expect(router.currentRoute.value.query).toEqual({ keep: '1' });
    expect(getAuthRoutesMock).toHaveBeenCalledTimes(1);

    // 已就绪后未知路径直接 404，不再次拉取后端路由
    await router.push('/another-missing');
    expect(router.currentRoute.value.path).toBe('/404');
    expect(getAuthRoutesMock).toHaveBeenCalledTimes(1);

    // 已就绪后正常动态路由仍可直接访问
    await router.push('/admin/users?tab=1');
    expect(router.currentRoute.value.name).toBe('adminUsers');
    expect(router.currentRoute.value.query).toEqual({ tab: '1' });
  });

  it('合法空树：守卫视为成功、不回退旧菜单或旧缓存，深链接落到 404 且只拉取一次', async () => {
    loginAs(ADMIN_USER);
    getAuthRoutesMock.mockResolvedValueOnce({ code: 200, data: [] });
    const { router, setUser } = createHarness();
    setUser(ADMIN_USER);

    await router.push('/admin/users?tab=1');

    expect(router.currentRoute.value.path).toBe('/404');
    expect(router.currentRoute.value.query).toEqual({ tab: '1' });
    expect(router.hasRoute('adminUsers')).toBe(false);
    expect(menuTree.value).toEqual([]);
    expect(readStoredMenuTree()).toEqual([]);
    expect(getAuthRoutesMock).toHaveBeenCalledTimes(1);
    expect(routesReady.value).toBe(true);
    // 静态兜底首页仍可用
    expect(router.getRoutes().find((record) => record.name === 'home').meta.staticFallback).toBe(
      true,
    );
    await router.push('/home');
    expect(router.currentRoute.value.name).toBe('home');
  });

  it('管理员退出/切换普通账号后旧动态路由不可访问，普通账号路由正常', async () => {
    loginAs(ADMIN_USER);
    getAuthRoutesMock.mockResolvedValueOnce({ data: ADMIN_NODES });
    const { router, setUser } = createHarness();
    setUser(ADMIN_USER);
    await router.push('/admin/users');
    expect(router.currentRoute.value.name).toBe('adminUsers');

    // 管理员退出（等价 clearUserStore → resetDynamicRouteState），随后普通账号登录
    resetDynamicRouteState();
    expect(router.hasRoute('adminUsers')).toBe(false);
    const restoredHome = router.getRoutes().find((record) => record.name === 'home');
    expect(restoredHome.meta.staticFallback).toBe(true);
    expect(restoredHome.components.default).toBe(StaticHome);
    expect(readStoredMenuTree()).toEqual([]);

    setCurrentUser(NORMAL_USER);
    setToken();
    setUser(NORMAL_USER);
    getAuthRoutesMock.mockResolvedValueOnce({ data: NORMAL_NODES });

    // 普通账号尝试访问旧管理员路由：先触发重新注入，再落到 404
    await router.push('/admin/users');
    expect(router.currentRoute.value.path).toBe('/404');
    expect(router.hasRoute('adminUsers')).toBe(false);
    expect(router.resolve('/admin/users').name).not.toBe('adminUsers');
    expect(getAuthRoutesMock).toHaveBeenCalledTimes(2);

    // 普通账号自己的动态路由可访问
    await router.push('/normal/submission');
    expect(router.currentRoute.value.name).toBe('normalSubmission');
    expect(readStoredMenuTree()).toEqual(NORMAL_NODES);
    // 退出时 reset 已清理全部身份菜单缓存；普通账号会话只写入自己的缓存
    expect(localStorage.getItem(getMenuCacheKey(ADMIN_USER))).toBeNull();
    expect(localStorage.getItem(getMenuCacheKey(NORMAL_USER))).not.toBeNull();
    expect(JSON.parse(localStorage.getItem(getMenuCacheKey(NORMAL_USER))).tree).toEqual(
      NORMAL_NODES,
    );
  });

  it('缓存不能绕过权限：即使普通账号身份下缓存了管理员路由，守卫仍按 roles 拒绝', async () => {
    setCurrentUser(NORMAL_USER);
    setToken();
    const tamperedTree = [
      {
        menuCode: 'adminSecret',
        path: '/admin/secret',
        routeName: 'adminSecret',
        title: '机密页面',
        componentCode: 'admin-user',
        roles: ['admin'],
        permissionCodes: ['admin:secret:view'],
      },
    ];
    // 模拟同身份缓存被写入一条管理员路由
    expect(writeStoredMenuTree(tamperedTree)).toBe(true);

    // 后端不可用，走缓存恢复
    getAuthRoutesMock.mockRejectedValueOnce(new Error('offline'));
    const { router, setUser } = createHarness();
    setUser(NORMAL_USER);

    await router.push('/admin/secret?x=1');

    // 路由确实被缓存恢复并注入（未崩溃），但守卫依据 meta 权限拒绝访问
    expect(router.hasRoute('adminSecret')).toBe(true);
    expect(router.currentRoute.value.path).toBe('/403');
    expect(router.currentRoute.value.name).toBe('forbidden');
    // 缓存没有篡改/放宽路由权限元信息
    const route = router.getRoutes().find((record) => record.name === 'adminSecret');
    expect(route.meta.roles).toEqual(['admin']);
    expect(route.meta.permissionCodes).toEqual(['admin:secret:view']);
    expect(canAccessRouteByRoles(route.meta.roles, NORMAL_USER.role)).toBe(false);
    expect(canAccessRouteByPermissions(route.meta.permissionCodes, NORMAL_USER.permissions)).toBe(
      false,
    );
  });

  it('缓存不能绕过权限：角色匹配但权限码不足时仍返回 403', async () => {
    loginAs(NORMAL_USER);
    const routeNode = {
      menuCode: 'normalSecret',
      path: '/normal/secret',
      routeName: 'normalSecret',
      title: '权限页面',
      componentCode: 'normal-home',
      roles: ['normal'],
      permissionCodes: ['admin:only:perm'],
    };
    getAuthRoutesMock.mockResolvedValue({ data: [routeNode] });
    const { router, setUser } = createHarness();
    // 角色匹配 normal，但用户权限不含 admin:only:perm
    setUser({ role: 'normal', permissions: ['menu:home:view'] });

    await router.push('/normal/secret');
    expect(router.currentRoute.value.path).toBe('/403');
    expect(router.currentRoute.value.name).toBe('forbidden');
    expect(router.hasRoute('normalSecret')).toBe(true);
  });

  it('未登录访问受保护深链接会跳转登录页，登录页等公共路由不受动态路由影响', async () => {
    // 无 token：不请求后端动态路由
    setToken(null);
    setCurrentUser(null);
    const { router, setUser } = createHarness();
    setUser(null);

    await router.push('/login');
    expect(router.currentRoute.value.name).toBe('login');
    expect(getAuthRoutesMock).not.toHaveBeenCalled();

    await router.push('/home');
    expect(router.currentRoute.value.path).toBe('/login');
    expect(router.currentRoute.value.query.redirect).toBe('/home');
    expect(getAuthRoutesMock).not.toHaveBeenCalled();

    await router.push('/404');
    expect(router.currentRoute.value.name).toBe('notFound');
  });

  it('退出并 reset 后静态公共路由仍完整可用', async () => {
    loginAs(ADMIN_USER);
    getAuthRoutesMock.mockResolvedValue({ data: ADMIN_NODES });
    const { router, setUser } = createHarness();
    setUser(ADMIN_USER);
    await router.push('/admin/users');

    resetDynamicRouteState();
    setToken(null);
    setCurrentUser(null);
    setUser(null);

    for (const name of ['mainLayout', 'login', 'notFound', 'forbidden']) {
      expect(router.hasRoute(name)).toBe(true);
    }
    const home = router.getRoutes().find((record) => record.name === 'home');
    expect(home.meta.staticFallback).toBe(true);

    await router.push('/login');
    expect(router.currentRoute.value.name).toBe('login');
    await router.push('/definitely-missing');
    expect(router.currentRoute.value.path).toBe('/404');
  });

  it('重置后再次登录：缓存与路由均按新会话重新建立', async () => {
    loginAs(ADMIN_USER);
    getAuthRoutesMock.mockResolvedValueOnce({ data: ADMIN_NODES });
    const { router, setUser } = createHarness();
    setUser(ADMIN_USER);
    await router.push('/admin/users?tab=1');
    expect(router.currentRoute.value.query).toEqual({ tab: '1' });

    resetDynamicRouteState();
    setUser(null);

    // 同一 router 上重新登录管理员（新会话）
    loginAs(ADMIN_USER);
    setUser(ADMIN_USER);
    getAuthRoutesMock.mockResolvedValueOnce({ data: ADMIN_NODES });
    await router.push('/admin/users?tab=2');
    expect(router.currentRoute.value.name).toBe('adminUsers');
    expect(router.currentRoute.value.query).toEqual({ tab: '2' });
    expect(router.hasRoute('adminUsers')).toBe(true);
    expect(readStoredMenuTree()).toEqual(ADMIN_NODES);
    expect(getAuthRoutesMock).toHaveBeenCalledTimes(2);
  });
});
