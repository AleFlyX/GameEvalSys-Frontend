import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const userApiMock = vi.hoisted(() => ({
  login: vi.fn(),
  logout: vi.fn(),
  getMe: vi.fn(),
}));

vi.mock('@/api/user.js', () => ({
  userApi: userApiMock,
  default: userApiMock,
}));

import { useUserStore } from '@/stores/modules/userStore';
import {
  ACCESS_TOKEN_KEY,
  EXPIRE_TIME_KEY,
  LEGACY_TOKEN_KEY,
  SID_KEY,
  USER_INFO_KEY,
  __resetSessionForTests,
  getSessionEpoch,
  handleStorageEvent,
  readToken,
} from '@/domain/auth/session';
import {
  menuTree,
  resetDynamicRouteState,
  routesReady,
  setDynamicMenuTree,
  setDynamicRoutesReady,
} from '@/domain/dynamicRoutes/dynamicRouteState';
import { resolveAuthAccess } from '@/domain/auth/routeAccess';

const loginResponse = (dataOverrides = {}) => ({
  code: 200,
  message: '登录成功',
  data: {
    token: 'token-1',
    sid: 'sid-1',
    expireTime: '2026-01-01 00:00:00',
    userInfo: { id: 1, username: 'alice', name: 'Alice', role: 'admin' },
    ...dataOverrides,
  },
});

const profileResponse = (dataOverrides = {}) => ({
  code: 200,
  message: '查询成功',
  data: {
    id: 1,
    username: 'alice',
    name: 'Alice',
    role: 'admin',
    roles: ['admin'],
    permissions: ['menu:home:view'],
    ...dataOverrides,
  },
});

