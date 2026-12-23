import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ACCESS_TOKEN_KEY,
  AUTH_STORAGE_KEYS,
  EXPIRE_TIME_KEY,
  LEGACY_TOKEN_KEY,
  SESSION_SUPERSEDED,
  SID_KEY,
  USER_INFO_KEY,
  __resetSessionForTests,
  clearSession,
  createSessionSupersededError,
  getSessionEpoch,
  handleStorageEvent,
  hasSession,
  initSessionStorageSync,
  invalidateSessionEpoch,
  isSessionSupersededError,
  migrateSessionStorage,
  readExpireTime,
  readSession,
  readSid,
  readToken,
  readUserInfo,
  saveSession,
  startSession,
  subscribeSession,
  updateSession,
} from '../../auth/session';
import {
  menuTree,
  routesReady,
  setDynamicMenuTree,
  setDynamicRoutesReady,
} from '../../dynamicRoutes/dynamicRouteState';

describe('auth session 统一会话模块（F03）', () => {
  beforeEach(() => {
    localStorage.clear();
    __resetSessionForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    __resetSessionForTests();
  });

  describe('读写与旧 key 迁移', () => {
    it('旧 key token 迁移到 accessToken，同时保留 token 兼容', () => {
      localStorage.setItem('token', 'legacy-token');
      localStorage.setItem('sid', 'legacy-sid');
      localStorage.setItem('expireTime', '2026-01-01 00:00:00');
      localStorage.setItem('userInfo', JSON.stringify({ id: 1, role: 'admin' }));

      const migration = migrateSessionStorage();
      expect(migration).toEqual({ migrated: true, token: 'legacy-token' });
      expect(localStorage.getItem('accessToken')).toBe('legacy-token');
      expect(localStorage.getItem('token')).toBe('legacy-token');

      const session = readSession();
      expect(session.token).toBe('legacy-token');
      expect(session.sid).toBe('legacy-sid');
      expect(session.expireTime).toBe('2026-01-01 00:00:00');
      expect(session.userInfo).toEqual({ id: 1, role: 'admin' });
      expect(hasSession()).toBe(true);
    });

    it('两个 key 不一致时以 accessToken 为准并同步旧 key', () => {
      localStorage.setItem('accessToken', 'new-token');
      localStorage.setItem('token', 'old-token');

      expect(readToken()).toBe('new-token');
      expect(localStorage.getItem('token')).toBe('new-token');
      expect(localStorage.getItem('accessToken')).toBe('new-token');
    });

    it('startSession 写入全部字段并同步 accessToken/token，updateSession 只更新传入字段', () => {
      const events = [];
      const unsubscribe = subscribeSession((event) => events.push(event));

      const beforeEpoch = getSessionEpoch();
      startSession({
        token: 't1',
        sid: 's1',
        expireTime: '2026-01-01 00:00:00',
        userInfo: { id: 1, username: 'alice', role: 'admin' },
      });

      expect(getSessionEpoch()).toBe(beforeEpoch + 1);
      expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe('t1');
      expect(localStorage.getItem(LEGACY_TOKEN_KEY)).toBe('t1');
      expect(localStorage.getItem(SID_KEY)).toBe('s1');
      expect(localStorage.getItem(EXPIRE_TIME_KEY)).toBe('2026-01-01 00:00:00');
      expect(readUserInfo()).toEqual({ id: 1, username: 'alice', role: 'admin' });
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: 'updated', source: 'login' });
      expect(events[0].session.token).toBe('t1');

      const epochAfterLogin = getSessionEpoch();
      updateSession({ token: 't2', expireTime: '2026-01-01 04:00:00' });
      expect(getSessionEpoch()).toBe(epochAfterLogin);
      expect(readToken()).toBe('t2');
      expect(localStorage.getItem('token')).toBe('t2');
      expect(readSid()).toBe('s1');
      expect(readExpireTime()).toBe('2026-01-01 04:00:00');
      expect(events[1]).toMatchObject({ type: 'updated', source: 'refresh' });

      unsubscribe();
      saveSession({ token: 't3' });
      expect(events).toHaveLength(2);
    });

    it('startSession 清理旧会话残留字段（旧 sid/expireTime/userInfo/refreshToken）', () => {
      localStorage.setItem('refreshToken', 'legacy-refresh');
      startSession({ token: 't1', sid: 's1', expireTime: 'e1', userInfo: { id: 1 } });

      startSession({ token: 't2' });
      expect(readToken()).toBe('t2');
      expect(readSid()).toBe('');
      expect(readExpireTime()).toBe('');
      expect(readUserInfo()).toBeNull();
      expect(localStorage.getItem('refreshToken')).toBeNull();
    });

    it('invalidateSessionEpoch 单独递增 epoch（logout 竞态）', () => {
      const before = getSessionEpoch();
      expect(invalidateSessionEpoch()).toBe(before + 1);
      expect(getSessionEpoch()).toBe(before + 1);
    });
  });

  describe('异常 localStorage 与损坏 JSON 容错', () => {
    it.each(['{bad-json', 'undefined', 'null', '[]', '123', '"text"'])(
      '损坏/非对象 userInfo（%s）不抛错并回退为空',
      (raw) => {
        localStorage.setItem('userInfo', raw);
        expect(() => readUserInfo()).not.toThrow();
        expect(readUserInfo()).toBeNull();
        expect(localStorage.getItem('userInfo')).toBeNull();
      },
    );

    it('缺省/空 userInfo 返回 null 且不抛错', () => {
      expect(readUserInfo()).toBeNull();
      localStorage.setItem('userInfo', '');
      expect(readUserInfo()).toBeNull();
    });

    it('合法 userInfo 正常解析', () => {
      localStorage.setItem('userInfo', JSON.stringify({ id: 2, permissions: ['menu:a:view'] }));
      expect(readUserInfo()).toEqual({ id: 2, permissions: ['menu:a:view'] });
      expect(readSession().userInfo).toEqual({ id: 2, permissions: ['menu:a:view'] });
    });

    it('localStorage 全部方法抛错时不抛错，并退回内存兜底', () => {
      const brokenStorage = {
        getItem: vi.fn(() => {
          throw new Error('storage blocked');
        }),
        setItem: vi.fn(() => {
          throw new Error('quota exceeded');
        }),
        removeItem: vi.fn(() => {
          throw new Error('storage blocked');
        }),
      };
      vi.stubGlobal('localStorage', brokenStorage);
      __resetSessionForTests();

      expect(() => readSession()).not.toThrow();
      expect(readToken()).toBe('');
      expect(readUserInfo()).toBeNull();

      expect(() =>
        startSession({
          token: 'mem-token',
          sid: 'mem-sid',
          expireTime: 'mem-expire',
          userInfo: { id: 9, role: 'scorer' },
        }),
      ).not.toThrow();
      expect(readToken()).toBe('mem-token');
      expect(readSid()).toBe('mem-sid');
      expect(readExpireTime()).toBe('mem-expire');
      expect(readUserInfo()).toEqual({ id: 9, role: 'scorer' });

      expect(() => clearSession({ resetRoutes: false })).not.toThrow();
      expect(readToken()).toBe('');
      expect(readSid()).toBe('');
      expect(readUserInfo()).toBeNull();
    });
  });

  describe('clearSession 统一清理与订阅通知', () => {
    it('清理全部认证 key、递增 epoch、重置动态路由并通知 cleared', () => {
      startSession({
        token: 't1',
        sid: 's1',
        expireTime: 'e1',
        userInfo: { id: 1, role: 'admin' },
      });
      localStorage.setItem('refreshToken', 'legacy-refresh');
      setDynamicMenuTree([{ menuCode: 'home', title: '首页' }]);
      setDynamicRoutesReady(true);

      const events = [];
      const unsubscribe = subscribeSession((event) => events.push(event));
      const beforeEpoch = getSessionEpoch();

      const cleared = clearSession({ source: 'logout', external: false });

      expect(cleared).toEqual({ token: '', sid: '', expireTime: '', userInfo: null });
      expect(getSessionEpoch()).toBe(beforeEpoch + 1);
      AUTH_STORAGE_KEYS.forEach((key) => {
        expect(localStorage.getItem(key)).toBeNull();
      });
      expect(localStorage.getItem('refreshToken')).toBeNull();
      expect(routesReady.value).toBe(false);
      expect(menuTree.value).toEqual([]);
      expect(localStorage.getItem('menuTree')).toBeNull();

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: 'cleared', source: 'logout', external: false });
      expect(events[0].epoch).toBe(getSessionEpoch());
      unsubscribe();
    });

    it('订阅回调抛错不影响其他订阅者与清理流程', () => {
      const second = vi.fn();
      const unsubscribeBad = subscribeSession(() => {
        throw new Error('listener crash');
      });
      const unsubscribeGood = subscribeSession(second);
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      expect(() => clearSession({ resetRoutes: false })).not.toThrow();
      expect(second).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalled();

      warnSpy.mockRestore();
      unsubscribeBad();
      unsubscribeGood();
    });
  });

  describe('会话代际错误', () => {
    it('识别 SESSION_SUPERSEDED 错误', () => {
      const error = createSessionSupersededError();
      expect(error.code).toBe(SESSION_SUPERSEDED);
      expect(isSessionSupersededError(error)).toBe(true);
      expect(isSessionSupersededError({ code: SESSION_SUPERSEDED })).toBe(true);
      expect(isSessionSupersededError({ isSessionSuperseded: true })).toBe(true);
      expect(isSessionSupersededError(new Error('plain'))).toBe(false);
      expect(isSessionSupersededError(null)).toBe(false);
    });
  });

  describe('多标签同步（storage 事件）', () => {
    it('外部退出：清理会话、递增 epoch、重置动态路由并通知 cleared external', () => {
      startSession({
        token: 't1',
        sid: 's1',
        expireTime: 'e1',
        userInfo: { id: 1, role: 'admin' },
      });
      setDynamicRoutesReady(true);
      const events = [];
      subscribeSession((event) => events.push(event));
      const beforeEpoch = getSessionEpoch();

      // 另一个标签页退出：认证 key 被移除
      AUTH_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
      const result = handleStorageEvent({ key: ACCESS_TOKEN_KEY, newValue: null });

      expect(result.type).toBe('cleared');
      expect(result.external).toBe(true);
      expect(getSessionEpoch()).toBe(beforeEpoch + 1);
      expect(readToken()).toBe('');
      expect(routesReady.value).toBe(false);
      expect(events[0]).toMatchObject({ type: 'cleared', external: true });
    });

    it('外部登录：同步 token 并递增 epoch；仅 userInfo 变化时不误增 epoch', () => {
      const events = [];
      subscribeSession((event) => events.push(event));

      localStorage.setItem(ACCESS_TOKEN_KEY, 'external-token');
      localStorage.setItem(LEGACY_TOKEN_KEY, 'external-token');
      localStorage.setItem(SID_KEY, 'external-sid');
      localStorage.setItem(EXPIRE_TIME_KEY, 'external-expire');
      localStorage.setItem(USER_INFO_KEY, JSON.stringify({ id: 7, role: 'scorer' }));
      const beforeEpoch = getSessionEpoch();

      const loginEvent = handleStorageEvent({ key: ACCESS_TOKEN_KEY, newValue: 'external-token' });
      expect(loginEvent).toMatchObject({
        type: 'synced',
        tokenChanged: true,
        external: true,
      });
      expect(loginEvent.session).toMatchObject({ token: 'external-token', sid: 'external-sid' });
      expect(getSessionEpoch()).toBe(beforeEpoch + 1);
      expect(events).toHaveLength(1);

      // 仅 userInfo 变化（同 token）：通知同步但不递增 epoch
      localStorage.setItem(USER_INFO_KEY, JSON.stringify({ id: 7, role: 'scorer', permissions: ['a'] }));
      const profileEvent = handleStorageEvent({ key: USER_INFO_KEY, newValue: 'changed' });
      expect(profileEvent).toMatchObject({ type: 'synced', tokenChanged: false });
      expect(profileEvent.session.userInfo).toEqual({ id: 7, role: 'scorer', permissions: ['a'] });
      expect(getSessionEpoch()).toBe(beforeEpoch + 1);
      expect(events).toHaveLength(2);
    });

    it('storage.clear()（key=null）视为外部清理', () => {
      startSession({ token: 't1', sid: 's1' });
      localStorage.clear();
      const result = handleStorageEvent({ key: null });
      expect(result.type).toBe('cleared');
      expect(readToken()).toBe('');
    });

    it('忽略非认证 key 事件与无效事件', () => {
      startSession({ token: 't1', sid: 's1' });
      const epoch = getSessionEpoch();
      expect(handleStorageEvent(null)).toBeNull();
      expect(handleStorageEvent({ key: 'theme' })).toBeNull();
      expect(handleStorageEvent({ key: 'menuTree', newValue: '[]' })).toBeNull();
      expect(getSessionEpoch()).toBe(epoch);
    });

    it('initSessionStorageSync 绑定/解绑 storage 监听；无 window 时安全降级', () => {
      const listeners = new Map();
      const fakeWindow = {
        addEventListener: vi.fn((type, handler) => listeners.set(type, handler)),
        removeEventListener: vi.fn((type) => listeners.delete(type)),
      };
      const events = [];
      subscribeSession((event) => events.push(event));
      startSession({ token: 't1', sid: 's1' });

      const teardown = initSessionStorageSync(fakeWindow);
      expect(fakeWindow.addEventListener).toHaveBeenCalledWith('storage', expect.any(Function));
      expect(listeners.has('storage')).toBe(true);

      // 模拟另一标签页退出
      AUTH_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
      listeners.get('storage')({ key: ACCESS_TOKEN_KEY, newValue: null });
      expect(events.some((event) => event.type === 'cleared')).toBe(true);

      teardown();
      expect(fakeWindow.removeEventListener).toHaveBeenCalledWith('storage', expect.any(Function));
      expect(listeners.has('storage')).toBe(false);

      // Node 环境无 window：安全返回空操作
      expect(() => initSessionStorageSync()).not.toThrow();
      expect(typeof initSessionStorageSync()).toBe('function');
    });
  });
});
