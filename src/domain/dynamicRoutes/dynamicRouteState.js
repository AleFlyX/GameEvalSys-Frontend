import { ref } from "vue";
import {
  clearAllStoredMenuTrees,
  readStoredMenuTree,
  writeStoredMenuTree,
} from "@/domain/dynamicRoutes/dynamicRouteMenu";

const menuTree = ref(readStoredMenuTree());
const routesReady = ref(false);

/**
 * 动态路由卸载器注册表。
 * router/permission.js 在注入路由时登记 remover，state 层不直接依赖 router 实例；
 * resetDynamicRouteState() 会触发所有已注册的卸载器，保证退出/会话失效后旧动态路由被移除。
 */
const dynamicRouteResetters = new Set();

/**
 * 注册动态路由卸载器（幂等；返回取消注册函数）
 * @param {() => void} resetter
 * @returns {() => boolean}
 */
export function registerDynamicRouteResetter(resetter) {
  if (typeof resetter !== "function") return () => false;
  dynamicRouteResetters.add(resetter);
  return () => dynamicRouteResetters.delete(resetter);
}

/**
 * 兼容别名：注册路由重置处理器
 */
export const registerRouteResetter = registerDynamicRouteResetter;

/**
 * 消费已注册的动态路由卸载器（由 resetDynamicRouteState 调用）
 * - 单个卸载器抛错不影响其他卸载器与状态清理
 * @returns {number} 实际执行的卸载器数量
 */
export function resetInjectedDynamicRoutes() {
  let executed = 0;
  Array.from(dynamicRouteResetters).forEach((resetter) => {
    try {
      resetter();
      executed += 1;
    } catch (e) {
      console.warn("[dynamicRouteState] dynamic route resetter failed", e);
    }
  });
  return executed;
}

/**
 * 将后端返回的菜单树规范化为数组形式，确保即使后端返回 null/undefined/非数组也能正常处理
 * @param {*} tree
 * @returns {Array}
 */
function normalizeMenuTree(tree) {
  return Array.isArray(tree) ? tree : [];
}

/**
 * 水合动态菜单树（按当前身份读取缓存，兼容 TTL/版本校验与旧缓存迁移）
 * @param {object|string} [options] 可选：透传给 readStoredMenuTree（identity/now 等）
 * @returns {Array}
 */
export function hydrateDynamicMenuTree(options = {}) {
  menuTree.value = readStoredMenuTree(options);
  return menuTree.value;
}

/**
 * 设置动态菜单树
 * - 空数组同样会写入空树并清理全部旧菜单缓存，避免旧菜单回流
 * @param {*} tree
 * @param {object|string} [options] 可选：透传给 writeStoredMenuTree（identity/now 等）
 * @returns {Array}
 */
export function setDynamicMenuTree(tree, options = {}) {
  const normalized = normalizeMenuTree(tree);
  menuTree.value = normalized;
  writeStoredMenuTree(normalized, options);
  return menuTree.value;
}

/**
 * 清除动态菜单树（同时清除 localStorage 中的持久化数据）
 * @returns {Array}
 */
export function clearDynamicMenuTree() {
  menuTree.value = [];
  clearAllStoredMenuTrees();
  return menuTree.value;
}

/**
 * 设置动态路由准备就绪状态
 * @param {*} value
 * @returns {boolean}
 */
export function setDynamicRoutesReady(value) {
  routesReady.value = !!value;
  return routesReady.value;
}

/**
 * 重置动态路由状态
 * - 卸载已注入的动态路由（并恢复被覆盖的静态兜底路由）
 * - 清空当前菜单树与路由就绪状态
 * - 清空全部身份的菜单缓存（不依赖 userInfo 是否已先被清理）
 * 幂等，可在无 router/无 window 环境下安全调用。
 */
export function resetDynamicRouteState() {
  resetInjectedDynamicRoutes();
  menuTree.value = [];
  routesReady.value = false;
  clearAllStoredMenuTrees();
}

export { menuTree, routesReady };
