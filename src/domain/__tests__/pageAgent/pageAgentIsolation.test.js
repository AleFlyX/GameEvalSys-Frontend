import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pageAgentMock = vi.hoisted(() => {
  const state = {
    moduleLoaded: 0,
    ctorCalls: [],
    panelShow: vi.fn(),
    panelDispose: vi.fn(),
    shouldThrow: false,
  };
  const PageAgent = vi.fn(function (config) {
    state.ctorCalls.push(config);
    if (state.shouldThrow) throw new Error('page-agent init failed');
    return { panel: { show: state.panelShow, dispose: state.panelDispose } };
  });
  return { state, PageAgent };
});

vi.mock('page-agent', () => {
  pageAgentMock.state.moduleLoaded += 1;
  return { PageAgent: pageAgentMock.PageAgent };
});

import { usePageAgent } from '@/composables/usePageAgent';
import {
  DEFAULT_PAGE_AGENT_MODEL,
  canShowPageAgentEntry,
  isPageAgentAvailable,
  isPageAgentEnabled,
  resolvePageAgentConfig,
} from '@/domain/pageAgent/config';

const enabledEnv = {
  VITE_ENABLE_PAGE_AGENT: 'true',
  VITE_PAGE_AGENT_BASE_URL: 'https://agent.example.test/api',
  VITE_PAGE_AGENT_API_KEY: 'test-placeholder-key',
  VITE_PAGE_AGENT_MODEL: 'test-model',
};

const stubEnv = (env = {}) => {
  vi.stubEnv('VITE_ENABLE_PAGE_AGENT', env.VITE_ENABLE_PAGE_AGENT ?? '');
  vi.stubEnv('VITE_PAGE_AGENT_BASE_URL', env.VITE_PAGE_AGENT_BASE_URL ?? '');
  vi.stubEnv('VITE_PAGE_AGENT_API_KEY', env.VITE_PAGE_AGENT_API_KEY ?? '');
  vi.stubEnv('VITE_PAGE_AGENT_MODEL', env.VITE_PAGE_AGENT_MODEL ?? '');
};

