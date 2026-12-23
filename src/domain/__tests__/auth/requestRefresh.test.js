import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const h = vi.hoisted(() => {
  const state = { transport: null, instances: [] };

  const createFakeInstance = (defaults = {}) => {
    const reqInterceptors = [];
    const resInterceptors = [];

    const execute = async (config = {}) => {
      let cfg = {
        ...defaults,
        ...config,
        headers: { ...(defaults.headers || {}), ...(config.headers || {}) },
      };
      for (const interceptor of reqInterceptors) {
        if (typeof interceptor.fulfilled === 'function') {
          cfg = await interceptor.fulfilled(cfg);
        }
      }

      let promise;
      try {
        if (typeof state.transport !== 'function') {
          throw new Error('transport not configured');
        }
        const response = await state.transport(cfg);
        promise = Promise.resolve(response);
      } catch (err) {
        if (err && typeof err === 'object' && !err.config) err.config = cfg;
        promise = Promise.reject(err);
      }

      for (const interceptor of resInterceptors) {
        promise = promise.then(interceptor.fulfilled, interceptor.rejected);
      }
      return promise;
    };

    const instance = (config) => execute(config);
    instance.defaults = { ...defaults, headers: { ...(defaults.headers || {}) } };
    instance.interceptors = {
      request: {
        use(fulfilled, rejected) {
          reqInterceptors.push({ fulfilled, rejected });
          return reqInterceptors.length - 1;
        },
      },
      response: {
        use(fulfilled, rejected) {
          resInterceptors.push({ fulfilled, rejected });
          return resInterceptors.length - 1;
        },
      },
    };
    instance.request = (config) => execute(config);
    instance.get = (url, config = {}) => execute({ ...config, url, method: 'get' });
    instance.post = (url, data, config = {}) => execute({ ...config, url, method: 'post', data });
    instance.put = (url, data, config = {}) => execute({ ...config, url, method: 'put', data });
    instance.delete = (url, config = {}) => execute({ ...config, url, method: 'delete' });
    state.instances.push(instance);
    return instance;
  };

  const message = {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
    showMessage: vi.fn(),
  };
  const showMsgBox = vi.fn();

  return {
    axiosState: state,
    create: (defaults) => createFakeInstance(defaults),
    message,
    showMsgBox,
  };
});

vi.mock('axios', () => ({
  default: { create: h.create },
  create: h.create,
}));
vi.mock('@/composables/useMessage', () => ({
  useMessage: () => h.message,
}));
vi.mock('@/utils/ConfirmBox', () => ({
  showMsgBox: h.showMsgBox,
}));

import service, { __resetRequestStateForTests, setRouter } from '@/utils/request';
import { useUserStore } from '@/stores/modules/userStore';
import {
  ACCESS_TOKEN_KEY,
  EXPIRE_TIME_KEY,
  LEGACY_TOKEN_KEY,
  SESSION_SUPERSEDED,
  SID_KEY,
  USER_INFO_KEY,
  __resetSessionForTests,
  getSessionEpoch,
  isSessionSupersededError,
  readToken,
  startSession,
} from '@/domain/auth/session';
import {
  resetDynamicRouteState,
  routesReady,
  setDynamicRoutesReady,
} from '@/domain/dynamicRoutes/dynamicRouteState';

const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const httpError = (cfg, status, data = {}) => {
  const error = new Error(`Request failed with status code ${status}`);
  error.response = { status, data };
  error.config = cfg;
  return error;
};

const refreshSuccessResponse = (overrides = {}) => ({
  data: {
    code: 200,
    message: '刷新成功',
    data: {
      token: 'new-token',
      sid: 'sid-1',
      expireTime: '2026-01-01 04:00:00',
      ...overrides,
    },
  },
});

const okResponse = (data = { ok: true }) => ({
  data: { code: 200, message: 'ok', data },
});

