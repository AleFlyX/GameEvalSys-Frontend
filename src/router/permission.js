import { mapComponent } from "./routeMap";
import {
  hydrateDynamicMenuTree,
  registerDynamicRouteResetter,
  setDynamicMenuTree,
} from "@/domain/dynamicRoutes/dynamicRouteState";
import { convertBackendNodes } from "@/domain/dynamicRoutes/dynamicRouteConverter";

/**
 * 已注入动态路由的登记表
 * 每条记录保存 router.addRoute 返回的取消函数（remover）及路由名/路径，
 * 用于退出、角色变更、会话失效时卸载旧动态路由。
 * @type {Array<{router: object, name: string, path: string, remover: Function|null}>}
 */
const injectedRouteEntries = [];

/**
 * 被动态路由覆盖的静态兜底路由（meta.staticFallback）快照
 * 卸载动态路由后需要恢复，避免退出/空树后静态公共路由（如 /home）丢失。
 * @type {Array<{router: object, parentName: string, record: object}>}
 */
const removedStaticFallbackEntries = [];

function getRouterRoutes(router) {
  try {
    return typeof router?.getRoutes === "function" ? router.getRoutes() || [] : [];
  } catch {
    return [];
  }
}

function routerHasRoute(router, name) {
  if (!name || typeof router?.hasRoute !== "function") return false;
  try {
    return !!router.hasRoute(name);
  } catch {
    return false;
  }
}

function routerRemoveRoute(router, name) {
  if (!name || typeof router?.removeRoute !== "function") return false;
  try {
    router.removeRoute(name);
    return true;
  } catch {
    return false;
  }
}

function getAccessToken() {
  try {
    if (typeof localStorage === "undefined" || !localStorage) return "";
    return localStorage.getItem("accessToken") || localStorage.getItem("token") || "";
  } catch {
    return "";
  }
}

/**
 * 克隆路由，防止对路由的操作会影响到收到的数据源
 * @param {*} route
 * @returns
 */
function cloneRouteRecord(route) {
  const cloned = { ...route };
  if (route?.meta && typeof route.meta === "object") {
    cloned.meta = { ...route.meta };
  }
  if (Array.isArray(route?.children) && route.children.length) {
    cloned.children = route.children.map((child) => cloneRouteRecord(child));
  }
  return cloned;
}

/**
 * 提取可重新注入的路由定义（用于恢复被动态路由覆盖的静态兜底路由）
 * 从 router.getRoutes() 取到的是规范化记录，这里只保留可安全回注的字段。
 * @param {object} route
 * @returns {object|null}
 */
function toRestorableRouteRecord(route) {
  if (!route || !route.path) return null;
  const record = {
    path: route.path,
    name: route.name,
    meta: route.meta && typeof route.meta === "object" ? { ...route.meta } : {},
  };
  if (route.redirect !== undefined) record.redirect = route.redirect;
  if (route.components && typeof route.components === "object") {
    record.components = { ...route.components };
  } else if (route.component !== undefined) {
    record.component = route.component;
  }
  if (route.props !== undefined) record.props = route.props;
  if (Array.isArray(route.children) && route.children.length) {
    record.children = route.children.map((child) => toRestorableRouteRecord(child)).filter(Boolean);
  }
  return record;
}

function recordRemovedStaticFallback(router, parentName, existingRoute) {
  const record = toRestorableRouteRecord(existingRoute);
  if (!record) return;
  removedStaticFallbackEntries.push({ router, parentName, record });
}

function registerInjectedRoute(router, remover, record, fullPath) {
  injectedRouteEntries.push({
    router,
    name: record?.name || "",
    path: fullPath || normalizePath(record?.path),
    remover: typeof remover === "function" ? remover : null,
  });
}

function collectInjectedPaths(record, parentFullPath, targetSet) {
  if (!record) return;
  const fullPath = joinRoutePath(parentFullPath, record.path);
  if (fullPath) targetSet.add(fullPath);
  if (Array.isArray(record.children)) {
    record.children.forEach((child) => collectInjectedPaths(child, fullPath, targetSet));
  }
}