const defaultUserInfo = { id: -1, username: '未登录', role: 'normal', name: '未登录' };

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('userStore 会话同步与 profile 权限水合（F03/F04）', () => {
  beforeEach(() => {
    localStorage.clear();
    __resetSessionForTests();
    resetDynamicRouteState();
    setActivePinia(createPinia());
    userApiMock.login.mockReset();
    userApiMock.logout.mockReset();
    userApiMock.getMe.mockReset();
    userApiMock.logout.mockResolvedValue({ code: 200, message: '退出成功', data: null });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
    __resetSessionForTests();
    resetDynamicRouteState();
  });

  describe('登录后 profile 水合', () => {
    it('login 成功后调用 /auth/me，水合 roles/permissions 到 Store 与 userInfo 持久化', async () => {
      userApiMock.login.mockResolvedValue(loginResponse());
      userApiMock.getMe.mockResolvedValue(
        profileResponse({ permissions: ['menu:home:view', 'menu:admin:view'] }),
      );

      const store = useUserStore();
      expect(store.isLogin).toBe(false);
      expect(store.profileStatus).toBe('idle');
      expect(store.permissions).toEqual([]);

      await store.login({ username: 'alice', password: 'secret' });

      expect(userApiMock.login).toHaveBeenCalledWith({ username: 'alice', password: 'secret' });
      expect(userApiMock.getMe).toHaveBeenCalledTimes(1);
      expect(store.isLogin).toBe(true);
      expect(store.token).toBe('token-1');
      expect(store.sid).toBe('sid-1');
      expect(store.expireTime).toBe('2026-01-01 00:00:00');
      expect(store.userInfo).toMatchObject({
        id: 1,
        username: 'alice',
        name: 'Alice',
        role: 'admin',
        roles: ['admin'],
        permissions: ['menu:home:view', 'menu:admin:view'],
      });
      expect(store.roles).toEqual(['admin']);
      expect(store.permissions).toEqual(['menu:home:view', 'menu:admin:view']);
      expect(store.profileStatus).toBe('loaded');
      expect(store.profileError).toBeNull();

      expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe('token-1');
      expect(localStorage.getItem(LEGACY_TOKEN_KEY)).toBe('token-1');
      expect(localStorage.getItem(SID_KEY)).toBe('sid-1');
      expect(localStorage.getItem(EXPIRE_TIME_KEY)).toBe('2026-01-01 00:00:00');
      const persisted = JSON.parse(localStorage.getItem(USER_INFO_KEY));
      expect(persisted.permissions).toEqual(['menu:home:view', 'menu:admin:view']);
      expect(persisted.roles).toEqual(['admin']);
    });

    it('登录响应缺少 token 时拒绝且不写入会话', async () => {
      userApiMock.login.mockResolvedValue({ code: 200, data: { sid: 'sid-x' } });
      const store = useUserStore();
      await expect(store.login({ username: 'alice', password: 'secret' })).rejects.toThrow('登录响应缺少访问令牌');
      expect(store.isLogin).toBe(false);
      expect(userApiMock.getMe).not.toHaveBeenCalled();
      expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull();
    });

    it('profile 网络/业务错误：保留 token 与 profileStatus=failed、拒绝受保护路由水合（不缓存 loaded），可 force 重入', async () => {
      userApiMock.login.mockResolvedValue(loginResponse());
      userApiMock.getMe.mockRejectedValue(new Error('Network Error'));

      const store = useUserStore();
      await expect(store.login({ username: 'alice', password: 'secret' })).rejects.toThrow(
        '获取用户权限信息失败：Network Error',
      );

      // 按契约：非 401 错误保留 token 但 profile 标记 failed
      expect(store.isLogin).toBe(true);
      expect(readToken()).toBe('token-1');
      expect(store.profileStatus).toBe('failed');
      expect(store.profileError).toBeInstanceOf(Error);
      expect(store.permissions).toEqual([]);
      expect(store.roles).toEqual(['admin']);
      expect(userApiMock.getMe).toHaveBeenCalledTimes(1);

      // failed 状态默认不自动重试
      await expect(store.ensureProfile()).resolves.toBeNull();
      expect(userApiMock.getMe).toHaveBeenCalledTimes(1);

      // 权限变化/恢复后用 force:true 重新水合
      userApiMock.getMe.mockResolvedValue(
        profileResponse({ permissions: ['menu:scoring:view'], roles: ['admin', 'scorer'] }),
      );
      await store.refreshProfile();
      expect(userApiMock.getMe).toHaveBeenCalledTimes(2);
      expect(store.profileStatus).toBe('loaded');
      expect(store.profileError).toBeNull();
      expect(store.permissions).toEqual(['menu:scoring:view']);
      expect(store.roles).toEqual(['admin', 'scorer']);
    });

    it('profile 业务错误 code=401（HTTP 200）也按认证失效清理会话', async () => {
      userApiMock.login.mockResolvedValue(loginResponse());
      userApiMock.getMe.mockRejectedValue({ code: 401, message: '未登录或用户不存在' });

      const store = useUserStore();
      await expect(store.login({ username: 'alice', password: 'secret' })).rejects.toThrow('未登录或用户不存在');

      expect(store.isLogin).toBe(false);
      expect(readToken()).toBe('');
      expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull();
      expect(localStorage.getItem(USER_INFO_KEY)).toBeNull();
      expect(store.permissions).toEqual([]);
      expect(store.profileStatus).toBe('idle');
    });

    it('profile HTTP 401 时清理会话（isLogin=false、清 permissions、重置 profileStatus）', async () => {
      userApiMock.login.mockResolvedValue(loginResponse());
      const unauthorized = new Error('Unauthorized');
      unauthorized.response = { status: 401, data: { code: 401, message: '未登录' } };
      userApiMock.getMe.mockRejectedValue(unauthorized);

      const store = useUserStore();
      await expect(store.login({ username: 'alice', password: 'secret' })).rejects.toThrow('Unauthorized');

      expect(store.isLogin).toBe(false);
      expect(readToken()).toBe('');
      expect(store.permissions).toEqual([]);
      expect(store.profileStatus).toBe('idle');
      expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull();
      expect(localStorage.getItem(LEGACY_TOKEN_KEY)).toBeNull();
      expect(localStorage.getItem(SID_KEY)).toBeNull();
      expect(localStorage.getItem(EXPIRE_TIME_KEY)).toBeNull();
    });

    it.each(['super_admin', 'admin', 'scorer', 'normal'])(
      '四角色（%s）登录及 profile 重新水合通过',
      async (role) => {
        userApiMock.login.mockResolvedValue(
          loginResponse({ userInfo: { id: 1, username: 'user', name: 'User', role } }),
        );
        userApiMock.getMe.mockResolvedValue(
          profileResponse({ role, roles: [role], permissions: ['menu:home:view'] }),
        );
        const store = useUserStore();

        await store.login({ username: 'user', password: 'secret' });
        expect(store.isLogin).toBe(true);
        expect(store.userRole).toBe(role);
        expect(store.roles).toEqual([role]);
        expect(store.permissions).toEqual(['menu:home:view']);
        expect(store.profileStatus).toBe('loaded');

        // 权限变化后 refreshProfile 重新水合
        userApiMock.getMe.mockResolvedValue(
          profileResponse({ role, roles: [role], permissions: ['menu:home:view', 'menu:extra:view'] }),
        );
        await store.refreshProfile();
        expect(userApiMock.getMe).toHaveBeenCalledTimes(2);
        expect(store.permissions).toEqual(['menu:home:view', 'menu:extra:view']);
        expect(store.profileStatus).toBe('loaded');
      },
    );
  });

  describe('会话还原与旧登录态迁移', () => {
    it('从旧 key token + userInfo 还原会话：不自动水合，ensureProfile 后再水合且仅加载一次', async () => {
      localStorage.setItem(LEGACY_TOKEN_KEY, 'legacy-token');
      localStorage.setItem(USER_INFO_KEY, JSON.stringify({ id: 2, username: 'bob', name: 'Bob', role: 'scorer' }));
      userApiMock.getMe.mockResolvedValue(
        profileResponse({
          id: 2,
          username: 'bob',
          name: 'Bob',
          role: 'scorer',
          roles: ['scorer'],
          permissions: ['menu:scoring:view'],
        }),
      );

      const store = useUserStore();
      expect(store.isLogin).toBe(true);
      expect(store.token).toBe('legacy-token');
      // 旧 key 迁移到 accessToken
      expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe('legacy-token');
      // 创建 Store 不自动请求 profile（公开路由不触发水合）
      expect(userApiMock.getMe).not.toHaveBeenCalled();
      expect(store.profileStatus).toBe('idle');
      expect(store.permissions).toEqual([]);

      await store.ensureProfile();
      expect(userApiMock.getMe).toHaveBeenCalledTimes(1);
      expect(store.profileStatus).toBe('loaded');
      expect(store.permissions).toEqual(['menu:scoring:view']);
      expect(store.roles).toEqual(['scorer']);
      expect(store.userInfo).toMatchObject({ id: 2, username: 'bob', name: 'Bob', role: 'scorer' });

      // 已加载后再次 ensureProfile 复用缓存
      await store.ensureProfile();
      expect(userApiMock.getMe).toHaveBeenCalledTimes(1);
    });

    it('损坏的 userInfo JSON 不导致 Store 创建白屏，回退默认值并可正常水合', async () => {
      localStorage.setItem(ACCESS_TOKEN_KEY, 'token-x');
      localStorage.setItem(SID_KEY, 'sid-x');
      localStorage.setItem(USER_INFO_KEY, '{broken-json');
      userApiMock.getMe.mockResolvedValue(
        profileResponse({ id: 3, username: 'carol', name: 'Carol', role: 'normal', roles: ['normal'], permissions: [] }),
      );

      let store;
      expect(() => {
        store = useUserStore();
      }).not.toThrow();
      expect(store.isLogin).toBe(true);
      expect(store.userInfo).toEqual(defaultUserInfo);
      expect(localStorage.getItem(USER_INFO_KEY)).toBeNull();
      expect(store.permissions).toEqual([]);

      await store.ensureProfile();
      expect(store.profileStatus).toBe('loaded');
      expect(store.userInfo).toMatchObject({ id: 3, username: 'carol', role: 'normal' });
      expect(store.permissions).toEqual([]);
      expect(store.roles).toEqual(['normal']);
    });

    it('localStorage 抛错时创建 Store 不白屏，安全回退默认状态', () => {
      const brokenStorage = {
        getItem: vi.fn(() => {
          throw new Error('storage blocked');
        }),
        setItem: vi.fn(() => {
          throw new Error('storage blocked');
        }),
        removeItem: vi.fn(() => {
          throw new Error('storage blocked');
        }),
        clear: vi.fn(() => {
          throw new Error('storage blocked');
        }),
      };
      vi.stubGlobal('localStorage', brokenStorage);
      __resetSessionForTests();

      let store;
      expect(() => {
        store = useUserStore();
      }).not.toThrow();
      expect(store.isLogin).toBe(false);
      expect(store.token).toBe('');
      expect(store.userInfo).toEqual(defaultUserInfo);
      expect(store.permissions).toEqual([]);
      expect(store.roles).toEqual(['normal']);
      expect(store.profileStatus).toBe('idle');
    });

    it('并发 ensureProfile 共享同一次 /auth/me 请求，loading 状态可等待', async () => {
      localStorage.setItem(ACCESS_TOKEN_KEY, 'token-1');
      localStorage.setItem(SID_KEY, 'sid-1');
      const pending = deferred();
      userApiMock.getMe.mockReturnValue(pending.promise);

      const store = useUserStore();
      const first = store.ensureProfile();
      const second = store.ensureProfile();
      expect(store.profileStatus).toBe('loading');
      expect(userApiMock.getMe).toHaveBeenCalledTimes(1);

      pending.resolve(profileResponse({ permissions: ['menu:home:view'] }));
      const [a, b] = await Promise.all([first, second]);
      expect(a).toEqual(b);
      expect(store.profileStatus).toBe('loaded');
      expect(store.permissions).toEqual(['menu:home:view']);
      expect(userApiMock.getMe).toHaveBeenCalledTimes(1);
    });

    it('profile 请求期间退出登录：晚到的 profile 响应不写回 Store', async () => {
      localStorage.setItem(ACCESS_TOKEN_KEY, 'token-1');
      localStorage.setItem(SID_KEY, 'sid-1');
      localStorage.setItem(USER_INFO_KEY, JSON.stringify({ id: 1, role: 'admin' }));
      const pending = deferred();
      userApiMock.getMe.mockReturnValue(pending.promise);

      const store = useUserStore();
      const loadingPromise = store.ensureProfile();
      expect(store.profileStatus).toBe('loading');

      // 模拟退出/会话清理
      store.clearUserStore();
      pending.resolve(profileResponse({ permissions: ['menu:secret:view'], roles: ['super_admin'] }));
      await loadingPromise;

      expect(store.isLogin).toBe(false);
      expect(store.profileStatus).toBe('idle');
      expect(store.permissions).toEqual([]);
      expect(store.userInfo).toEqual(defaultUserInfo);
      expect(readToken()).toBe('');
    });
  });

  describe('登出与统一清理', () => {
    it('logout 清理会话、Store、动态路由缓存并安全处理无 window 环境', async () => {
      userApiMock.login.mockResolvedValue(loginResponse());
      userApiMock.getMe.mockResolvedValue(profileResponse({ permissions: ['menu:home:view'] }));
      setDynamicMenuTree([{ menuCode: 'home', title: '首页' }]);
      setDynamicRoutesReady(true);

      const store = useUserStore();
      await store.login({ username: 'alice', password: 'secret' });
      const epochBeforeLogout = getSessionEpoch();
      expect(routesReady.value).toBe(true);

      await store.logout();

      expect(userApiMock.logout).toHaveBeenCalledTimes(1);
      expect(store.isLogin).toBe(false);
      expect(store.token).toBe('');
      expect(store.sid).toBe('');
      expect(store.expireTime).toBe('');
      expect(store.userInfo).toEqual(defaultUserInfo);
      expect(store.permissions).toEqual([]);
      expect(store.profileStatus).toBe('idle');
      expect(store.profileError).toBeNull();
      expect(readToken()).toBe('');
      [ACCESS_TOKEN_KEY, LEGACY_TOKEN_KEY, SID_KEY, EXPIRE_TIME_KEY, USER_INFO_KEY].forEach((key) => {
        expect(localStorage.getItem(key)).toBeNull();
      });
      expect(routesReady.value).toBe(false);
      expect(menuTree.value).toEqual([]);
      // logout 开始即递增 epoch，clearSession 再递增
      expect(getSessionEpoch()).toBeGreaterThan(epochBeforeLogout);
    });

    it('logout 接口失败仍清理本地会话与缓存，并保留 reject 行为', async () => {
      userApiMock.login.mockResolvedValue(loginResponse());
      userApiMock.getMe.mockResolvedValue(profileResponse());
      userApiMock.logout.mockRejectedValue(new Error('logout failed'));

      const store = useUserStore();
      await store.login({ username: 'alice', password: 'secret' });

      await expect(store.logout()).rejects.toThrow('logout failed');
      expect(store.isLogin).toBe(false);
      expect(store.profileStatus).toBe('idle');
      expect(store.permissions).toEqual([]);
      expect(readToken()).toBe('');
      expect(localStorage.getItem(USER_INFO_KEY)).toBeNull();
    });

    it('clearUserStore 清除会话、权限、profile 状态与动态路由', async () => {
      userApiMock.login.mockResolvedValue(loginResponse());
      userApiMock.getMe.mockResolvedValue(profileResponse());
      const store = useUserStore();
      await store.login({ username: 'alice', password: 'secret' });
      setDynamicRoutesReady(true);

      store.clearUserStore();

      expect(store.isLogin).toBe(false);
      expect(store.profileStatus).toBe('idle');
      expect(store.permissions).toEqual([]);
      expect(store.userInfo).toEqual(defaultUserInfo);
      expect(readToken()).toBe('');
      expect(routesReady.value).toBe(false);
    });
  });

  describe('多标签 storage 同步', () => {
    it('外部退出：同步清空 Store 凭证/权限/profile 状态与动态路由', async () => {
      userApiMock.login.mockResolvedValue(loginResponse());
      userApiMock.getMe.mockResolvedValue(profileResponse({ permissions: ['menu:home:view'] }));
      const store = useUserStore();
      await store.login({ username: 'alice', password: 'secret' });
      setDynamicMenuTree([{ menuCode: 'home' }]);
      setDynamicRoutesReady(true);
      expect(store.permissions).toEqual(['menu:home:view']);

      // 另一个标签页退出：认证 key 被移除并触发 storage 事件
      [ACCESS_TOKEN_KEY, LEGACY_TOKEN_KEY, SID_KEY, EXPIRE_TIME_KEY, USER_INFO_KEY].forEach((key) =>
        localStorage.removeItem(key),
      );
      handleStorageEvent({ key: ACCESS_TOKEN_KEY, newValue: null });

      expect(store.isLogin).toBe(false);
      expect(store.token).toBe('');
      expect(store.userInfo).toEqual(defaultUserInfo);
      expect(store.permissions).toEqual([]);
      expect(store.profileStatus).toBe('idle');
      expect(readToken()).toBe('');
      expect(routesReady.value).toBe(false);
    });

    it('外部登录：同步 token/sid/userInfo，profile 置 idle 等待受保护路由/显式水合', async () => {
      const store = useUserStore();
      expect(store.isLogin).toBe(false);

      localStorage.setItem(ACCESS_TOKEN_KEY, 'external-token');
      localStorage.setItem(LEGACY_TOKEN_KEY, 'external-token');
      localStorage.setItem(SID_KEY, 'external-sid');
      localStorage.setItem(EXPIRE_TIME_KEY, '2026-02-02 00:00:00');
      localStorage.setItem(
        USER_INFO_KEY,
        JSON.stringify({ id: 8, username: 'dave', name: 'Dave', role: 'scorer', permissions: [] }),
      );

      handleStorageEvent({ key: ACCESS_TOKEN_KEY, newValue: 'external-token' });

      expect(store.isLogin).toBe(true);
      expect(store.token).toBe('external-token');
      expect(store.sid).toBe('external-sid');
      expect(store.expireTime).toBe('2026-02-02 00:00:00');
      expect(store.userInfo).toMatchObject({ id: 8, username: 'dave', role: 'scorer' });
      expect(store.profileStatus).toBe('idle');
      expect(userApiMock.getMe).not.toHaveBeenCalled();
    });

    it('外部 token 轮换（同 sid）：同步 token，旧 profile 置 idle 待重新水合', async () => {
      userApiMock.login.mockResolvedValue(loginResponse());
      userApiMock.getMe.mockResolvedValue(profileResponse({ permissions: ['menu:home:view'] }));
      userApiMock.logout.mockResolvedValue({ code: 200 });
      const store = useUserStore();
      await store.login({ username: 'alice', password: 'secret' });
      expect(store.profileStatus).toBe('loaded');

      localStorage.setItem(ACCESS_TOKEN_KEY, 'token-2');
      localStorage.setItem(LEGACY_TOKEN_KEY, 'token-2');
      handleStorageEvent({ key: ACCESS_TOKEN_KEY, newValue: 'token-2' });

      expect(store.token).toBe('token-2');
      expect(store.sid).toBe('sid-1');
      expect(store.profileStatus).toBe('idle');
      // 权限数据仍保留在 userInfo 中，但 profileStatus 非 loaded，守卫不会据此放行
      expect(store.permissions).toEqual(['menu:home:view']);
    });
  });

  describe('与路由守卫联动：profile 失败拒绝、重新水合后放行', () => {
    it('登录后 profile 加载失败：受保护路由被守卫拒绝；手动 force 重新水合后放行', async () => {
      userApiMock.login.mockResolvedValue(loginResponse());
      userApiMock.getMe.mockRejectedValue(new Error('Network Error'));
      const route = {
        path: '/home',
        fullPath: '/home',
        meta: { requireAuth: true, roles: ['admin'], permissionCodes: ['menu:home:view'] },
      };

      const store = useUserStore();
      await expect(store.login({ username: 'alice', password: 'secret' })).rejects.toThrow('获取用户权限信息失败');
      expect(store.isLogin).toBe(true);

      // failed 状态：即使路由无权限要求也拒绝（失败不放行受保护路由）
      const denied = await resolveAuthAccess(route, store);
      expect(denied).toMatchObject({
        allow: false,
        reason: 'profile-not-ready',
        redirect: '/403',
      });
      // 失败状态不自动重试
      expect(userApiMock.getMe).toHaveBeenCalledTimes(1);

      // 权限变化/服务恢复后重新水合
      userApiMock.getMe.mockResolvedValue(
        profileResponse({
          roles: ['admin'],
          permissions: ['menu:home:view', 'menu:admin:view'],
        }),
      );
      await store.refreshProfile();
      expect(store.profileStatus).toBe('loaded');
      expect(store.permissions).toEqual(['menu:home:view', 'menu:admin:view']);

      const allowed = await resolveAuthAccess(route, store);
      expect(allowed).toEqual({ allow: true });
      // 已 loaded 后守卫只复用已水合数据，不重复请求 /auth/me
      expect(userApiMock.getMe).toHaveBeenCalledTimes(2);
    });

    it('profile 已加载但权限不足：受保护路由被守卫拒绝（/403）', async () => {
      userApiMock.login.mockResolvedValue(loginResponse());
      userApiMock.getMe.mockResolvedValue(
        profileResponse({ roles: ['admin'], permissions: ['menu:home:view'] }),
      );
      const route = {
        path: '/admin/user',
        fullPath: '/admin/user',
        meta: {
          requireAuth: true,
          roles: ['admin'],
          permissionCodes: ['menu:admin:user:view'],
        },
      };

      const store = useUserStore();
      await store.login({ username: 'alice', password: 'secret' });
      expect(store.permissions).toEqual(['menu:home:view']);

      const denied = await resolveAuthAccess(route, store);
      expect(denied).toMatchObject({
        allow: false,
        reason: 'permission',
        redirect: '/403',
        message: '无权访问该页面',
      });
    });

    it('profile 业务错误（非 401）：保留 token、标记 failed 并拒绝受保护路由', async () => {
      userApiMock.login.mockResolvedValue(loginResponse());
      userApiMock.getMe.mockRejectedValue({ code: 500, message: '查询失败' });

      const store = useUserStore();
      await expect(store.login({ username: 'alice', password: 'secret' })).rejects.toThrow(
        '获取用户权限信息失败：查询失败',
      );
      expect(store.isLogin).toBe(true);
      expect(readToken()).toBe('token-1');
      expect(store.profileStatus).toBe('failed');
      expect(store.permissions).toEqual([]);

      const denied = await resolveAuthAccess(
        { path: '/home', fullPath: '/home', meta: { requireAuth: true } },
        store,
      );
      expect(denied).toMatchObject({ allow: false, redirect: '/403' });
    });
  });
});
