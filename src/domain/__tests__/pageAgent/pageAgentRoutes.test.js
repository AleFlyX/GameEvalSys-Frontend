import { afterEach, describe, expect, it, vi } from 'vitest';

const importRouteMap = async ({ showTestRoutes = 'false', enablePageAgent = '', baseURL = '' } = {}) => {
  vi.resetModules();
  vi.stubEnv('VITE_SHOW_TEST_ROUTES', showTestRoutes);
  vi.stubEnv('VITE_ENABLE_PAGE_AGENT', enablePageAgent);
  vi.stubEnv('VITE_PAGE_AGENT_BASE_URL', baseURL);
  return import('@/router/routeMap');
};

describe('Page Agent 测试路由入口隔离（G07 / Issue #25）', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('默认关闭：即使开启测试路由，也不注册 test-agent 入口', async () => {
    const routeMapModule = await importRouteMap({ showTestRoutes: 'true' });
    expect(routeMapModule.isKnownComponentCode('test-agent')).toBe(false);
    expect(routeMapModule.isKnownComponentCode('test-dialog')).toBe(true);
  });

  it('开关开启但缺少端点：不注册 test-agent 入口', async () => {
    const routeMapModule = await importRouteMap({
      showTestRoutes: 'true',
      enablePageAgent: 'true',
    });
    expect(routeMapModule.isKnownComponentCode('test-agent')).toBe(false);
  });

  it('开关开启且端点合法：注册 test-agent 测试入口（仅测试路由开启时）', async () => {
    const enabled = await importRouteMap({
      showTestRoutes: 'true',
      enablePageAgent: 'true',
      baseURL: 'https://agent.example.test/api',
    });
    expect(enabled.isKnownComponentCode('test-agent')).toBe(true);

    const testRoutesOff = await importRouteMap({
      showTestRoutes: 'false',
      enablePageAgent: 'true',
      baseURL: 'https://agent.example.test/api',
    });
    expect(testRoutesOff.isKnownComponentCode('test-agent')).toBe(false);
  });
});
