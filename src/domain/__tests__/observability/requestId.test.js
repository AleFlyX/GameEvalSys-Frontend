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

import service, { __resetRequestStateForTests } from '@/utils/request';
import {
  REQUEST_ID_HEADER,
  REQUEST_ID_PATTERN,
  ensureRequestId,
  generateRequestId,
  getHeaderValue,
  isValidRequestId,
  normalizeRequestId,
  readRequestIdFromHeaders,
  resolveRequestId,
  setHeaderCaseInsensitive,
} from '@/utils/requestId';
import {
  __resetSessionForTests,
  startSession,
} from '@/domain/auth/session';
import { resetDynamicRouteState } from '@/domain/dynamicRoutes/dynamicRouteState';

const httpError = (cfg, status, data = {}, headers = {}) => {
  const error = new Error(`Request failed with status code ${status}`);
  error.response = { status, data, headers };
  error.config = cfg;
  return error;
};

const okResponse = (data = {}, headers = {}) => ({
  data: { code: 200, message: 'ok', data },
  headers,
});

const logText = (spy) =>
  spy.mock.calls
    .map((call) =>
      call
        .map((part) => (typeof part === 'string' ? part : JSON.stringify(part)))
        .join(' '),
    )
    .join('\n');

const requestHeader = (cfg) => getHeaderValue(cfg?.headers, REQUEST_ID_HEADER);

