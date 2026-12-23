import { resolvePageAgentConfig } from '@/domain/pageAgent/config';

/**
 * 实验性 Page Agent 隔离入口（G07 / Issue #25）
 *
 * - 默认关闭：未开启/端点未配置时 `show()` 直接返回 false，不动态 import page-agent、
 *   不创建面板、不发起任何外部请求
 * - 懒加载：仅在用户显式点击入口后动态 import `page-agent`，避免进入主包首屏加载路径
 * - 异常隔离：动态 import/构造/面板操作失败只记录告警，不影响主业务与路由
 * - 生命周期：`close()` 销毁面板并释放实例；MainLayout 卸载时会调用
 */
export const usePageAgent = () => {
  let agent = null;
  let initPromise = null;

  const isActive = () => !!agent;

  const isAvailable = () => resolvePageAgentConfig().enabled;

  async function show() {
    // 构建期关闭时让打包器可裁剪 page-agent 动态 chunk（生产默认不包含/不加载该依赖）
    if (import.meta.env.VITE_ENABLE_PAGE_AGENT !== 'true') {
      return false;
    }
    const config = resolvePageAgentConfig();
    if (!config.enabled) {
      return false;
    }

    if (agent) {
      try {
        agent.panel?.show?.();
        return true;
      } catch (error) {
        console.warn('[page-agent] 面板显示失败（已隔离，不影响主应用）', error);
        return false;
      }
    }

    if (initPromise) return initPromise;

    initPromise = (async () => {
      try {
        const { PageAgent } = await import('page-agent');
        const nextAgent = new PageAgent({
          model: config.model,
          baseURL: config.baseURL,
          ...(config.apiKey ? { apiKey: config.apiKey } : {}),
        });
        agent = nextAgent;
        agent.panel?.show?.();
        return true;
      } catch (error) {
        agent = null;
        console.warn('[page-agent] 初始化失败（已隔离，不影响主应用）', error);
        return false;
      } finally {
        initPromise = null;
      }
    })();

    return initPromise;
  }

  function close() {
    const current = agent;
    agent = null;
    if (!current) return;
    try {
      current.panel?.dispose?.();
    } catch (error) {
      console.warn('[page-agent] 面板销毁失败（已隔离，不影响主应用）', error);
    }
  }

  return {
    show,
    close,
    isActive,
    isAvailable,
  };
};