function markInjectedPaths(record, currentFullPath, existingPaths) {
  if (currentFullPath) existingPaths.add(currentFullPath);
  if (Array.isArray(record?.children)) {
    record.children.forEach((child) => collectInjectedPaths(child, currentFullPath, existingPaths));
  }
}

function restoreStaticFallbackRoute(entry) {
  const { router, parentName, record } = entry || {};
  if (!router || !record || !router.addRoute) return false;
  if (record.name && routerHasRoute(router, record.name)) {
    // 同名路由已存在（例如外部重新注入了同名路由），跳过恢复以避免名称冲突
    return false;
  }
  try {
    router.addRoute(parentName || "mainLayout", cloneRouteRecord(record));
    return true;
  } catch (e) {
    console.warn(`[permission] failed to restore static fallback route "${record.name || record.path}"`, e);
    return false;
  }
}

/**
 * 卸载所有（或指定 router 的）已注入动态路由，并恢复被覆盖的静态兜底路由
 * - 幂等：重复调用不会重复卸载/恢复
 * - 优先使用 addRoute 返回的 remover；remover 缺失或抛错时回退到 removeRoute(name)
 * @param {object} [router] 指定只清理该 router 的注入记录；不传则清理全部
 * @returns {number} 实际卸载的动态路由数量
 */
export function resetInjectedRoutes(router = null) {
  let removedCount = 0;

  for (let index = injectedRouteEntries.length - 1; index >= 0; index -= 1) {
    const entry = injectedRouteEntries[index];
    if (router && entry.router !== router) continue;
    injectedRouteEntries.splice(index, 1);

    let removed = false;
    if (entry.remover) {
      try {
        entry.remover();
        removed = true;
      } catch (e) {
        console.warn(`[permission] failed to remove injected route "${entry.name}"`, e);
      }
    }
    if (!removed) {
      removed = routerRemoveRoute(entry.router, entry.name);
    }
    if (removed) removedCount += 1;
  }

  // 恢复被覆盖的静态兜底路由（与移除顺序相反）
  for (let index = removedStaticFallbackEntries.length - 1; index >= 0; index -= 1) {
    const entry = removedStaticFallbackEntries[index];
    if (router && entry.router !== router) continue;
    removedStaticFallbackEntries.splice(index, 1);
    restoreStaticFallbackRoute(entry);
  }

  return removedCount;
}

/**
 * 规范化路径，确保以单斜杠开头且没有尾斜杠
 * @param {string} path
 * @returns {string}
 */
function normalizePath(path) {
  const raw = String(path || '').trim();
  if (!raw) return '';
  return raw.startsWith('/') ? raw.replace(/\/+$/, '') : `/${raw.replace(/\/+$/, '')}`;
}

/**
 * 拼接路由路径
 * @param {*} parentPath
 * @param {*} childPath
 * @returns
 */
function joinRoutePath(parentPath, childPath) {
  const parent = normalizePath(parentPath);
  const child = String(childPath || '').trim();
  if (!child) return parent;
  if (child.startsWith('/')) return normalizePath(child);
  if (!parent) return normalizePath(child);
  return normalizePath(`${parent}/${child}`);
}

/**
 * 收集 router 中已存在的路由完整路径集合
 * @param {*} router
 * @returns {Set<string>}
 */
function collectExistingRoutePaths(router) {
  return new Set(getRouterRoutes(router).map((route) => normalizePath(route.path)));
}

/**
 * 检查路径是否包含必需的参数
 * @param {*} path
 * @returns
 */
function hasRequiredParam(path) {
  return /(^|\/):[^/]+/.test(String(path || ''));
}

/**
 * 判断目标路由是否匹配不到（即落在 404 上）
 * @param {*} parentPath
 * @param {*} childPath
 * @returns
 */
function canRedirectToChild(parentPath, childPath) {
  const fullChildPath = joinRoutePath(parentPath, childPath);
  return Boolean(fullChildPath) && !hasRequiredParam(fullChildPath);
}

