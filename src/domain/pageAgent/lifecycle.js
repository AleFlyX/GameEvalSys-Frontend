/**
 * Page Agent 实例释放工具（G07 / Issue #25）
 *
 * 统一封装 `stop()` / `dispose()` / `panel.dispose()` 的安全调用，供
 * `usePageAgent().close()` 与测试页卸载复用：
 * - `stop()`：中止在途任务并清理页面高亮/mask
 * - `dispose()`：终止实例；page-agent 1.6.2 的 `dispose()` 会派发 `dispose` 事件，
 *   Panel 监听该事件后自行销毁
 * - `panel.dispose()`：显式兜底（`dispose()` 缺失/抛错、或仅提供面板的轻量实现）；
 *   Panel.dispose 幂等（移除监听、清理定时器、移除 DOM），重复调用无副作用
 *
 * 每个调用独立 try/catch：任一步失败只告警，不向外抛出，保证主应用与路由不受影响。
 */
const warnIsolated = (message, error) => {
  console.warn(message, error);
};

const safeInvoke = (target, method, message) => {
  if (!target || typeof target[method] !== 'function') return false;
  try {
    target[method]();
    return true;
  } catch (error) {
    warnIsolated(message, error);
    return false;
  }
};

/**
 * 安全释放一个 Page Agent 实例
 * @param {object|null|undefined} instance
 */
export function releasePageAgent(instance) {
  if (!instance) return;
  safeInvoke(instance, 'stop', '[page-agent] 任务中止失败（已隔离，不影响主应用）');
  safeInvoke(instance, 'dispose', '[page-agent] 实例销毁失败（已隔离，不影响主应用）');
  try {
    safeInvoke(instance.panel, 'dispose', '[page-agent] 面板销毁失败（已隔离，不影响主应用）');
  } catch (error) {
    warnIsolated('[page-agent] 面板销毁失败（已隔离，不影响主应用）', error);
  }
}
