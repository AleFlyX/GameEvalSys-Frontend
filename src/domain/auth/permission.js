const normalizeStringList = (value) => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item || "").trim())
    .filter(Boolean)
    .filter((item, index, list) => list.indexOf(item) === index);
};

const hasAnyIntersection = (sourceList, targetList) => {
  const source = normalizeStringList(sourceList);
  const target = normalizeStringList(targetList);
  if (!source.length || !target.length) return false;
  return source.some((item) => target.includes(item));
};

const hasAllItems = (requiredList, grantedList) => {
  const required = normalizeStringList(requiredList);
  const granted = normalizeStringList(grantedList);
  if (!required.length) return true;
  if (!granted.length) return false;
  return required.every((item) => granted.includes(item));
};

/**
 * 角色校验：路由未限制角色 → 允许；用户角色支持单个字符串或角色数组（profile.roles）
 * 路由要求角色但用户角色缺失/为空 → 拒绝
 */
const canAccessRouteByRoles = (routeRoles, userRole) => {
  const roles = normalizeStringList(routeRoles);
  if (!roles.length) return true;
  const userRoles = Array.isArray(userRole)
    ? normalizeStringList(userRole)
    : normalizeStringList([userRole]);
  if (!userRoles.length) return false;
  return roles.some((role) => userRoles.includes(role));
};

const PERMISSION_MODE_ANY = "any";
const PERMISSION_MODE_ALL = "all";

const normalizePermissionMode = (options) => {
  if (typeof options === "string") {
    return options.trim().toLowerCase() === PERMISSION_MODE_ALL
      ? PERMISSION_MODE_ALL
      : PERMISSION_MODE_ANY;
  }
  if (options && typeof options === "object") {
    const mode = String(options.mode || "").trim().toLowerCase();
    return mode === PERMISSION_MODE_ALL ? PERMISSION_MODE_ALL : PERMISSION_MODE_ANY;
  }
  return PERMISSION_MODE_ANY;
};

/**
 * 权限码校验（F04）
 * 语义：
 * - 路由未要求权限（required 为空）→ 允许（无论用户权限是否为空）
 * - 路由要求权限，但用户权限缺失/未水合/为空 → 拒绝（不再默认放行）
 * - any 模式（默认）：用户拥有任一所需权限即可
 * - all 模式：用户必须拥有全部所需权限
 *
 * @param {string[]|string} routePermissions 路由要求的权限码
 * @param {string[]|null|undefined} userPermissions 用户已水合的权限码
 * @param {{mode?: 'any'|'all'}|'any'|'all'} [options]
 * @returns {boolean}
 */
const canAccessRouteByPermissions = (routePermissions, userPermissions, options = {}) => {
  const required = normalizeStringList(routePermissions);
  if (!required.length) return true;
  const granted = normalizeStringList(userPermissions);
  if (!granted.length) return false;
  const mode = normalizePermissionMode(options);
  if (mode === PERMISSION_MODE_ALL) {
    return hasAllItems(required, granted);
  }
  return hasAnyIntersection(required, granted);
};

/**
 * 路由 meta 权限规则校验（统一 any/all）
 * - `meta.permissionCodes`（或别名 `meta.permissions`）：any，拥有任一即可
 * - `meta.permissionCodesAll`（或别名 `meta.permissionsAll`）：all，必须全部拥有
 * - 两组同时存在时须同时满足；均为空时允许
 * @param {Object} meta 路由 meta
 * @param {string[]|null|undefined} userPermissions 用户已水合的权限码
 * @returns {boolean}
 */
const canAccessRouteByPermissionRules = (meta, userPermissions) => {
  if (!meta || typeof meta !== "object") return true;

  let anyRequired = normalizeStringList(meta.permissionCodes);
  if (!anyRequired.length) anyRequired = normalizeStringList(meta.permissions);

  let allRequired = normalizeStringList(meta.permissionCodesAll);
  if (!allRequired.length) allRequired = normalizeStringList(meta.permissionsAll);

  if (
    anyRequired.length &&
    !canAccessRouteByPermissions(anyRequired, userPermissions, { mode: PERMISSION_MODE_ANY })
  ) {
    return false;
  }
  if (
    allRequired.length &&
    !canAccessRouteByPermissions(allRequired, userPermissions, { mode: PERMISSION_MODE_ALL })
  ) {
    return false;
  }
  return true;
};

export {
  PERMISSION_MODE_ALL,
  PERMISSION_MODE_ANY,
  canAccessRouteByPermissionRules,
  canAccessRouteByPermissions,
  canAccessRouteByRoles,
  hasAllItems,
  hasAnyIntersection,
  normalizeStringList,
};
