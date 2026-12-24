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
        // 与真实 axios 一致：成功响应也携带发起请求的 config，供响应拦截器读取发起身份
        if (response && typeof response === 'object' && !response.config) {
          response.config = cfg;
        }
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
  AUTH_STORAGE_KEYS,
  EXPIRE_TIME_KEY,
  LEGACY_TOKEN_KEY,
  SESSION_SUPERSEDED,
  SID_KEY,
  USER_INFO_KEY,
  __resetSessionForTests,
  getSessionEpoch,
  handleStorageEvent,
  invalidateSessionEpoch,
  isSessionSupersededError,
  readSid,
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

const logText = (spy) =>
  spy.mock.calls
    .map((call) =>
      call
        .map((part) => (typeof part === 'string' ? part : JSON.stringify(part)))
        .join(' '),
    )
    .join('\n');

/** 模拟另一标签页退出旧会话：清除共享存储中的认证 key，并向本标签派发 storage 事件 */
const simulateOtherTabLogout = () => {
  AUTH_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
  return handleStorageEvent({ key: ACCESS_TOKEN_KEY, newValue: null });
};

/** 模拟另一标签页登录新会话：写入新 token/sid 等，并向本标签派发 storage 事件 */
const simulateOtherTabLogin = ({
  token = 'login2-token',
  sid = 'sid-2',
  expireTime = 'new-session-expire',
  userInfo = { id: 2, username: 'bob', role: 'scorer' },
} = {}) => {
  localStorage.setItem(ACCESS_TOKEN_KEY, token);
  localStorage.setItem(LEGACY_TOKEN_KEY, token);
  localStorage.setItem(SID_KEY, sid);
  localStorage.setItem(EXPIRE_TIME_KEY, expireTime);
  localStorage.setItem(USER_INFO_KEY, JSON.stringify(userInfo));
  return handleStorageEvent({ key: ACCESS_TOKEN_KEY, newValue: token });
};

/** 模拟另一标签页完成“退出旧会话 → 登录新会话”的跨标签切换 */
const simulateOtherTabSessionSwitch = () => {
  simulateOtherTabLogout();
  return simulateOtherTabLogin();
};