describe('Page Agent 开关解析与隔离（G07 / Issue #25）', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    pageAgentMock.state.moduleLoaded = 0;
    pageAgentMock.state.ctorCalls = [];
    pageAgentMock.state.shouldThrow = false;
    pageAgentMock.state.panelShow.mockReset();
    pageAgentMock.state.panelDispose.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe('开关解析（仅显式 "true" 且端点合法才启用）', () => {
    it('默认/未设置/false/1/TRUE 均关闭，且不包含任何硬编码端点', () => {
      for (const value of [undefined, '', 'false', '0', '1', 'TRUE', 'True', 'yes']) {
        const env = { VITE_ENABLE_PAGE_AGENT: value };
        expect(isPageAgentEnabled(env)).toBe(false);
        expect(isPageAgentAvailable(env)).toBe(false);
        const config = resolvePageAgentConfig(env);
        expect(config).toMatchObject({ enabled: false, reason: 'disabled', baseURL: '', apiKey: '' });
      }
      expect(resolvePageAgentConfig().enabled).toBe(false);
      expect(isPageAgentEnabled()).toBe(false);
    });

    it('开关开启但缺少/非法端点时不启用（入口隐藏、不加载 page-agent）', () => {
      const missing = { VITE_ENABLE_PAGE_AGENT: 'true' };
      expect(isPageAgentEnabled(missing)).toBe(true);
      expect(resolvePageAgentConfig(missing)).toMatchObject({
        enabled: false,
        reason: 'missing-base-url',
      });
      expect(isPageAgentAvailable(missing)).toBe(false);
      expect(canShowPageAgentEntry({ isAdmin: true, env: missing })).toBe(false);

      const invalid = { VITE_ENABLE_PAGE_AGENT: 'true', VITE_PAGE_AGENT_BASE_URL: 'not-a-url' };
      expect(resolvePageAgentConfig(invalid)).toMatchObject({
        enabled: false,
        reason: 'invalid-base-url',
      });

      const nonHttp = { VITE_ENABLE_PAGE_AGENT: 'true', VITE_PAGE_AGENT_BASE_URL: 'ftp://x.test' };
      expect(resolvePageAgentConfig(nonHttp)).toMatchObject({
        enabled: false,
        reason: 'invalid-base-url',
      });
    });

    it('开关开启且端点合法时解析配置；默认模型可用，API Key 仅从 env 读取', () => {
      const config = resolvePageAgentConfig({
        VITE_ENABLE_PAGE_AGENT: 'true',
        VITE_PAGE_AGENT_BASE_URL: ' https://agent.example.test/api ',
      });
      expect(config).toEqual({
        enabled: true,
        reason: 'enabled',
        baseURL: 'https://agent.example.test/api',
        apiKey: '',
        model: DEFAULT_PAGE_AGENT_MODEL,
      });

      const full = resolvePageAgentConfig(enabledEnv);
      expect(full).toEqual({
        enabled: true,
        reason: 'enabled',
        baseURL: 'https://agent.example.test/api',
        apiKey: 'test-placeholder-key',
        model: 'test-model',
      });
    });

    it('管理端入口：仅管理员且 Page Agent 可用时可见', () => {
      expect(canShowPageAgentEntry({ isAdmin: true, env: enabledEnv })).toBe(true);
      expect(canShowPageAgentEntry({ isAdmin: false, env: enabledEnv })).toBe(false);
      expect(canShowPageAgentEntry({ isAdmin: true, env: {} })).toBe(false);
      expect(canShowPageAgentEntry()).toBe(false);
    });
  });

  describe('usePageAgent 运行时隔离', () => {
    it('默认关闭：show() 不加载 page-agent、不构造实例、不显示面板、不发起请求', async () => {
      stubEnv({});
      const before = pageAgentMock.state.moduleLoaded;
      const agent = usePageAgent();
      expect(agent.isAvailable()).toBe(false);

      await expect(agent.show()).resolves.toBe(false);
      expect(pageAgentMock.state.moduleLoaded).toBe(before);
      expect(pageAgentMock.state.ctorCalls).toHaveLength(0);
      expect(pageAgentMock.state.panelShow).not.toHaveBeenCalled();
      expect(agent.isActive()).toBe(false);
      expect(() => agent.close()).not.toThrow();
    });

    it('开关开启但缺少端点：show() 直接返回 false，不动态 import', async () => {
      stubEnv({ VITE_ENABLE_PAGE_AGENT: 'true' });
      const before = pageAgentMock.state.moduleLoaded;
      const agent = usePageAgent();
      await expect(agent.show()).resolves.toBe(false);
      expect(pageAgentMock.state.moduleLoaded).toBe(before);
      expect(pageAgentMock.state.ctorCalls).toHaveLength(0);
    });

    it('开启且端点合法：按 env 配置懒加载并显示面板；重复 show 复用实例；close 销毁面板', async () => {
      stubEnv(enabledEnv);
      const agent = usePageAgent();
      expect(agent.isAvailable()).toBe(true);

      await expect(agent.show()).resolves.toBe(true);
      expect(pageAgentMock.state.ctorCalls).toEqual([
        {
          model: 'test-model',
          baseURL: 'https://agent.example.test/api',
          apiKey: 'test-placeholder-key',
        },
      ]);
      expect(pageAgentMock.state.panelShow).toHaveBeenCalledTimes(1);
      expect(agent.isActive()).toBe(true);

      await expect(agent.show()).resolves.toBe(true);
      expect(pageAgentMock.state.ctorCalls).toHaveLength(1);
      expect(pageAgentMock.state.panelShow).toHaveBeenCalledTimes(2);

      agent.close();
      expect(pageAgentMock.state.panelDispose).toHaveBeenCalledTimes(1);
      expect(agent.isActive()).toBe(false);
      expect(() => agent.close()).not.toThrow();
      expect(pageAgentMock.state.panelDispose).toHaveBeenCalledTimes(1);
    });

    it('并发 show 共享同一次初始化；构造异常被隔离且可重试恢复', async () => {
      stubEnv(enabledEnv);
      pageAgentMock.state.shouldThrow = true;
      const agent = usePageAgent();

      const [first, second] = await Promise.all([agent.show(), agent.show()]);
      expect(first).toBe(false);
      expect(second).toBe(false);
      expect(pageAgentMock.state.ctorCalls).toHaveLength(1);
      expect(pageAgentMock.state.panelShow).not.toHaveBeenCalled();
      expect(agent.isActive()).toBe(false);
      expect(console.warn).toHaveBeenCalled();

      pageAgentMock.state.shouldThrow = false;
      await expect(agent.show()).resolves.toBe(true);
      expect(pageAgentMock.state.ctorCalls).toHaveLength(2);
      expect(agent.isActive()).toBe(true);
      expect(pageAgentMock.state.panelShow).toHaveBeenCalledTimes(1);
    });

    it('未配置 API Key 时不传 apiKey，模型回退默认值', async () => {
      stubEnv({
        VITE_ENABLE_PAGE_AGENT: 'true',
        VITE_PAGE_AGENT_BASE_URL: 'https://agent.example.test/api',
      });
      const agent = usePageAgent();
      await expect(agent.show()).resolves.toBe(true);
      expect(pageAgentMock.state.ctorCalls[0]).toEqual({
        model: DEFAULT_PAGE_AGENT_MODEL,
        baseURL: 'https://agent.example.test/api',
      });
      expect(pageAgentMock.state.ctorCalls[0]).not.toHaveProperty('apiKey');
    });
  });
});
