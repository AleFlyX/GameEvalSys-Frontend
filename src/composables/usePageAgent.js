import { resolvePageAgentConfig } from '@/domain/pageAgent/config';
import { releasePageAgent } from '@/domain/pageAgent/lifecycle';

/**
 * 实验性 Page Agent 隔离入口（G07 / Issue #25）
 *
 * - 默认关闭：未开启/端点未配置时 `show()` 直接返回 false，不动态 import page-agent、
 *   不创建面板、不发起任何外部请求
 * - 懒加载：仅在用户显式点击入口后动态 import `page-agent`，避免进入主包首屏加载路径
 * - 异常隔离：动态 import/构造/面板操作失败只记录告警，不影响主业务与路由
 * - 并发与取消：并发 `show()` 共享同一次初始化；`close()` 通过代际标记取消在途初始化，
 *   关闭后才完成的初始化不会再创建/显示面板，已创建的实例会被立即释放
 * - 生命周期：`close()` 中止任务（`stop()`）并释放实例与面板（`dispose()`/`panel.dispose()`）；
 *   MainLayout 卸载时会调用 `close()`
 */
export const usePageAgent = () => {
  let agent = null;
  let initPromise = null;
  // 代际标记：每次发起初始化或 close 都递增；初始化完成时代际不一致说明已被取消
  let generation = 0;

  const isActive = () => !!agent;

  const isAvailable = () => resolvePageAgentConfig().enabled;

  const showActive = (current) => {
    try {
      current.panel?.show?.();
      return true;
    } catch (error) {
      console.warn('[page-agent] 面板显示失败（已隔离，不影响主应用）', error);
      // 面板显示失败后实例处于不确定状态，释放它避免 DOM/监听残留，后续可重新 show
      if (agent === current) agent = null;
      releasePageAgent(current);
      return false;
    }
  };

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
      return showActive(agent);
    }

    if (initPromise) return initPromise;

    const token = ++generation;
    let promise;
    promise = (async () => {
      try {
        const { PageAgent } = await import('page-agent');
        // close() 可能发生在动态 import 期间：取消本次初始化，不构造、不显示
        if (token !== generation) {
          return false;
        }
        const nextAgent = new PageAgent({
          model: config.model,
          baseURL: config.baseURL,
          ...(config.apiKey ? { apiKey: config.apiKey } : {}),
        });
        // 构造期间若发生 close()（重入），立即释放已创建实例
        if (token !== generation) {
          releasePageAgent(nextAgent);
          return false;
        }
        try {
          nextAgent.panel?.show?.();
        } catch (error) {
          // 面板显示失败：清理已创建实例，避免半初始化实例残留
          console.warn('[page-agent] 面板显示失败（已隔离，不影响主应用）', error);
          releasePageAgent(nextAgent);
          return false;
        }
        // show() 若同步触发了 close()，同样不得把实例留在激活状态
        if (token !== generation) {
          releasePageAgent(nextAgent);
          return false;
        }
        agent = nextAgent;
        return true;
      } catch (error) {
        console.warn('[page-agent] 初始化失败（已隔离，不影响主应用）', error);
        return false;
      } finally {
        // 仅清理自己创建的初始化 Promise，避免旧初始化覆盖 close 后新发起的初始化
        if (initPromise === promise) initPromise = null;
      }
    })();
    initPromise = promise;
    return promise;
  }

  function close() {
    // 递增代际使在途初始化失效；清空 Promise 使 close 后可立即重新 show
    generation += 1;
    initPromise = null;
    const current = agent;
    agent = null;
    releasePageAgent(current);
  }

  return {
    show,
    close,
    isActive,
    isAvailable,
  };
};