/** 模拟另一标签页在同一会话内轮换 token：仅 token 变化，sid/userInfo 不变，并向本标签派发 storage 事件 */
const simulateOtherTabTokenRotation = ({ token = 'rotated-token' } = {}) => {
  localStorage.setItem(ACCESS_TOKEN_KEY, token);
  localStorage.setItem(LEGACY_TOKEN_KEY, token);
  return handleStorageEvent({ key: ACCESS_TOKEN_KEY, newValue: token });
};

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

  it('旧会话在途刷新业务失败（200+code 401）晚到：按 SESSION_SUPERSEDED 丢弃，保留已登录的新会话', async () => {
    const store = useUserStore();
    startSession({
      token: 'old-token',
      sid: 'sid-1',
      expireTime: 'e1',
      userInfo: { id: 1, username: 'alice', role: 'admin' },
    });

    const refreshGate = deferred();
    let refreshCalls = 0;
    let protectedCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        await refreshGate.promise;
        return { data: { code: 401, message: 'Refresh Token无效', data: null } };
      }
      protectedCalls += 1;
      throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
    };

    const pending = service.get('/protected');
    await wait(0);
    await wait(0);
    expect(refreshCalls).toBe(1);

    // 刷新在途期间：另一标签退出旧会话 A 并登录新会话 B（epoch 递增，共享存储写入新 token/sid）
    simulateOtherTabSessionSwitch();
    const epochAfterSwitch = getSessionEpoch();
    expect(store.isLogin).toBe(true);
    expect(store.token).toBe('login2-token');
    expect(store.sid).toBe('sid-2');

    // 旧刷新随后失败（业务 401）：旧代码会清理新会话并提示重登
    refreshGate.resolve();
    const error = await pending.catch((err) => err);

    // 新会话完整保留：token/sid/localStorage/Store 均不受旧刷新失败影响
    expect(store.isLogin).toBe(true);
    expect(store.token).toBe('login2-token');
    expect(store.sid).toBe('sid-2');
    expect(readToken()).toBe('login2-token');
    expect(readSid()).toBe('sid-2');
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe('login2-token');
    expect(localStorage.getItem(SID_KEY)).toBe('sid-2');
    expect(localStorage.getItem(EXPIRE_TIME_KEY)).toBe('new-session-expire');
    expect(getSessionEpoch()).toBe(epochAfterSwitch);
    expect(h.showMsgBox).not.toHaveBeenCalled();
    // 旧刷新失败按 SESSION_SUPERSEDED 丢弃，不重试原请求
    expect(isSessionSupersededError(error)).toBe(true);
    expect(error.code).toBe(SESSION_SUPERSEDED);
    expect(protectedCalls).toBe(1);
  });

  it('旧会话在途刷新超时晚到：按 SESSION_SUPERSEDED 丢弃，保留已登录的新会话且不提示', async () => {
    const store = useUserStore();
    startSession({
      token: 'old-token',
      sid: 'sid-1',
      expireTime: 'e1',
      userInfo: { id: 1, username: 'alice', role: 'admin' },
    });

    const refreshGate = deferred();
    let refreshCalls = 0;
    let protectedCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        await refreshGate.promise;
        const timeoutError = new Error('timeout of 10000ms exceeded');
        timeoutError.code = 'ECONNABORTED';
        timeoutError.isAxiosError = true;
        throw timeoutError;
      }
      protectedCalls += 1;
      throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
    };

    const pending = service.get('/protected');
    await wait(0);
    await wait(0);
    expect(refreshCalls).toBe(1);

    simulateOtherTabSessionSwitch();
    const epochAfterSwitch = getSessionEpoch();

    // 旧刷新随后网络超时：不得清理新会话、不得弹重登提示
    refreshGate.resolve();
    const error = await pending.catch((err) => err);

    expect(store.isLogin).toBe(true);
    expect(store.token).toBe('login2-token');
    expect(store.sid).toBe('sid-2');
    expect(readToken()).toBe('login2-token');
    expect(readSid()).toBe('sid-2');
    expect(getSessionEpoch()).toBe(epochAfterSwitch);
    expect(h.showMsgBox).not.toHaveBeenCalled();
    expect(isSessionSupersededError(error)).toBe(true);
    expect(error.code).toBe(SESSION_SUPERSEDED);
    expect(protectedCalls).toBe(1);
  });

  it('跨标签“退出旧会话→登录新会话”事件序列后，旧刷新 5xx 失败晚到：不清理新会话、不提示', async () => {
    const store = useUserStore();
    startSession({
      token: 'old-token',
      sid: 'sid-1',
      expireTime: 'e1',
      userInfo: { id: 1, username: 'alice', role: 'admin' },
    });

    const refreshGate = deferred();
    let refreshCalls = 0;
    let protectedCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        await refreshGate.promise;
        throw httpError(cfg, 503, { code: 503, message: '服务暂不可用' });
      }
      protectedCalls += 1;
      throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
    };

    const pending = service.get('/protected');
    await wait(0);
    await wait(0);
    expect(refreshCalls).toBe(1);

    // 步骤 1：另一标签退出旧会话 → 本标签收到 storage 事件后清理会话并递增 epoch
    const logoutEvent = simulateOtherTabLogout();
    expect(logoutEvent).toMatchObject({ type: 'cleared', external: true });
    expect(store.isLogin).toBe(false);
    expect(readToken()).toBe('');
    expect(readSid()).toBe('');

    // 步骤 2：另一标签登录新会话 → 本标签同步到新 token/sid 并再次递增 epoch
    const loginEvent = simulateOtherTabLogin();
    expect(loginEvent).toMatchObject({ type: 'synced', tokenChanged: true, external: true });
    const epochAfterSwitch = getSessionEpoch();
    expect(store.isLogin).toBe(true);
    expect(store.token).toBe('login2-token');
    expect(store.sid).toBe('sid-2');

    // 步骤 3：旧会话在途刷新返回 5xx → 按 SESSION_SUPERSEDED 丢弃，新会话保留且不提示
    refreshGate.resolve();
    const error = await pending.catch((err) => err);

    expect(store.isLogin).toBe(true);
    expect(store.token).toBe('login2-token');
    expect(store.sid).toBe('sid-2');
    expect(readToken()).toBe('login2-token');
    expect(readSid()).toBe('sid-2');
    expect(localStorage.getItem(SID_KEY)).toBe('sid-2');
    expect(getSessionEpoch()).toBe(epochAfterSwitch);
    expect(h.showMsgBox).not.toHaveBeenCalled();
    expect(isSessionSupersededError(error)).toBe(true);
    expect(error.code).toBe(SESSION_SUPERSEDED);
    expect(protectedCalls).toBe(1);
  });

  it('旧会话缺少 sid 时刷新失败晚到（另一标签在本标签处理 401 间隙登录新会话）：按 SESSION_SUPERSEDED 丢弃', async () => {
    const store = useUserStore();
    // 旧会话只有 token、没有 sid（历史登录态或会话字段缺失）
    startSession({ token: 'old-token' });
    expect(readSid()).toBe('');

    let refreshCalls = 0;
    let protectedCalls = 0;
    let epochAfterSwitch = null;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        return refreshSuccessResponse();
      }
      if (cfg.url === '/old-request-2') {
        // 旧请求 2 的 401 在旧请求 1 之后返回：两次微任务让旧请求 1 的“缺 sid”刷新失败
        // 先进入处理链，再模拟另一标签完成“退出旧会话 + 登录新会话”，
        // 等价于真实浏览器中另一标签在旧刷新失败被处理的间隙完成切换。
        await Promise.resolve();
        await Promise.resolve();
        simulateOtherTabSessionSwitch();
        epochAfterSwitch = getSessionEpoch();
        throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
      }
      protectedCalls += 1;
      throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
    };

    const firstRequest = service.get('/old-request-1');
    const secondRequest = service.get('/old-request-2');
    const [firstError, secondError] = await Promise.all([
      firstRequest.catch((err) => err),
      secondRequest.catch((err) => err),
    ]);

    // 缺 sid 时不发出刷新请求；两条旧请求的失败都按 SESSION_SUPERSEDED 丢弃
    expect(refreshCalls).toBe(0);
    expect(protectedCalls).toBe(1);

    // 新会话完整保留，且旧失败处理未额外清理/递增 epoch
    expect(epochAfterSwitch).not.toBeNull();
    expect(store.isLogin).toBe(true);
    expect(store.token).toBe('login2-token');
    expect(store.sid).toBe('sid-2');
    expect(readToken()).toBe('login2-token');
    expect(readSid()).toBe('sid-2');
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe('login2-token');
    expect(getSessionEpoch()).toBe(epochAfterSwitch);
    expect(h.showMsgBox).not.toHaveBeenCalled();
    expect(isSessionSupersededError(firstError)).toBe(true);
    expect(isSessionSupersededError(secondError)).toBe(true);
    expect(firstError.code).toBe(SESSION_SUPERSEDED);
  });

  it('另一标签退出后旧会话在途刷新失败（会话已清空、sid 缺失）：按 SESSION_SUPERSEDED 丢弃，不弹重登提示', async () => {
    const store = useUserStore();
    startSession({
      token: 'old-token',
      sid: 'sid-1',
      expireTime: 'e1',
      userInfo: { id: 1, username: 'alice', role: 'admin' },
    });

    const refreshGate = deferred();
    let refreshCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        await refreshGate.promise;
        return { data: { code: 401, message: 'Refresh Token无效', data: null } };
      }
      throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
    };

    const pending = service.get('/protected');
    await wait(0);
    await wait(0);
    expect(refreshCalls).toBe(1);

    // 刷新在途期间另一标签退出旧会话：本标签会话被清空、sid 缺失、epoch 递增
    simulateOtherTabLogout();
    expect(readToken()).toBe('');
    expect(readSid()).toBe('');
    expect(store.isLogin).toBe(false);
    const epochAfterLogout = getSessionEpoch();

    // 旧刷新随后失败：用户已主动退出，不得再清理/递增 epoch/弹重登提示
    refreshGate.resolve();
    const error = await pending.catch((err) => err);

    expect(readToken()).toBe('');
    expect(readSid()).toBe('');
    expect(store.isLogin).toBe(false);
    expect(getSessionEpoch()).toBe(epochAfterLogout);
    expect(h.showMsgBox).not.toHaveBeenCalled();
    expect(isSessionSupersededError(error)).toBe(true);
    expect(error.code).toBe(SESSION_SUPERSEDED);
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

  it('同会话跨标签轮换 token 后旧刷新失败晚到（无 storage 事件、epoch/sid 不变）：按 SESSION_SUPERSEDED 丢弃，保留新 token 不提示', async () => {
    const store = useUserStore();
    startSession({
      token: 'old-token',
      sid: 'sid-1',
      expireTime: 'e1',
      userInfo: { id: 1, username: 'alice', role: 'admin' },
    });
    const epochAtStart = getSessionEpoch();
    expect(store.isLogin).toBe(true);

    const refreshGate = deferred();
    let refreshCalls = 0;
    let protectedCalls = 0;
    h.axiosState.transport = async (cfg) => {
      if (cfg.url === '/auth/refresh') {
        refreshCalls += 1;
        await refreshGate.promise;
        return { data: { code: 401, message: 'Refresh Token无效', data: null } };
      }
      protectedCalls += 1;
      throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
    };

    const pending = service.get('/protected');
    await wait(0);
    await wait(0);
    expect(refreshCalls).toBe(1);

    // 刷新在途期间：同账号另一标签在同一会话内轮换 token（sid/epoch 不变、
    // 不向本标签派发 storage 事件），仅共享存储中的 token 已更新
    localStorage.setItem(ACCESS_TOKEN_KEY, 'rotated-token');
    localStorage.setItem(LEGACY_TOKEN_KEY, 'rotated-token');
    expect(getSessionEpoch()).toBe(epochAtStart);
    expect(readSid()).toBe('sid-1');
    expect(readToken()).toBe('rotated-token');

    // 旧刷新随后失败（业务 401）：修复前只比较 epoch/sid，会误清新轮换的 token 并弹重登
    refreshGate.resolve();
    const error = await pending.catch((err) => err);

    // 新 token 保留、未登出、不弹重登提示、旧请求不重试；旧刷新失败按 SESSION_SUPERSEDED 丢弃
    expect(isSessionSupersededError(error)).toBe(true);
    expect(error.code).toBe(SESSION_SUPERSEDED);
    expect(refreshCalls).toBe(1);
    expect(protectedCalls).toBe(1);
    expect(readToken()).toBe('rotated-token');
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe('rotated-token');
    expect(localStorage.getItem(LEGACY_TOKEN_KEY)).toBe('rotated-token');
    expect(readSid()).toBe('sid-1');
    expect(localStorage.getItem(SID_KEY)).toBe('sid-1');
    expect(getSessionEpoch()).toBe(epochAtStart);
    expect(store.isLogin).toBe(true);
    expect(h.showMsgBox).not.toHaveBeenCalled();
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

describe('request.js 按发起身份抑制过期请求的通用错误提示（Issue #44）', () => {
  const SESSION_A = {
    token: 'old-token',
    sid: 'sid-1',
    expireTime: 'e1',
    userInfo: { id: 1, username: 'alice', role: 'admin' },
  };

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

  it.each([
    [400, '参数错误'],
    [403, '没有权限'],
    [404, '资源不存在'],
    [500, '服务器异常'],
  ])(
    'A 发起的请求切到 B 后以 HTTP %i 晚到失败：跳过通用 message.error，仍 reject 原错误并保留 requestId/日志',
    async (status, backendMessage) => {
      startSession(SESSION_A);
      const gate = deferred();
      let sentRequestId = '';
      h.axiosState.transport = async (cfg) => {
        sentRequestId = cfg._requestId;
        await gate.promise;
        throw httpError(cfg, status, { code: status, message: backendMessage });
      };

      const pending = service.get(`/stale-${status}`);
      await wait(0);
      expect(h.message.error).not.toHaveBeenCalled();

      // A 的在途请求尚未返回时，另一标签退出 A 并登录 B（epoch 与 sid 均变化）
      simulateOtherTabSessionSwitch();
      const epochAfterSwitch = getSessionEpoch();
      expect(readToken()).toBe('login2-token');
      expect(readSid()).toBe('sid-2');
      expect(epochAfterSwitch).not.toBe(1);

      gate.resolve();
      const error = await pending.catch((err) => err);

      // 不再向 B 弹旧请求的通用错误提示
      expect(h.message.error).not.toHaveBeenCalled();
      expect(h.showMsgBox).not.toHaveBeenCalled();
      // 仍 reject 原错误并保留 requestId，错误信息/状态码契约不变
      expect(error).toBeInstanceOf(Error);
      expect(error.message).toBe(backendMessage);
      expect(error.response.status).toBe(status);
      expect(error.requestId).toBe(sentRequestId);
      expect(error.config._authSid).toBe('sid-1');
      expect(error.config._sessionEpoch).not.toBe(epochAfterSwitch);
      // 保留脱敏错误日志用于排查（不输出给用户）
      const text = logText(console.error);
      expect(text).toContain(sentRequestId);
      expect(text).toContain(`/stale-${status}`);
      expect(text).toContain(backendMessage);
      // B 会话完整保留
      expect(readToken()).toBe('login2-token');
      expect(readSid()).toBe('sid-2');
      expect(getSessionEpoch()).toBe(epochAfterSwitch);
    },
  );

  it('A 发起的请求切到 B 后以网络错误晚到失败：跳过通用 message.error，仍 reject 原错误并保留 requestId/日志', async () => {
    startSession(SESSION_A);
    const gate = deferred();
    let sentRequestId = '';
    h.axiosState.transport = async (cfg) => {
      sentRequestId = cfg._requestId;
      await gate.promise;
      throw new Error('Network Error');
    };

    const pending = service.get('/stale-network');
    await wait(0);
    simulateOtherTabSessionSwitch();
    const epochAfterSwitch = getSessionEpoch();

    gate.resolve();
    const error = await pending.catch((err) => err);

    expect(h.message.error).not.toHaveBeenCalled();
    expect(h.showMsgBox).not.toHaveBeenCalled();
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('Network Error');
    expect(error.response).toBeUndefined();
    expect(error.requestId).toBe(sentRequestId);
    expect(error.config._authSid).toBe('sid-1');
    const text = logText(console.error);
    expect(text).toContain(sentRequestId);
    expect(text).toContain('/stale-network');
    expect(text).toContain('Network Error');
    expect(readToken()).toBe('login2-token');
    expect(readSid()).toBe('sid-2');
    expect(getSessionEpoch()).toBe(epochAfterSwitch);
  });

  it('A 发起的请求切到 B 后以业务错误（HTTP 200 + code!=200）晚到：跳过 message.error，保持 reject 载荷与 requestId', async () => {
    startSession(SESSION_A);
    const gate = deferred();
    let sentRequestId = '';
    h.axiosState.transport = async (cfg) => {
      sentRequestId = cfg._requestId;
      await gate.promise;
      return { data: { code: 500, message: '业务失败', data: null } };
    };

    const pending = service.get('/stale-business');
    await wait(0);
    simulateOtherTabSessionSwitch();
    const epochAfterSwitch = getSessionEpoch();

    gate.resolve();
    const error = await pending.catch((err) => err);

    expect(h.message.error).not.toHaveBeenCalled();
    expect(h.showMsgBox).not.toHaveBeenCalled();
    // 业务错误契约不变：reject 原 res，requestId 仍为非枚举属性
    expect(error).toEqual({ code: 500, message: '业务失败', data: null });
    expect(error.requestId).toBe(sentRequestId);
    expect(Object.keys(error)).not.toContain('requestId');
    const text = logText(console.error);
    expect(text).toContain(sentRequestId);
    expect(text).toContain('/stale-business');
    expect(text).toContain('业务失败');
    expect(readToken()).toBe('login2-token');
    expect(readSid()).toBe('sid-2');
    expect(getSessionEpoch()).toBe(epochAfterSwitch);
  });

  it('epoch 未变但 sid 变化（旧身份）的 HTTP 500：同样跳过通用 message.error', async () => {
    startSession(SESSION_A);
    const gate = deferred();
    h.axiosState.transport = async (cfg) => {
      await gate.promise;
      throw httpError(cfg, 500, { code: 500, message: '服务器异常' });
    };

    const pending = service.get('/stale-sid');
    await wait(0);
    const epochBefore = getSessionEpoch();
    // 模拟共享存储中仅 sid 变化（token 未变，session 不递增 epoch）
    localStorage.setItem(SID_KEY, 'sid-other');
    handleStorageEvent({ key: SID_KEY, newValue: 'sid-other' });
    expect(getSessionEpoch()).toBe(epochBefore);
    expect(readSid()).toBe('sid-other');

    gate.resolve();
    const error = await pending.catch((err) => err);

    expect(h.message.error).not.toHaveBeenCalled();
    expect(error.requestId).toBe(error.config._requestId);
    expect(error.config._authSid).toBe('sid-1');
    expect(error.config._sessionEpoch).toBe(epochBefore);
    expect(logText(console.error)).toContain(error.requestId);
  });

  it('同身份 HTTP 500 与网络错误：仍提示通用错误并携带 requestId，reject 原错误', async () => {
    startSession(SESSION_A);
    const sentIds = {};
    h.axiosState.transport = async (cfg) => {
      sentIds[cfg.url] = cfg._requestId;
      if (cfg.url === '/same-500') {
        throw httpError(cfg, 500, { code: 500, message: '服务器异常' });
      }
      throw new Error('Network Error');
    };

    const error500 = await service.get('/same-500').catch((err) => err);
    expect(error500.requestId).toBe(sentIds['/same-500']);
    expect(h.message.error).toHaveBeenCalledTimes(1);
    expect(h.message.error.mock.calls[0][0]).toBe(
      `服务器异常（请求 ID: ${sentIds['/same-500']}）`,
    );

    const networkError = await service.get('/same-network').catch((err) => err);
    expect(networkError.requestId).toBe(sentIds['/same-network']);
    expect(networkError.response).toBeUndefined();
    expect(h.message.error).toHaveBeenCalledTimes(2);
    expect(h.message.error.mock.calls[1][0]).toBe(
      `Network Error（请求 ID: ${sentIds['/same-network']}）`,
    );

    // 同身份请求失败不改变会话
    expect(readToken()).toBe('old-token');
    expect(readSid()).toBe('sid-1');
  });

  it('同身份业务错误（HTTP 200 + code!=200）：仍提示并保持 reject 契约与 requestId', async () => {
    startSession(SESSION_A);
    let sentRequestId = '';
    h.axiosState.transport = async (cfg) => {
      sentRequestId = cfg._requestId;
      return { data: { code: 500, message: '业务失败', data: null } };
    };

    const error = await service.get('/same-business').catch((err) => err);

    expect(h.message.error).toHaveBeenCalledWith('业务失败');
    expect(error).toEqual({ code: 500, message: '业务失败', data: null });
    expect(error.requestId).toBe(sentRequestId);
    expect(Object.keys(error)).not.toContain('requestId');
  });

  it('缺少 _sessionEpoch 的旧式 config 不按旧身份误判：保持原通用提示行为', async () => {
    startSession(SESSION_A);
    simulateOtherTabSessionSwitch();
    h.axiosState.transport = async (cfg) => {
      // 模拟未经过请求拦截器记录代际的 config（无 _sessionEpoch/_authSid），不应被误判为旧身份
      throw httpError(
        { url: '/legacy-config', method: 'get', headers: cfg.headers },
        500,
        { code: 500, message: '服务器异常' },
      );
    };

    const error = await service.get('/legacy-config').catch((err) => err);

    expect(error.message).toBe('服务器异常');
    expect(error.requestId).toBeTruthy();
    expect(h.message.error).toHaveBeenCalledTimes(1);
    expect(h.message.error.mock.calls[0][0]).toContain('服务器异常');
    expect(h.message.error.mock.calls[0][0]).toContain(error.requestId);
  });

  it('同会话跨标签 token 轮换（storage 事件使 epoch 递增、sid 不变）后旧请求 HTTP 500 晚到：仍按同身份提示并保留 requestId', async () => {
    startSession(SESSION_A);
    const gate = deferred();
    let sentRequestId = '';
    h.axiosState.transport = async (cfg) => {
      sentRequestId = cfg._requestId;
      await gate.promise;
      throw httpError(cfg, 500, { code: 500, message: '服务器异常' });
    };

    const pending = service.get('/same-session-rotated-500');
    await wait(0);
    const epochBefore = getSessionEpoch();
    const event = simulateOtherTabTokenRotation();
    // 同会话轮换：storage 同步使 epoch 递增、token 更新，但 sid 未变（不是切换账号）
    expect(event).toMatchObject({ type: 'synced', external: true, tokenChanged: true });
    expect(getSessionEpoch()).toBe(epochBefore + 1);
    expect(readSid()).toBe('sid-1');
    expect(readToken()).toBe('rotated-token');

    gate.resolve();
    const error = await pending.catch((err) => err);

    // 同身份（仅 token 轮换）仍提示一次，不被误判为旧身份
    expect(h.message.error).toHaveBeenCalledTimes(1);
    expect(h.message.error.mock.calls[0][0]).toBe(
      `服务器异常（请求 ID: ${sentRequestId}）`,
    );
    expect(error.message).toBe('服务器异常');
    expect(error.response.status).toBe(500);
    expect(error.requestId).toBe(sentRequestId);
    expect(error.config._authToken).toBe('old-token');
    expect(error.config._sessionEpoch).not.toBe(getSessionEpoch());
    expect(error.config._authSid).toBe('sid-1');
  });

  it('同会话跨标签 token 轮换（storage 事件使 epoch 递增、sid 不变）后旧请求业务错误晚到：仍提示并保持 reject 契约', async () => {
    startSession(SESSION_A);
    const gate = deferred();
    let sentRequestId = '';
    h.axiosState.transport = async (cfg) => {
      sentRequestId = cfg._requestId;
      await gate.promise;
      return { data: { code: 500, message: '业务失败', data: null } };
    };

    const pending = service.get('/same-session-rotated-business');
    await wait(0);
    const epochBefore = getSessionEpoch();
    const event = simulateOtherTabTokenRotation();
    expect(event.tokenChanged).toBe(true);
    expect(getSessionEpoch()).toBe(epochBefore + 1);
    expect(readSid()).toBe('sid-1');
    expect(readToken()).toBe('rotated-token');

    gate.resolve();
    const error = await pending.catch((err) => err);

    expect(h.message.error).toHaveBeenCalledTimes(1);
    expect(h.message.error).toHaveBeenCalledWith('业务失败');
    expect(error).toEqual({ code: 500, message: '业务失败', data: null });
    expect(error.requestId).toBe(sentRequestId);
    expect(Object.keys(error)).not.toContain('requestId');
    // 轮换后的当前会话保留
    expect(readToken()).toBe('rotated-token');
    expect(readSid()).toBe('sid-1');
  });

  it('A 发起请求后退出登录（未再登录）旧请求 HTTP 500 晚到：跳过通用 message.error 并保留 requestId/日志', async () => {
    startSession(SESSION_A);
    const gate = deferred();
    let sentRequestId = '';
    h.axiosState.transport = async (cfg) => {
      sentRequestId = cfg._requestId;
      await gate.promise;
      throw httpError(cfg, 500, { code: 500, message: '服务器异常' });
    };

    const pending = service.get('/after-logout-500');
    await wait(0);
    simulateOtherTabLogout();
    expect(readToken()).toBe('');
    expect(readSid()).toBe('');

    gate.resolve();
    const error = await pending.catch((err) => err);

    expect(h.message.error).not.toHaveBeenCalled();
    expect(h.showMsgBox).not.toHaveBeenCalled();
    expect(error.message).toBe('服务器异常');
    expect(error.requestId).toBe(sentRequestId);
    expect(error.config._authSid).toBe('sid-1');
    expect(logText(console.error)).toContain(sentRequestId);
  });

  it('退出开始（epoch 递增但 token 尚未清理）后旧请求 HTTP 500 晚到：仍视为旧身份跳过通用提示', async () => {
    startSession(SESSION_A);
    const gate = deferred();
    let sentRequestId = '';
    h.axiosState.transport = async (cfg) => {
      sentRequestId = cfg._requestId;
      await gate.promise;
      throw httpError(cfg, 500, { code: 500, message: '服务器异常' });
    };

    const pending = service.get('/logout-epoch-500');
    await wait(0);
    const epochBefore = getSessionEpoch();
    // 退出流程开始（如 userStore.logout 的 invalidateSessionEpoch）：epoch 递增，token/sid 尚未清理
    invalidateSessionEpoch();
    expect(getSessionEpoch()).toBe(epochBefore + 1);
    expect(readToken()).toBe('old-token');
    expect(readSid()).toBe('sid-1');

    gate.resolve();
    const error = await pending.catch((err) => err);

    expect(h.message.error).not.toHaveBeenCalled();
    expect(error.message).toBe('服务器异常');
    expect(error.requestId).toBe(sentRequestId);
    expect(error.config._authToken).toBe('old-token');
    expect(error.config._authSid).toBe('sid-1');
  });
});