/**
 * 如果路由缺失则注入；若已存在同路径/同名静态兜底路由，则记录快照并替换为后端动态路由。
 * 注入成功后登记 router.addRoute 返回的 remover，供 resetInjectedRoutes 卸载。
 * @param {*} router
 * @param {*} record
 * @param {*} parentName
 * @param {*} parentPath
 * @param {Set<string>} existingPaths
 * @returns {string|null} 实际注入的路由名；跳过时返回 null
 */
function addRouteIfMissing(router, record, parentName, parentPath, existingPaths) {
  if (!router || !record) return null;

  const currentFullPath = joinRoutePath(parentPath, record.path);
  if (currentFullPath && existingPaths.has(currentFullPath)) {
    // 如果已存在相同路径，只有当该已存在路由是静态兜底（staticFallback）时，才允许被后端路由覆盖
    const existingRoute = getRouterRoutes(router).find((r) => normalizePath(r.path) === currentFullPath);
    if (existingRoute && existingRoute.meta && existingRoute.meta.staticFallback) {
      recordRemovedStaticFallback(router, parentName, existingRoute);
      routerRemoveRoute(router, existingRoute.name);
      existingPaths.delete(currentFullPath);
    } else {
      return null;
    }
  }

  const cloned = cloneRouteRecord(record);
  if (!cloned.name) cloned.name = normalizeRouteName(cloned);

  if (Array.isArray(cloned.children) && cloned.children.length) {
    cloned.children = cloned.children.filter((child) => {
      const childFullPath = joinRoutePath(currentFullPath, child.path);
      return !(childFullPath && existingPaths.has(childFullPath));
    });

    if (cloned.redirect && cloned.children.length > 0) {
      const firstChild = cloned.children[0];
      if (!canRedirectToChild(currentFullPath, firstChild.path)) {
        delete cloned.redirect;
      }
    }
  }

  if (!routerHasRoute(router, cloned.name)) {
    const remover = router.addRoute(parentName, cloned);
    registerInjectedRoute(router, remover, cloned, currentFullPath);
    markInjectedPaths(cloned, currentFullPath, existingPaths);
    return cloned.name;
  }

  // 若已存在同名路由，但该路由是静态兜底，则移除后由后端路由覆盖
  const existingByName = getRouterRoutes(router).find((r) => r.name === cloned.name);
  if (existingByName && existingByName.meta && existingByName.meta.staticFallback) {
    recordRemovedStaticFallback(router, parentName, existingByName);
    routerRemoveRoute(router, cloned.name);
    existingPaths.delete(normalizePath(existingByName.path));
    const remover = router.addRoute(parentName, cloned);
    registerInjectedRoute(router, remover, cloned, currentFullPath);
    markInjectedPaths(cloned, currentFullPath, existingPaths);
    return cloned.name;
  }

  return null;
}

/**
 * 格式化路由名称，确保每个路由都有一个有效的 name 字段，供 addRoute 使用
 * @param {*} route
 * @returns
 */
function normalizeRouteName(route) {
  const rawName = route?.name || route?.path || "dynamic-route";
  return String(rawName).replace(/[^\w-]+/g, "_");
}

/**
 * 注入路由到 router 中的 mainLayout 下，避免重复注入同一路由
 * - 已存在的路由会被跳过（静态兜底 staticFallback 除外：会被动态路由覆盖并记录快照）
 * - 注入成功时保存 router.addRoute 返回的 remover，供 resetInjectedRoutes 卸载
 * - 通过递归处理嵌套路由（由 addRoute 一并挂载）
 * - 注入时会规范化路径和名称以确保一致性
 * @param {Router} router
 * @param {Array} routes
 * @returns {string[]} 本次实际注入的路由名列表
 */
export function injectRoutes(router, routes = []) {
  if (!router || !Array.isArray(routes) || !routes.length) return [];
  const existingPaths = collectExistingRoutePaths(router);
  const injectedNames = [];
  routes.forEach((rt) => {
    try {
      const name = addRouteIfMissing(router, rt, "mainLayout", "", existingPaths);
      if (name) injectedNames.push(name);
    } catch (e) {
      // 注入失败通常是因为路由配置有误（如缺失 path 或 name）
      console.warn("Failed to inject route", rt, e);
    }
  });
  return injectedNames;
}

