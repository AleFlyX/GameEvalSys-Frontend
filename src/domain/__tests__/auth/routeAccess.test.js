import { describe, expect, it, vi } from 'vitest';

import {
  buildLoginRedirect,
  getLoginPageRedirect,
  hasRouteAccess,
  resolveAuthAccess,
  resolveUserRoles,
} from '../../auth/routeAccess';

const makeStore = (overrides = {}) => ({
  isLogin: true,
  role: 'admin',
  roles: ['admin'],
  userInfo: { id: 1, role: 'admin' },
  permissions: [],
  profileStatus: 'loaded',
  ...overrides,
});

const protectedRoute = (meta = {}, path = '/home') => ({
  path,
  fullPath: path,
  meta: { requireAuth: true, ...meta },
});

describe('auth routeAccess 路由访问决策（F04）', () => {
  describe('buildLoginRedirect / getLoginPageRedirect', () => {
    it('未登录跳转登录页并携带 redirect', () => {
      expect(buildLoginRedirect({ fullPath: '/home' })).toBe('/login?redirect=/home');
      expect(buildLoginRedirect({ fullPath: '/admin/user?page=2' })).toBe('/login?redirect=/admin/user?page=2');
      expect(buildLoginRedirect({ path: '/home' })).toBe('/login?redirect=/home');
      expect(buildLoginRedirect({ fullPath: '/login' })).toBe('/login');
      expect(buildLoginRedirect(null)).toBe('/login');
    });

    it('/login 已登录跳转仅依赖 isLogin，不依赖 profileStatus', () => {
      const loginRoute = { path: '/login', meta: { requireAuth: false } };
      expect(getLoginPageRedirect(loginRoute, { isLogin: true, profileStatus: 'idle' })).toBe('/home');
      expect(getLoginPageRedirect(loginRoute, { isLogin: true, profileStatus: 'failed' })).toBe('/home');
      expect(getLoginPageRedirect(loginRoute, { isLogin: true, profileStatus: 'loading' })).toBe('/home');
      expect(getLoginPageRedirect(loginRoute, { isLogin: false })).toBeNull();
      expect(getLoginPageRedirect({ path: '/home' }, { isLogin: true })).toBeNull();
    });
  });

  describe('resolveUserRoles', () => {
    it('优先 store.roles，其次 userInfo.roles，再回退 userInfo.role/userRole', () => {
      expect(resolveUserRoles({ roles: ['super_admin'], userInfo: { role: 'admin' } })).toEqual(['super_admin']);
      expect(resolveUserRoles({ roles: [], userInfo: { roles: ['scorer'], role: 'admin' } })).toEqual(['scorer']);
      expect(resolveUserRoles({ roles: [], userInfo: { role: 'admin' } })).toEqual(['admin']);
      expect(resolveUserRoles({ userRole: 'normal' })).toEqual(['normal']);
      expect(resolveUserRoles({})).toEqual([]);
    });
  });

  describe('hasRouteAccess 纯函数', () => {
    it('公共路由（requireAuth 非 true）直接允许', () => {
      expect(hasRouteAccess({ path: '/about', meta: { requireAuth: false } }, { isLogin: false })).toEqual({ allow: true });
      expect(hasRouteAccess({ path: '/login', meta: {} }, { isLogin: false })).toEqual({ allow: true });
      expect(hasRouteAccess(null, {})).toEqual({ allow: true });
    });

    it('受保护路由未登录 → 跳转登录页并提示', () => {
      const result = hasRouteAccess(protectedRoute(), { isLogin: false, profileStatus: 'idle' });
      expect(result).toMatchObject({
        allow: false,
        reason: 'unauthenticated',
        redirect: '/login?redirect=/home',
        message: '请先登录',
      });
    });

    it('profile 加载中（loading）→ 返回 wait，不直接放行也不误判拒绝', () => {
      const result = hasRouteAccess(protectedRoute(), makeStore({ profileStatus: 'loading' }));
      expect(result).toMatchObject({ allow: false, wait: true, reason: 'profile-loading' });
    });

    it.each(['idle', 'failed', undefined, null])(
      'profile 非 loaded（%s）→ 拒绝并重定向 /403',
      (status) => {
        const result = hasRouteAccess(protectedRoute(), makeStore({ profileStatus: status }));
        expect(result).toMatchObject({
          allow: false,
          reason: 'profile-not-ready',
          redirect: '/403',
        });
        expect(result.message).toBeTruthy();
      },
    );

    it('profile 已加载且路由无角色/权限要求 → 允许（含空权限用户）', () => {
      expect(hasRouteAccess(protectedRoute(), makeStore({ permissions: [] }))).toEqual({ allow: true });
      expect(hasRouteAccess(protectedRoute({ roles: [], permissionCodes: [] }), makeStore({ permissions: [] }))).toEqual({
        allow: true,
      });
    });

    it('角色校验：meta.roles 使用 profile.roles / role 匹配，不匹配拒绝', () => {
      const route = protectedRoute({ roles: ['admin', 'super_admin'] });
      expect(hasRouteAccess(route, makeStore({ roles: ['super_admin'], userInfo: { role: 'super_admin' } }))).toEqual({
        allow: true,
      });
      expect(hasRouteAccess(route, makeStore({ roles: ['admin'], userInfo: { role: 'admin' } }))).toEqual({ allow: true });
      expect(
        hasRouteAccess(route, makeStore({ roles: ['scorer'], userInfo: { role: 'scorer' } })),
      ).toMatchObject({ allow: false, reason: 'role', redirect: '/403', message: '无权访问该页面' });

      // 用户角色缺失且路由有角色要求 → 拒绝
      const noRoleStore = makeStore({ roles: [], userInfo: { role: '' }, userRole: '' });
      expect(hasRouteAccess(route, noRoleStore)).toMatchObject({ allow: false, reason: 'role', redirect: '/403' });
    });

    it('权限 any 语义（permissionCodes）：有任一允许、空用户权限拒绝、无要求允许', () => {
      const route = protectedRoute({ permissionCodes: ['menu:a:view', 'menu:b:view'] });
      expect(hasRouteAccess(route, makeStore({ permissions: ['menu:b:view'] }))).toEqual({ allow: true });
      expect(hasRouteAccess(route, makeStore({ permissions: ['menu:c:view'] }))).toMatchObject({
        allow: false,
        reason: 'permission',
        redirect: '/403',
        message: '无权访问该页面',
      });
      expect(hasRouteAccess(route, makeStore({ permissions: [] }))).toMatchObject({
        allow: false,
        reason: 'permission',
        redirect: '/403',
      });
      expect(hasRouteAccess(route, makeStore({ permissions: undefined }))).toMatchObject({
        allow: false,
        reason: 'permission',
        redirect: '/403',
      });
    });

    it('权限 all 语义（permissionCodesAll / permissionsAll）：必须全部拥有', () => {
      const allRoute = protectedRoute({ permissionCodesAll: ['menu:a:view', 'menu:b:view'] });
      expect(hasRouteAccess(allRoute, makeStore({ permissions: ['menu:a:view', 'menu:b:view'] }))).toEqual({ allow: true });
      expect(hasRouteAccess(allRoute, makeStore({ permissions: ['menu:a:view'] }))).toMatchObject({
        allow: false,
        reason: 'permission',
        redirect: '/403',
      });

      const aliasRoute = protectedRoute({ permissionsAll: ['menu:a:view', 'menu:b:view'] });
      expect(hasRouteAccess(aliasRoute, makeStore({ permissions: ['menu:a:view', 'menu:b:view'] }))).toEqual({ allow: true });
      expect(hasRouteAccess(aliasRoute, makeStore({ permissions: ['menu:b:view'] }))).toMatchObject({
        allow: false,
        reason: 'permission',
      });
    });

    it('any 与 all 同时存在时必须同时满足', () => {
      const route = protectedRoute({
        permissionCodes: ['menu:any:view'],
        permissionCodesAll: ['menu:a:view', 'menu:b:view'],
      });
      expect(
        hasRouteAccess(route, makeStore({ permissions: ['menu:any:view', 'menu:a:view', 'menu:b:view'] })),
      ).toEqual({ allow: true });
      // any 满足，all 不满足
      expect(hasRouteAccess(route, makeStore({ permissions: ['menu:any:view'] }))).toMatchObject({
        allow: false,
        reason: 'permission',
      });
      // all 满足，any 不满足
      expect(hasRouteAccess(route, makeStore({ permissions: ['menu:a:view', 'menu:b:view'] }))).toMatchObject({
        allow: false,
        reason: 'permission',
      });
    });

    it('角色与权限同时要求时均需满足（任一失败即拒绝）', () => {
      const route = protectedRoute({ roles: ['admin'], permissionCodes: ['menu:admin:view'] });
      expect(hasRouteAccess(route, makeStore({ roles: ['admin'], permissions: ['menu:admin:view'] }))).toEqual({
        allow: true,
      });
      expect(hasRouteAccess(route, makeStore({ roles: ['normal'], permissions: ['menu:admin:view'] }))).toMatchObject({
        allow: false,
        reason: 'role',
        redirect: '/403',
      });
      expect(hasRouteAccess(route, makeStore({ roles: ['admin'], permissions: ['menu:user:view'] }))).toMatchObject({
        allow: false,
        reason: 'permission',
        redirect: '/403',
      });
    });

    it.each(['super_admin', 'admin', 'scorer', 'normal'])(
      '四角色（%s）在 profile 水合后按 meta.roles + permissionCodes 放行',
      async (role) => {
        const ensureProfile = vi.fn(async () => ({ id: 1, role }));
        const store = makeStore({
          roles: [role],
          userInfo: { id: 1, role },
          permissions: ['menu:home:view'],
          profileStatus: 'loaded',
          ensureProfile,
        });
        const route = protectedRoute({ roles: [role], permissionCodes: ['menu:home:view'] });
        expect(hasRouteAccess(route, store)).toEqual({ allow: true });
        await expect(resolveAuthAccess(route, store)).resolves.toEqual({ allow: true });
        expect(ensureProfile).toHaveBeenCalledTimes(1);
      },
    );
  });

  describe('resolveAuthAccess 异步守卫决策', () => {
    it('公共路由不调用 ensureProfile', async () => {
      const ensureProfile = vi.fn();
      const store = makeStore({ isLogin: true, profileStatus: 'idle', ensureProfile });
      const result = await resolveAuthAccess({ path: '/about', fullPath: '/about', meta: { requireAuth: false } }, store);
      expect(result).toEqual({ allow: true });
      expect(ensureProfile).not.toHaveBeenCalled();
    });

    it('/login 已登录时直接跳转 /home，不等待/不触发 profile 水合', async () => {
      const ensureProfile = vi.fn();
      const store = makeStore({ isLogin: true, profileStatus: 'failed', ensureProfile });
      const result = await resolveAuthAccess({ path: '/login', fullPath: '/login', meta: { requireAuth: false } }, store);
      expect(result).toEqual({
        allow: false,
        reason: 'already-authenticated',
        redirect: '/home',
        message: null,
      });
      expect(ensureProfile).not.toHaveBeenCalled();
    });

    it('受保护路由未登录：不调用 ensureProfile，跳转登录页', async () => {
      const ensureProfile = vi.fn();
      const store = makeStore({ isLogin: false, profileStatus: 'idle', ensureProfile });
      const result = await resolveAuthAccess(protectedRoute(), store);
      expect(result).toMatchObject({
        allow: false,
        reason: 'unauthenticated',
        redirect: '/login?redirect=/home',
        message: '请先登录',
      });
      expect(ensureProfile).not.toHaveBeenCalled();
    });

    it('受保护路由已登录：先 ensureProfile 水合，再按角色/权限放行', async () => {
      const state = makeStore({ profileStatus: 'idle', permissions: [] });
      const ensureProfile = vi.fn(async () => {
        state.profileStatus = 'loaded';
        state.permissions = ['menu:home:view'];
        return state.userInfo;
      });
      state.ensureProfile = ensureProfile;

      const result = await resolveAuthAccess(
        protectedRoute({ permissionCodes: ['menu:home:view'] }),
        state,
      );
      expect(ensureProfile).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ allow: true });
    });

    it('profile 加载中会等待（复用进行中的 ensureProfile promise）', async () => {
      let resolveProfile;
      const state = makeStore({ profileStatus: 'loading', permissions: [] });
      state.ensureProfile = vi.fn(
        () =>
          new Promise((resolve) => {
            resolveProfile = () => {
              state.profileStatus = 'loaded';
              state.permissions = ['menu:home:view'];
              resolve(state.userInfo);
            };
          }),
      );

      let settled = false;
      const promise = resolveAuthAccess(protectedRoute({ permissionCodes: ['menu:home:view'] }), state).then(
        (result) => {
          settled = true;
          return result;
        },
      );
      await Promise.resolve();
      expect(settled).toBe(false);
      expect(state.ensureProfile).toHaveBeenCalledTimes(1);

      resolveProfile();
      const result = await promise;
      expect(settled).toBe(true);
      expect(result).toEqual({ allow: true });
    });

    it('ensureProfile 后仍为 loading：最多再等待一次，仍 loading 则拒绝（防死循环/误放行）', async () => {
      const state = makeStore({ profileStatus: 'loading', permissions: [] });
      state.ensureProfile = vi.fn(async () => null);

      const result = await resolveAuthAccess(protectedRoute(), state);
      expect(state.ensureProfile).toHaveBeenCalledTimes(2);
      expect(result).toMatchObject({
        allow: false,
        reason: 'profile-not-ready',
        redirect: '/403',
      });
    });

    it('profile 加载失败（failed）：拒绝受保护路由并重定向 /403，不误放行', async () => {
      const state = makeStore({ profileStatus: 'idle', permissions: [] });
      state.ensureProfile = vi.fn(async () => {
        state.profileStatus = 'failed';
        return null;
      });

      const result = await resolveAuthAccess(protectedRoute({ permissionCodes: ['menu:home:view'] }), state);
      expect(result).toMatchObject({
        allow: false,
        reason: 'profile-not-ready',
        redirect: '/403',
        message: '无法加载用户权限信息，请稍后重试',
      });
    });

    it('水合期间会话被清理（401）：重新判定为未登录并跳转登录页', async () => {
      const state = makeStore({ profileStatus: 'idle', permissions: [] });
      state.ensureProfile = vi.fn(async () => {
        state.isLogin = false;
        state.profileStatus = 'idle';
        state.permissions = [];
        return null;
      });

      const result = await resolveAuthAccess(protectedRoute(), state);
      expect(result).toMatchObject({
        allow: false,
        reason: 'unauthenticated',
        redirect: '/login?redirect=/home',
        message: '请先登录',
      });
    });

    it('ensureProfile 抛错时兜底不放行：状态仍非 loaded 则拒绝', async () => {
      const state = makeStore({ profileStatus: 'idle', permissions: [] });
      state.ensureProfile = vi.fn(async () => {
        state.profileStatus = 'failed';
        throw new Error('unexpected');
      });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const result = await resolveAuthAccess(protectedRoute(), state);
      expect(result).toMatchObject({ allow: false, redirect: '/403' });
      expect(warnSpy).toHaveBeenCalled();

      warnSpy.mockRestore();
    });

    it('profile 已加载：空权限且路由要求权限 → 拒绝；路由无权限要求 → 允许', async () => {
      const ensureProfile = vi.fn(async () => null);
      const emptyPermStore = makeStore({ profileStatus: 'loaded', permissions: [], ensureProfile });

      const denied = await resolveAuthAccess(protectedRoute({ permissionCodes: ['menu:home:view'] }), emptyPermStore);
      expect(denied).toMatchObject({
        allow: false,
        reason: 'permission',
        redirect: '/403',
        message: '无权访问该页面',
      });

      const allowed = await resolveAuthAccess(protectedRoute(), emptyPermStore);
      expect(allowed).toEqual({ allow: true });
    });
  });
});
