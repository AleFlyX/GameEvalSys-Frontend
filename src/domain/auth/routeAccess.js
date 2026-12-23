/**
 * 路由守卫认证/权限决策（F04 / Issue #17）
 *
 * 抽离为不依赖 vue-router / Pinia 实例的纯逻辑，便于单测覆盖关键分支；
 * router/index.js 只负责动态路由注入、标题、提示与 next() 调用。
 *
 * 判定顺序：
 * 1. `/login` 已登录跳转：仅依赖 token（isLogin），不依赖 profile 是否已水合，也不触发水合
 * 2. 公开路由（requireAuth !== true）：直接放行，不触发 profile 水合
 * 3. 受保护路由：未登录 → 登录页；已登录 → 等待 ensureProfile() 完成水合
 * 4. 水合状态：loading → 等待；failed/idle（非 loaded）→ 拒绝（/403）；loaded → 继续
 * 5. 角色：meta.roles 与用户角色（profile.roles / role）匹配；route 未限制角色 → 允许
 * 6. 权限：meta.permissionCodes（any，任一即可）+ meta.permissionCodesAll / permissionsAll（all）
 *    - 未要求权限 → 允许
 *    - 要求权限但用户权限为空/未水合 → 拒绝
 */
import {
  canAccessRouteByPermissionRules,
  canAccessRouteByRoles,
  normalizeStringList,
} from "./permission";

const LOGIN_PATH = "/login";
const FORBIDDEN_PATH = "/403";
const HOME_PATH = "/home";

/**
 * 构造未登录时跳转登录页的地址（保留 redirect 参数）
 * @param {{fullPath?: string, path?: string}} to
 * @returns {string}
 */
function buildLoginRedirect(to) {
  const fullPath = to?.fullPath || to?.path || "";
  if (!fullPath || fullPath === LOGIN_PATH) return LOGIN_PATH;
  return `${LOGIN_PATH}?redirect=${fullPath}`;
}

/**
 * 已登录用户访问 /login 时跳转首页；未登录或无 token 时返回 null
 * 注意：仅基于 isLogin/token 判断，profile 未水合/加载失败均不影响该跳转判定
 * @param {{path?: string}} to
 * @param {{isLogin?: boolean}} userStore
 * @returns {string|null}
 */
function getLoginPageRedirect(to, userStore = {}) {
  if (to?.path !== LOGIN_PATH) return null;
  if (!userStore?.isLogin) return null;
  return HOME_PATH;
}

/**
 * 汇总用户角色：优先 profile.roles（userStore.roles），回退 userInfo.roles / userInfo.role
 * @param {Object} userStore
 * @returns {string[]}
 */
function resolveUserRoles(userStore = {}) {
  const fromStore = normalizeStringList(userStore.roles);
  if (fromStore.length) return fromStore;
  const userInfo = userStore.userInfo || {};
  const fromProfile = normalizeStringList(userInfo.roles);
  if (fromProfile.length) return fromProfile;
  return normalizeStringList([userInfo.role ?? userStore.userRole]);
}

/**
 * 同步判定路由访问权（要求 profile 已水合；loading 时返回 wait 供调用方等待）
 * @param {{meta?: Object, fullPath?: string, path?: string}} to
 * @param {Object} userStore
 * @returns {{allow: boolean, wait?: boolean, reason?: string, redirect?: string|null, message?: string|null}}
 */
function hasRouteAccess(to, userStore = {}) {
  if (!to?.meta?.requireAuth) {
    return { allow: true };
  }

  if (!userStore?.isLogin) {
    return {
      allow: false,
      reason: "unauthenticated",
      redirect: buildLoginRedirect(to),
      message: "请先登录",
    };
  }

  const profileStatus = userStore.profileStatus;
  if (profileStatus === "loading") {
    return {
      allow: false,
      wait: true,
      reason: "profile-loading",
      redirect: null,
      message: null,
    };
  }
  if (profileStatus !== "loaded") {
    return {
      allow: false,
      reason: "profile-not-ready",
      redirect: FORBIDDEN_PATH,
      message: "无法加载用户权限信息，请稍后重试",
    };
  }

  const userRoles = resolveUserRoles(userStore);
  const roleAccess = canAccessRouteByRoles(to.meta.roles, userRoles);
  if (!roleAccess) {
    return {
      allow: false,
      reason: "role",
      redirect: FORBIDDEN_PATH,
      message: "无权访问该页面",
    };
  }

  const permissionAccess = canAccessRouteByPermissionRules(to.meta, userStore.permissions);
  if (!permissionAccess) {
    return {
      allow: false,
      reason: "permission",
      redirect: FORBIDDEN_PATH,
      message: "无权访问该页面",
    };
  }

  return { allow: true };
}

/**
 * 路由守卫认证/权限决策（异步，含 profile 水合等待）
 * - 公开路由/已登录访问 /login 不触发 ensureProfile
 * - 受保护路由先 ensureProfile()；loading 时等待同一 promise；失败（failed）拒绝
 * - ensureProfile 期间若会话被清理（如 401 刷新失败），重新判定为未登录并跳转登录页
 * @param {{meta?: Object, fullPath?: string, path?: string}} to
 * @param {Object} userStore
 * @returns {Promise<{allow: boolean, reason?: string, redirect?: string|null, message?: string|null}>}
 */
async function resolveAuthAccess(to, userStore = {}) {
  const loginRedirect = getLoginPageRedirect(to, userStore);
  if (loginRedirect) {
    return {
      allow: false,
      reason: "already-authenticated",
      redirect: loginRedirect,
      message: null,
    };
  }

  if (!to?.meta?.requireAuth) {
    return { allow: true };
  }

  if (!userStore?.isLogin) {
    return {
      allow: false,
      reason: "unauthenticated",
      redirect: buildLoginRedirect(to),
      message: "请先登录",
    };
  }

  const ensureProfile =
    typeof userStore.ensureProfile === "function" ? userStore.ensureProfile : null;
  if (ensureProfile) {
    try {
      await ensureProfile();
    } catch (error) {
      console.warn("[routeAccess] ensureProfile failed", error);
    }
  }

  let decision = hasRouteAccess(to, userStore);
  if (decision.wait && ensureProfile) {
    // ensureProfile 已复用同一加载 promise；此处仅兜底再等待一次，避免 loading 态误放行
    try {
      await ensureProfile();
    } catch (error) {
      console.warn("[routeAccess] ensureProfile wait failed", error);
    }
    decision = hasRouteAccess(to, userStore);
  }

  if (decision.wait) {
    return {
      allow: false,
      reason: "profile-not-ready",
      redirect: FORBIDDEN_PATH,
      message: "用户权限信息加载中，请稍后重试",
    };
  }

  return decision;
}

export {
  FORBIDDEN_PATH,
  HOME_PATH,
  LOGIN_PATH,
  buildLoginRedirect,
  getLoginPageRedirect,
  hasRouteAccess,
  resolveAuthAccess,
  resolveUserRoles,
};

export default {
  buildLoginRedirect,
  getLoginPageRedirect,
  hasRouteAccess,
  resolveAuthAccess,
  resolveUserRoles,
};