describe('request.js 401 刷新、并发与退出竞态（F03）', () => {
  beforeEach(() => {
    localStorage.clear();
    __resetSessionForTests();
    __resetRequestStateForTests();
    resetDynamicRouteState();
    setActivePinia(createPinia());
    h.axiosState.transport = null;
    h.message.error.mockReset();
    h.showMsgBox.mockReset().mockResolvedValue('confirm');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    __resetRequestStateForTests();
    __resetSessionForTests();
    localStorage.clear();
    resetDynamicRouteState();
  });

  it('并发 401 只触发一次刷新；刷新后 Store/请求头/localStorage/有效期同步并重试成功', async () => {
    const store = useUserStore();
    startSession({
      token: 'old-token',
      sid: 'sid-1',
      expireTime: '2026-01-01 00:00:00',
      userInfo: { id: 1, username: 'alice', role: 'admin' },
    });
    expect(store.token).toBe('old-token');

    const refreshGate = deferred();
    const refreshCalls = [];
    const protectedCalls = [];

    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls.push(cfg);
        return refreshGate.promise;
      }
      const auth = cfg.headers?.Authorization || '';
      protectedCalls.push({ url: cfg.url, auth });
      if (auth === 'Bearer old-token') {
        throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
      }
      if (auth === 'Bearer new-token') {
        return okResponse({ url: cfg.url });
      }
      throw new Error(`unexpected authorization: ${auth}`);
    };

    const p1 = service.get('/protected/a');
    const p2 = service.get('/protected/b');

    // 等待两个初始 401 都进入刷新等待队列
    await wait(0);
    await wait(0);
    expect(refreshCalls).toHaveLength(1);
    expect(protectedCalls.filter((c) => c.auth === 'Bearer old-token')).toHaveLength(2);
    // 刷新请求：raw refreshClient，带 withCredentials 与 sid body
    expect(refreshCalls[0].data).toEqual({ sid: 'sid-1' });
    expect(refreshCalls[0].withCredentials).toBe(true);

    refreshGate.resolve(refreshSuccessResponse());

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toMatchObject({ code: 200, data: { url: '/protected/a' } });
    expect(r2).toMatchObject({ code: 200, data: { url: '/protected/b' } });

    // 仅一次刷新，且两个请求都用新 token 重试
    expect(refreshCalls).toHaveLength(1);
    expect(protectedCalls.filter((c) => c.url === '/protected/a')).toHaveLength(2);
    expect(protectedCalls.filter((c) => c.url === '/protected/b')).toHaveLength(2);
    expect(protectedCalls.filter((c) => c.auth === 'Bearer new-token')).toHaveLength(2);

    // localStorage 同步
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe('new-token');
    expect(localStorage.getItem(LEGACY_TOKEN_KEY)).toBe('new-token');
    expect(localStorage.getItem(SID_KEY)).toBe('sid-1');
    expect(localStorage.getItem(EXPIRE_TIME_KEY)).toBe('2026-01-01 04:00:00');

    // Pinia Store 同步（刷新写 session 后通知 Store）
    expect(store.token).toBe('new-token');
    expect(store.expireTime).toBe('2026-01-01 04:00:00');
    expect(store.sid).toBe('sid-1');
    expect(store.isLogin).toBe(true);

    // 未触发重登提示
    expect(h.showMsgBox).not.toHaveBeenCalled();
  });

  it('刷新成功后重试仍 401：不再刷新、最多重试一次，统一清理认证与缓存并提示一次', async () => {
    const store = useUserStore();
    startSession({
      token: 'old-token',
      sid: 'sid-1',
      expireTime: 'e1',
      userInfo: { id: 1, role: 'admin' },
    });
    setDynamicRoutesReady(true);

    let refreshCalls = 0;
    const protectedCalls = [];
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        return refreshSuccessResponse();
      }
      const auth = cfg.headers?.Authorization || '';
      protectedCalls.push(auth);
      throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
    };

    await expect(service.get('/protected')).rejects.toBeTruthy();

    expect(refreshCalls).toBe(1);
    expect(protectedCalls).toHaveLength(2);
    expect(protectedCalls[0]).toBe('Bearer old-token');
    expect(protectedCalls[1]).toBe('Bearer new-token');

    // 清理：Store + localStorage + 动态路由缓存
    expect(store.isLogin).toBe(false);
    expect(store.token).toBe('');
    expect(store.permissions).toEqual([]);
    expect(store.profileStatus).toBe('idle');
    expect(readToken()).toBe('');
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull();
    expect(localStorage.getItem(LEGACY_TOKEN_KEY)).toBeNull();
    expect(localStorage.getItem(SID_KEY)).toBeNull();
    expect(localStorage.getItem(EXPIRE_TIME_KEY)).toBeNull();
    expect(localStorage.getItem(USER_INFO_KEY)).toBeNull();
    expect(routesReady.value).toBe(false);

    // 提示一次重新登录
    expect(h.showMsgBox).toHaveBeenCalledTimes(1);
    expect(h.showMsgBox.mock.calls[0][1]).toBe('登录状态已过期，请重新登录');
  });

  it('刷新失败（业务 code=401）：不重试原请求、清理会话与 Store、提示重新登录并跳转', async () => {
    const store = useUserStore();
    startSession({
      token: 'old-token',
      sid: 'sid-1',
      expireTime: 'e1',
      userInfo: { id: 1, role: 'admin' },
    });
    setDynamicRoutesReady(true);
    const routerPush = vi.fn();
    setRouter({ push: routerPush });

    let refreshCalls = 0;
    let protectedCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        return {
          data: { code: 401, message: 'Refresh Token无效', data: null },
        };
      }
      protectedCalls += 1;
      throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
    };

    const error = await service.get('/protected').catch((err) => err);
    expect(error).toBeTruthy();
    expect(error.message).toBe('Refresh Token无效');
    expect(error.code).toBe(401);

    expect(refreshCalls).toBe(1);
    expect(protectedCalls).toBe(1); // 不重试原请求

    expect(store.isLogin).toBe(false);
    expect(store.permissions).toEqual([]);
    expect(store.profileStatus).toBe('idle');
    expect(readToken()).toBe('');
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull();
    expect(routesReady.value).toBe(false);

    expect(h.showMsgBox).toHaveBeenCalledTimes(1);
    expect(h.showMsgBox.mock.calls[0][1]).toBe('登录已失效，请重新登录');

    await wait(0);
    expect(routerPush).toHaveBeenCalledWith('/login');
  });

  it('刷新接口 HTTP 401：同样按刷新失败清理并提示，不触发二次刷新', async () => {
    const store = useUserStore();
    startSession({ token: 'old-token', sid: 'sid-1' });

    let refreshCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        throw httpError(cfg, 401, { code: 401, message: 'Refresh Token无效' });
      }
      throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
    };

    await expect(service.get('/protected')).rejects.toBeTruthy();

    expect(refreshCalls).toBe(1);
    expect(store.isLogin).toBe(false);
    expect(readToken()).toBe('');
    expect(h.showMsgBox).toHaveBeenCalledTimes(1);
    expect(h.showMsgBox.mock.calls[0][1]).toBe('登录已失效，请重新登录');
  });

  it('并发 401 刷新失败：只刷新一次且只弹一次重登提示', async () => {
    const store = useUserStore();
    startSession({ token: 'old-token', sid: 'sid-1' });

    const refreshGate = deferred();
    let refreshCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        return refreshGate.promise;
      }
      throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
    };

    const p1 = service.get('/protected/a');
    const p2 = service.get('/protected/b');
    await wait(0);
    await wait(0);
    expect(refreshCalls).toBe(1);

    refreshGate.resolve({ data: { code: 401, message: 'Refresh Token无效', data: null } });
    const [e1, e2] = await Promise.all([p1.catch((e) => e), p2.catch((e) => e)]);
    expect(e1).toBeTruthy();
    expect(e2).toBeTruthy();

    expect(refreshCalls).toBe(1);
    expect(store.isLogin).toBe(false);
    expect(readToken()).toBe('');
    expect(h.showMsgBox).toHaveBeenCalledTimes(1);
  });

  it('缺少 sid 时刷新失败：不发出刷新请求、清理并提示', async () => {
    const store = useUserStore();
    startSession({ token: 'old-token' });
    let protectedCalls = 0;
    let refreshCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        return refreshSuccessResponse();
      }
      protectedCalls += 1;
      throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
    };

    await expect(service.get('/protected')).rejects.toThrow('缺少会话标识，无法刷新登录');

    expect(refreshCalls).toBe(0);
    expect(protectedCalls).toBe(1);
    expect(store.isLogin).toBe(false);
    expect(readToken()).toBe('');
    expect(h.showMsgBox).toHaveBeenCalledTimes(1);
  });

  it('退出后晚到的刷新响应不恢复旧会话：epoch+sid 校验丢弃，不写回、不提示', async () => {
    const store = useUserStore();
    startSession({
      token: 'old-token',
      sid: 'sid-1',
      expireTime: 'e1',
      userInfo: { id: 1, role: 'admin' },
    });

    const refreshGate = deferred();
    let refreshCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/logout') {
        return { data: { code: 200, message: '退出成功', data: null } };
      }
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        return refreshGate.promise;
      }
      throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
    };

    const protectedPromise = service.get('/protected');
    await wait(0);
    await wait(0);
    expect(refreshCalls).toBe(1);

    // 用户在刷新进行中退出登录
    await store.logout();
    expect(store.isLogin).toBe(false);
    expect(readToken()).toBe('');
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull();
    const epochAfterLogout = getSessionEpoch();

    // 晚到的刷新响应返回（携带新 token）
    refreshGate.resolve(refreshSuccessResponse({ token: 'late-token', expireTime: 'late-expire' }));

    const error = await protectedPromise.catch((err) => err);
    expect(isSessionSupersededError(error)).toBe(true);
    expect(error.code).toBe(SESSION_SUPERSEDED);

    // 旧会话未被恢复
    expect(readToken()).toBe('');
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull();
    expect(localStorage.getItem(LEGACY_TOKEN_KEY)).toBeNull();
    expect(localStorage.getItem(SID_KEY)).toBeNull();
    expect(localStorage.getItem(EXPIRE_TIME_KEY)).toBeNull();
    expect(store.isLogin).toBe(false);
    expect(store.token).toBe('');
    expect(store.permissions).toEqual([]);
    expect(store.profileStatus).toBe('idle');
    expect(getSessionEpoch()).toBe(epochAfterLogout);
    // 用户主动退出，不弹“登录已失效”提示
    expect(h.showMsgBox).not.toHaveBeenCalled();
  });

  it('退出后晚到的 401 请求：不刷新、不提示、不恢复旧会话', async () => {
    const store = useUserStore();
    startSession({ token: 'old-token', sid: 'sid-1' });

    const gate = deferred();
    let refreshCalls = 0;
    let transportCalls = 0;
    h.axiosState.transport = async (cfg) => {
      transportCalls += 1;
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        return refreshSuccessResponse();
      }
      return gate.promise.then(() => {
        throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
      });
    };

    const pending = service.get('/protected');
    await wait(0);
    expect(transportCalls).toBe(1);

    // 请求在途期间退出/清理会话
    store.clearUserStore();
    expect(store.isLogin).toBe(false);

    gate.resolve();
    const error = await pending.catch((err) => err);
    expect(isSessionSupersededError(error)).toBe(true);
    expect(refreshCalls).toBe(0);
    expect(transportCalls).toBe(1); // 未重试
    expect(readToken()).toBe('');
    expect(store.isLogin).toBe(false);
    expect(h.showMsgBox).not.toHaveBeenCalled();
  });

  it('退出并重新登录后，新会话 401 不复用旧会话在途的刷新 promise', async () => {
    const store = useUserStore();
    startSession({ token: 'old-token', sid: 'sid-1', userInfo: { id: 1, role: 'admin' } });

    const oldRefreshGate = deferred();
    const newRefreshGate = deferred();
    let refreshCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        return refreshCalls === 1 ? oldRefreshGate.promise : newRefreshGate.promise;
      }
      const auth = cfg.headers?.Authorization || '';
      if (cfg.url === '/a' && auth === 'Bearer old-token') {
        throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
      }
      if (cfg.url === '/b' && auth === 'Bearer login2-token') {
        throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
      }
      if (cfg.url === '/b' && auth === 'Bearer refreshed-2') {
        return okResponse({ url: '/b', token: 'refreshed-2' });
      }
      throw new Error(`unexpected request: ${cfg.url} ${auth}`);
    };

    // 旧会话请求触发刷新 #1（挂起）
    const oldRequest = service.get('/a');
    await wait(0);
    await wait(0);
    expect(refreshCalls).toBe(1);

    // 退出并以新会话登录（epoch 变化）
    store.clearUserStore();
    startSession({
      token: 'login2-token',
      sid: 'sid-2',
      expireTime: 'new-session-expire',
      userInfo: { id: 2, role: 'scorer' },
    });
    expect(store.token).toBe('login2-token');

    // 新会话请求 401：不能复用旧代际的刷新 promise，应发起刷新 #2
    const newRequest = service.get('/b');
    await wait(0);
    await wait(0);
    expect(refreshCalls).toBe(2);

    newRefreshGate.resolve(
      refreshSuccessResponse({ token: 'refreshed-2', sid: 'sid-2', expireTime: 'expire-2' }),
    );
    await expect(newRequest).resolves.toMatchObject({ code: 200, data: { token: 'refreshed-2' } });
    expect(store.token).toBe('refreshed-2');
    expect(store.sid).toBe('sid-2');
    expect(readToken()).toBe('refreshed-2');

    // 旧刷新晚到：因代际不符被丢弃，不影响新会话
    oldRefreshGate.resolve(
      refreshSuccessResponse({ token: 'old-late-token', sid: 'sid-1', expireTime: 'old-expire' }),
    );
    const oldError = await oldRequest.catch((err) => err);
    expect(isSessionSupersededError(oldError)).toBe(true);
    expect(readToken()).toBe('refreshed-2');
    expect(store.token).toBe('refreshed-2');
    expect(store.isLogin).toBe(true);
    expect(h.showMsgBox).not.toHaveBeenCalled();
  });

  it('跳过 /auth/login 的刷新：401 只提示登录失败，不刷新、不清会话、不弹重登提示', async () => {
    const store = useUserStore();
    startSession({ token: 'existing-token', sid: 'sid-1' });
    let refreshCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        return refreshSuccessResponse();
      }
      throw httpError(cfg, 401, { code: 401, message: '用户名或密码错误' });
    };

    const error = await service.post('/auth/login', { username: 'u', password: 'bad' }).catch((err) => err);
    expect(error).toBeTruthy();

    expect(refreshCalls).toBe(0);
    expect(store.isLogin).toBe(true);
    expect(readToken()).toBe('existing-token');
    expect(h.message.error).toHaveBeenCalledWith('用户名或密码错误');
    expect(h.showMsgBox).not.toHaveBeenCalled();
  });

  it('跳过 /auth/logout 的刷新：401 不刷新、不弹重登提示，清理会话', async () => {
    const store = useUserStore();
    startSession({ token: 'old-token', sid: 'sid-1' });
    let refreshCalls = 0;
    let logoutCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        return refreshSuccessResponse();
      }
      if (cfg.url === '/auth/logout') {
        logoutCalls += 1;
        throw httpError(cfg, 401, { code: 401, message: 'Token无效' });
      }
      throw new Error(`unexpected url: ${cfg.url}`);
    };

    await expect(service.post('/auth/logout')).rejects.toBeTruthy();

    expect(refreshCalls).toBe(0);
    expect(logoutCalls).toBe(1);
    expect(store.isLogin).toBe(false);
    expect(readToken()).toBe('');
    expect(h.showMsgBox).not.toHaveBeenCalled();
  });

  it('跳过 /auth/refresh 经 service 调用的刷新：不递归刷新，清理并提示', async () => {
    const store = useUserStore();
    startSession({ token: 'old-token', sid: 'sid-1' });
    let refreshUrlCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshUrlCalls += 1;
        throw httpError(cfg, 401, { code: 401, message: 'Refresh Token无效' });
      }
      throw new Error(`unexpected url: ${cfg.url}`);
    };

    await expect(service.post('/auth/refresh', { sid: 'sid-1' })).rejects.toBeTruthy();

    expect(refreshUrlCalls).toBe(1); // 没有再次触发刷新
    expect(store.isLogin).toBe(false);
    expect(readToken()).toBe('');
    expect(h.showMsgBox).toHaveBeenCalledTimes(1);
    expect(h.showMsgBox.mock.calls[0][1]).toBe('登录已失效，请重新登录');
  });

  it('业务错误契约：HTTP 200 且 code=401 按业务错误处理，不触发刷新、不清理会话', async () => {
    const store = useUserStore();
    startSession({ token: 'existing-token', sid: 'sid-1' });
    let refreshCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        return refreshSuccessResponse();
      }
      return { data: { code: 401, message: '用户名或密码错误', data: null } };
    };

    const error = await service.post('/auth/login', { username: 'u', password: 'bad' }).catch((err) => err);
    expect(error).toMatchObject({ code: 401, message: '用户名或密码错误' });

    expect(refreshCalls).toBe(0);
    expect(store.isLogin).toBe(true);
    expect(readToken()).toBe('existing-token');
    expect(h.message.error).toHaveBeenCalledWith('用户名或密码错误');
    expect(h.showMsgBox).not.toHaveBeenCalled();
  });

  it('业务错误契约：非登录接口 HTTP 200 且 code!=200 仅提示并 reject，不刷新', async () => {
    startSession({ token: 'existing-token', sid: 'sid-1' });
    let refreshCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        return refreshSuccessResponse();
      }
      return { data: { code: 500, message: '业务失败', data: null } };
    };

    const error = await service.get('/some-business').catch((err) => err);
    expect(error).toEqual({ code: 500, message: '业务失败', data: null });
    expect(refreshCalls).toBe(0);
    expect(readToken()).toBe('existing-token');
    expect(h.message.error).toHaveBeenCalledWith('业务失败');
  });

  it('等待刷新期间其他请求已刷新 token：晚到的 401 直接用新 token 重试，不重复刷新', async () => {
    startSession({ token: 'old-token', sid: 'sid-1' });
    const refreshGate = deferred();
    let refreshCalls = 0;
    const protectedCalls = [];
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        return refreshGate.promise;
      }
      const auth = cfg.headers?.Authorization || '';
      protectedCalls.push({ url: cfg.url, auth });
      if (auth === 'Bearer old-token') {
        // 第一个请求立即 401 触发刷新；第二个请求延迟到刷新完成后才返回 401
        if (cfg.url === '/late') {
          await refreshGate.promise;
        }
        throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
      }
      return okResponse({ url: cfg.url, auth });
    };

    const p1 = service.get('/first');
    const pLate = service.get('/late');
    await wait(0);
    await wait(0);
    expect(refreshCalls).toBe(1);
    refreshGate.resolve(refreshSuccessResponse());

    const [r1, rLate] = await Promise.all([p1, pLate]);
    expect(r1).toMatchObject({ code: 200 });
    expect(rLate).toMatchObject({ code: 200 });
    // 仅一次刷新；晚到的 /late 用新 token 重试一次
    expect(refreshCalls).toBe(1);
    expect(protectedCalls.filter((c) => c.url === '/late')).toHaveLength(2);
    expect(protectedCalls.filter((c) => c.auth === 'Bearer new-token').length).toBeGreaterThanOrEqual(2);
  });
});