/**
 * 从本地持久化菜单树恢复动态路由（刷新/后端拉取失败时回退）
 * - 缓存按当前登录身份、schema 版本与 TTL 读取；身份不符/过期/损坏时返回 false
 * - 恢复前先卸载已有动态路由，避免旧路由残留
 * - 会同步水合运行态菜单树（menuTree）
 * @param {Router} router
 * @returns {boolean} 是否从本地缓存成功恢复并注入了路由
 */
export function bootstrapRoutesFromStorage(router) {
  if (!router) return false;
  const token = getAccessToken();
  if (!token) return false;

  try {
    const parsed = hydrateDynamicMenuTree();
    if (!Array.isArray(parsed) || parsed.length === 0) return false;

    const records = convertBackendNodes(parsed, mapComponent);
    if (!records.length) return false;

    resetInjectedRoutes(router);
    injectRoutes(router, records);
    return true;
  } catch (e) {
    console.warn("bootstrapRoutesFromStorage: failed to read stored menu", e);
    return false;
  }
}

/**
 * 从后端获取路由树并注入到 router 中
 * 后端返回的路由数据结构示例:
 * { menuCode, path, routeName, title, icon, hidden, componentCode, children }
 *
 * 返回值语义：
 * - 合法响应（含空数组）→ true：视为成功，卸载旧动态路由并写入（空）菜单树，不回退旧菜单
 * - 无 token / 请求异常 / 响应非数组 → false：由上层回退到本地持久化路由
 * @param {*} router
 * @param {Function} [isSessionCurrent] 调用方提供的会话校验，防止晚到结果写入新会话
 * @returns {Promise<boolean>}
 */
export async function fetchAndInjectBackendRoutes(router, isSessionCurrent = () => true) {
  if (!router || !getAccessToken() || !isSessionCurrent()) return false;

  // 拉取失败（请求异常/非数组）时：卸载旧动态路由并按当前身份重新水合菜单（不删除缓存，
  // 由上层 bootstrapRoutesFromStorage 读取当前身份缓存回退），避免旧账号路由/菜单残留。
  const handleLoadFailure = () => {
    if (!isSessionCurrent()) return false;
    try {
      resetInjectedRoutes(router);
    } catch (e) {
      console.warn("[permission] failed to reset injected routes on fetch failure", e);
    }
    try {
      hydrateDynamicMenuTree();
    } catch (e) {
      console.warn("[permission] failed to hydrate menu tree on fetch failure", e);
    }
    return false;
  };

  let data;
  try {
    // 动态导入，避免仅使用 injectRoutes / bootstrap 的场景加载网络与 UI 依赖
    const { userApi } = await import("@/api/user");
    const resp = await userApi.getAuthRoutes(isSessionCurrent);
    // service 返回的是 { code, data, message } 的包装形式（见 request.js）
    data = resp?.data ?? resp;
  } catch {
    // 请求异常：返回 false 以触发后续的回退逻辑
    return handleLoadFailure();
  }

  if (!isSessionCurrent()) return false;
  if (!Array.isArray(data)) return handleLoadFailure();

  try {
    const records = convertBackendNodes(data, mapComponent);
    // 合法树（含空数组）：视为一次完整的路由切换，先卸载旧动态路由并恢复静态兜底
    resetInjectedRoutes(router);
    // 持久化菜单树（空数组会写入空树并清理旧缓存，避免旧菜单回流）
    setDynamicMenuTree(data);
    injectRoutes(router, records);
    return true;
  } catch (e) {
    console.warn("[permission] failed to inject backend routes", e);
    return false;
  }
}

// 会话清理（logout / 401 刷新失败等）统一调用 resetDynamicRouteState()，
// 由这里注册的回调卸载已注入动态路由，state 层不直接依赖 router 实例。
registerDynamicRouteResetter(() => {
  resetInjectedRoutes();
});

export default {
  injectRoutes,
  resetInjectedRoutes,
  bootstrapRoutesFromStorage,
  fetchAndInjectBackendRoutes,
};