describe('请求 ID 与诊断（G06-F / Issue #23）', () => {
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
    resetDynamicRouteState();
    localStorage.clear();
  });

  describe('requestId 工具函数', () => {
    it('generateRequestId 满足后端字符/长度规则且唯一', () => {
      const ids = new Set();
      for (let index = 0; index < 20; index += 1) {
        const id = generateRequestId();
        expect(id).toMatch(REQUEST_ID_PATTERN);
        expect(id.length).toBeGreaterThanOrEqual(8);
        expect(id.length).toBeLessThanOrEqual(64);
        ids.add(id);
      }
      expect(ids.size).toBe(20);
    });

    it('isValidRequestId/normalizeRequestId 校验边界与非法字符', () => {
      expect(isValidRequestId('a'.repeat(8))).toBe(true);
      expect(isValidRequestId('a'.repeat(64))).toBe(true);
      expect(isValidRequestId('a'.repeat(7))).toBe(false);
      expect(isValidRequestId('a'.repeat(65))).toBe(false);
      expect(isValidRequestId('abc def ghi')).toBe(false);
      expect(isValidRequestId('abc/def/ghi')).toBe(false);
      expect(isValidRequestId('abc:def:ghi')).toBe(false);
      expect(isValidRequestId(12345678)).toBe(false);
      expect(normalizeRequestId('  req-1234-abcd  ')).toBe('req-1234-abcd');
      expect(normalizeRequestId('bad id')).toBe('');
      expect(normalizeRequestId(undefined)).toBe('');
    });

    it('header 读写大小写不敏感，兼容普通对象与 AxiosHeaders 风格 get()', () => {
      expect(readRequestIdFromHeaders({ 'X-Request-Id': 'req-1234-abcd' })).toBe('req-1234-abcd');
      expect(readRequestIdFromHeaders({ 'x-request-id': 'req-5678-abcd' })).toBe('req-5678-abcd');
      expect(
        readRequestIdFromHeaders({
          get: (name) => (name.toLowerCase() === 'x-request-id' ? 'req-axios-abcd' : undefined),
        }),
      ).toBe('req-axios-abcd');
      expect(readRequestIdFromHeaders({ 'X-Request-Id': 'bad id' })).toBe('');
      expect(readRequestIdFromHeaders({})).toBe('');
      expect(readRequestIdFromHeaders(undefined)).toBe('');

      const plainHeaders = { 'x-request-id': 'old-id-1234' };
      setHeaderCaseInsensitive(plainHeaders, REQUEST_ID_HEADER, 'new-id-1234');
      expect(plainHeaders).toEqual({ 'X-Request-Id': 'new-id-1234' });
    });

    it('ensureRequestId 生成/沿用/覆盖非法 header，resolveRequestId 优先响应头', () => {
      const generated = ensureRequestId({ headers: {} });
      expect(generated).toMatch(REQUEST_ID_PATTERN);

      const retried = ensureRequestId({
        _requestId: generated,
        headers: { 'X-Request-Id': generated },
      });
      expect(retried).toBe(generated);

      const invalidConfig = { headers: { 'X-Request-Id': 'bad id!' } };
      const replaced = ensureRequestId(invalidConfig);
      expect(replaced).toMatch(REQUEST_ID_PATTERN);
      expect(replaced).not.toBe('bad id!');
      expect(requestHeader(invalidConfig)).toBe(replaced);

      const validConfig = { headers: { 'x-request-id': 'caller-id-1234' } };
      expect(ensureRequestId(validConfig)).toBe('caller-id-1234');
      expect(requestHeader(validConfig)).toBe('caller-id-1234');

      expect(
        resolveRequestId({
          headers: { 'x-request-id': 'server-id-1234' },
          config: { _requestId: 'client-id-1234' },
        }),
      ).toBe('server-id-1234');
      expect(resolveRequestId({ config: { _requestId: 'client-id-1234' } })).toBe(
        'client-id-1234',
      );
    });
  });

  describe('请求头与响应头', () => {
    it('每个请求携带合法 X-Request-Id；响应头大小写兼容读取；成功响应返回结构不变', async () => {
      const sent = [];
      h.axiosState.transport = async (cfg) => {
        sent.push(requestHeader(cfg));
        return okResponse({ url: '/projects' }, { 'x-request-id': requestHeader(cfg) });
      };

      const res = await service.get('/projects');
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatch(REQUEST_ID_PATTERN);
      expect(res).toMatchObject({ code: 200, data: { url: '/projects' } });
      expect(res.requestId).toBe(sent[0]);
      expect(Object.keys(res)).not.toContain('requestId');
      expect(h.message.error).not.toHaveBeenCalled();
      expect(console.error).not.toHaveBeenCalled();
    });

    it('调用方合法 X-Request-Id 被沿用；非法值被替换为合法生成值', async () => {
      const sent = [];
      h.axiosState.transport = async (cfg) => {
        sent.push(requestHeader(cfg));
        return okResponse({});
      };

      await service.get('/custom', { headers: { 'x-request-id': 'caller-id-1234' } });
      await service.get('/custom-bad', { headers: { 'X-Request-Id': 'bad id!' } });

      expect(sent[0]).toBe('caller-id-1234');
      expect(sent[1]).toMatch(REQUEST_ID_PATTERN);
      expect(sent[1]).not.toBe('bad id!');
    });
  });

  describe('错误日志与提示', () => {
    it('HTTP 500：错误对象/提示/控制台日志均含 requestId（优先响应头）', async () => {
      h.axiosState.transport = async (cfg) => {
        throw httpError(
          cfg,
          500,
          { code: 500, message: '服务器异常' },
          { 'X-Request-Id': 'server-rid-1234' },
        );
      };

      const error = await service.get('/fail').catch((err) => err);
      expect(error.requestId).toBe('server-rid-1234');
      expect(h.message.error).toHaveBeenCalledTimes(1);
      const toast = h.message.error.mock.calls[0][0];
      expect(toast).toContain('服务器异常');
      expect(toast).toContain('server-rid-1234');

      const text = logText(console.error);
      expect(text).toContain('server-rid-1234');
      expect(text).toContain('GET');
      expect(text).toContain('/fail');
      expect(text).toContain('500');
    });

    it('后端未返回响应头时使用前端生成值作为错误 requestId/提示/日志', async () => {
      const sent = [];
      h.axiosState.transport = async (cfg) => {
        sent.push(requestHeader(cfg));
        throw httpError(cfg, 403, { code: 403, message: '无权访问' });
      };

      const error = await service.get('/forbidden').catch((err) => err);
      expect(sent[0]).toMatch(REQUEST_ID_PATTERN);
      expect(error.requestId).toBe(sent[0]);
      expect(h.message.error.mock.calls[0][0]).toContain(sent[0]);
      expect(logText(console.error)).toContain(sent[0]);
    });

    it('网络错误（无响应）提示与日志含前端生成 requestId', async () => {
      const sent = [];
      h.axiosState.transport = async (cfg) => {
        sent.push(requestHeader(cfg));
        throw new Error('Network Error');
      };

      const error = await service.get('/network').catch((err) => err);
      expect(error.requestId).toBe(sent[0]);
      const toast = h.message.error.mock.calls[0][0];
      expect(toast).toContain('Network Error');
      expect(toast).toContain(sent[0]);
      expect(logText(console.error)).toContain(sent[0]);
    });

    it('日志与提示不泄露 token、密码、Authorization 或完整响应体', async () => {
      const secretToken = 'super-secret-token-value';
      const secretPassword = 'super-secret-password-value';
      const secretBody = 'full-response-body-marker';
      h.axiosState.transport = async (cfg) => {
        throw httpError(
          cfg,
          500,
          { code: 500, message: 'boom', data: { secret: secretBody } },
          { 'x-request-id': 'sensitive-rid-1234' },
        );
      };

      const error = await service
        .post('/auth/login', { username: 'alice', password: secretPassword }, {
          headers: { Authorization: `Bearer ${secretToken}` },
        })
        .catch((err) => err);

      expect(error.requestId).toBe('sensitive-rid-1234');
      const text = logText(console.error);
      expect(text).toContain('sensitive-rid-1234');
      expect(text).not.toContain(secretToken);
      expect(text).not.toContain(secretPassword);
      expect(text).not.toContain(secretBody);
      expect(text).not.toContain('Bearer');
      expect(text).not.toContain('Authorization');
      const toastText = h.message.error.mock.calls.map((call) => String(call[0])).join('\n');
      expect(toastText).not.toContain(secretToken);
      expect(toastText).not.toContain(secretPassword);
      expect(toastText).not.toContain(secretBody);
    });

    it('业务错误（HTTP 200 + code!=200）保持既有提示与 reject 契约，requestId 进入日志与 error.requestId', async () => {
      h.axiosState.transport = async () => ({
        data: { code: 500, message: '业务失败', data: null },
        headers: { 'X-Request-Id': 'biz-rid-1234' },
      });

      const error = await service.get('/some-business').catch((err) => err);
      expect(error).toEqual({ code: 500, message: '业务失败', data: null });
      expect(error.requestId).toBe('biz-rid-1234');
      expect(Object.keys(error)).not.toContain('requestId');
      expect(h.message.error).toHaveBeenCalledWith('业务失败');
      const text = logText(console.error);
      expect(text).toContain('biz-rid-1234');
      expect(text).toContain('业务失败');
    });

    it('登录 401 保持既有提示文案；日志含 requestId 且不泄露密码', async () => {
      const secretPassword = 'login-password-value';
      h.axiosState.transport = async (cfg) => {
        throw httpError(
          cfg,
          401,
          { code: 401, message: '用户名或密码错误' },
          { 'x-request-id': 'login-rid-1234' },
        );
      };

      const error = await service
        .post('/auth/login', { username: 'alice', password: secretPassword })
        .catch((err) => err);
      expect(error.requestId).toBe('login-rid-1234');
      expect(h.message.error).toHaveBeenCalledWith('用户名或密码错误');
      expect(h.showMsgBox).not.toHaveBeenCalled();
      const text = logText(console.error);
      expect(text).toContain('login-rid-1234');
      expect(text).not.toContain(secretPassword);
    });
  });

  describe('401 刷新/重试与请求 ID', () => {
    it('同一逻辑请求重试沿用同一 X-Request-Id；/auth/refresh 使用独立请求 ID', async () => {
      startSession({
        token: 'old-token',
        sid: 'sid-1',
        expireTime: '2026-01-01 00:00:00',
        userInfo: { id: 1, role: 'admin' },
      });

      const protectedCalls = [];
      const refreshCalls = [];
      h.axiosState.transport = async (cfg) => {
        if (cfg.url === '/auth/refresh') {
          refreshCalls.push({ id: requestHeader(cfg), data: cfg.data, cfg });
          return {
            data: {
              code: 200,
              message: '刷新成功',
              data: { token: 'new-token', sid: 'sid-1', expireTime: '2026-01-01 04:00:00' },
            },
            headers: { 'x-request-id': 'refresh-rid-1234' },
          };
        }
        const auth = cfg.headers?.Authorization || '';
        protectedCalls.push({ id: requestHeader(cfg), auth, cfg });
        if (auth === 'Bearer old-token') {
          throw httpError(
            cfg,
            401,
            { code: 401, message: 'Unauthorized' },
            { 'x-request-id': requestHeader(cfg) },
          );
        }
        return okResponse({ url: cfg.url }, { 'X-Request-Id': requestHeader(cfg) });
      };

      const res = await service.get('/protected');
      expect(res).toMatchObject({ code: 200, data: { url: '/protected' } });

      expect(protectedCalls).toHaveLength(2);
      expect(protectedCalls[0].auth).toBe('Bearer old-token');
      expect(protectedCalls[1].auth).toBe('Bearer new-token');
      // 重试沿用同一请求 ID
      expect(protectedCalls[0].id).toMatch(REQUEST_ID_PATTERN);
      expect(protectedCalls[1].id).toBe(protectedCalls[0].id);
      expect(res.requestId).toBe(protectedCalls[0].id);

      // 刷新请求是独立 HTTP 请求，有自己的合法 ID
      expect(refreshCalls).toHaveLength(1);
      expect(refreshCalls[0].id).toMatch(REQUEST_ID_PATTERN);
      expect(refreshCalls[0].id).not.toBe(protectedCalls[0].id);
      expect(refreshCalls[0].data).toEqual({ sid: 'sid-1' });

      expect(h.showMsgBox).not.toHaveBeenCalled();
    });

    it('刷新失败：保持既有重登提示；日志包含刷新请求 requestId 且不泄露 token', async () => {
      startSession({
        token: 'old-token',
        sid: 'sid-1',
        expireTime: '2026-01-01 00:00:00',
        userInfo: { id: 1, role: 'admin' },
      });

      h.axiosState.transport = async (cfg) => {
        if (cfg.url === '/auth/refresh') {
          return {
            data: { code: 401, message: 'refresh invalid', data: null },
            headers: { 'x-request-id': 'refresh-fail-1234' },
          };
        }
        throw httpError(cfg, 401, { code: 401, message: 'Unauthorized' });
      };

      await expect(service.get('/protected')).rejects.toBeTruthy();
      expect(h.showMsgBox).toHaveBeenCalledTimes(1);
      expect(h.showMsgBox.mock.calls[0][1]).toBe('登录已失效，请重新登录');

      const text = logText(console.error);
      expect(text).toContain('refresh-fail-1234');
      expect(text).not.toContain('old-token');
      expect(text).not.toContain('new-token');
    });
  });
});
