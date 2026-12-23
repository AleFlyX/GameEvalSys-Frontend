/**
 * 动态菜单树持久化
 *
 * 设计要点：
 * 1. 缓存按身份隔离：key 形如 `menuTree:v2:<identity>`，identity 由当前登录用户
 *    （`userInfo` 中的 role + id/username）解析得到；同一浏览器切换账号时不会复用旧账号菜单。
 * 2. payload 结构：`{ tree, identity, savedAt, version }`，读取时校验 schema 版本、
 *    payload 身份与 TTL；损坏、版本不符、身份不符或过期缓存会被清理并返回空数组。
 * 3. 兼容旧版裸数组缓存 `menuTree`：仅在没有当前身份的 v2 缓存时迁移一次，
 *    迁移后删除旧 key；旧缓存若自带 identity 且与当前身份不一致，则直接丢弃不复用。
 * 4. 缓存仅用于路由/菜单恢复，不参与权限判断；路由守卫仍以路由 meta 中的
 *    roles/permissionCodes 做鉴权（见 domain/auth/permission）。
 */

/** 旧版缓存 key（兼容导出名） */
const MENU_TREE_STORAGE_KEY = "menuTree";
/** 旧版裸菜单缓存 key，仅用于迁移，迁移后会删除 */
const MENU_TREE_LEGACY_STORAGE_KEY = "menuTree";
/** 新格式缓存 key 前缀：`menuTree:v2:<identity>` */
const MENU_TREE_STORAGE_PREFIX = "menuTree:v2:";
/** 缓存 payload 的 schema 版本；结构不兼容时递增以隔离旧结构 */
const MENU_TREE_SCHEMA_VERSION = 2;
/** 缓存有效期：24 小时 */
const MENU_TREE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
/** 允许的时钟偏差（savedAt 略大于当前时间时仍视为有效） */
const MENU_TREE_CLOCK_SKEW_MS = 5 * 60 * 1000;
/** 无法识别当前登录身份时使用的占位身份 */
const MENU_TREE_ANONYMOUS_IDENTITY = "anonymous";

/**
 * 本会话内读写过的菜单身份集合。
 * 用于在 localStorage 不支持枚举 key（或 userInfo 已被清理）时仍能彻底清理缓存。
 */
const knownMenuIdentities = new Set();

function trackMenuIdentity(identity) {
  if (identity) knownMenuIdentities.add(identity);
}

function getStorage() {
  try {
    if (typeof localStorage !== "undefined" && localStorage) return localStorage;
  } catch {
    // 某些隐私模式下访问 localStorage 会抛错，按不可用处理
  }
  return null;
}

function safeGetItem(key) {
  const storage = getStorage();
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(key, value) {
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemoveItem(key) {
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

function safeStorageKeys() {
  const storage = getStorage();
  if (!storage) return [];
  try {
    if (typeof storage.length === "number" && typeof storage.key === "function") {
      const keys = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (typeof key === "string") keys.push(key);
      }
      return keys;
    }
  } catch {
    // ignore enumeration failures
  }
  return [];
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeMenuTree(tree) {
  return Array.isArray(tree) ? tree : [];
}

function normalizeTimestamp(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

/**
 * 将额外参数（字符串或 options 对象）规范化为 options 对象
 * - 允许 `readStoredMenuTree("admin:1")` 这类简写
 * @param {string|object} options
 * @returns {object}
 */
function normalizeOptions(options) {
  if (typeof options === "string") return { identity: options };
  if (options && typeof options === "object") return options;
  return {};
}

const IDENTITY_FIELDS = [
  "id",
  "userId",
  "uid",
  "role",
  "roleCode",
  "userRole",
  "username",
  "userName",
];

/**
 * 从 options 中提取显式身份（支持 options.identity 或直接传用户信息对象）
 * @param {object} opts
 * @returns {string|object|undefined}
 */
function getExplicitIdentityOption(opts) {
  if (opts.identity !== undefined && opts.identity !== null && opts.identity !== "") {
    return opts.identity;
  }
  if (IDENTITY_FIELDS.some((field) => opts[field] !== undefined)) {
    return opts;
  }
  return undefined;
}

/**
 * 由用户信息构造稳定的身份字符串（role:id / role:username / anonymous）
 * @param {object} info
 * @returns {string}
 */
function buildIdentityFromUserInfo(info) {
  if (!isPlainObject(info)) return MENU_TREE_ANONYMOUS_IDENTITY;

  const rawId = info.id ?? info.userId ?? info.uid;
  const rawRole = info.role ?? info.roleCode ?? info.userRole ?? "";
  const rawUsername = info.username ?? info.userName ?? "";
  const hasId = rawId !== undefined && rawId !== null && String(rawId).trim() !== "";
  const roleText = String(rawRole || "").trim();
  const usernameText = String(rawUsername || "").trim();

  if (hasId) {
    return `${roleText || "unknown"}:${String(rawId).trim()}`;
  }
  if (roleText || usernameText) {
    return `${roleText || "unknown"}:${usernameText || "unknown"}`;
  }
  return MENU_TREE_ANONYMOUS_IDENTITY;
}

/**
 * 从 localStorage 推导当前登录身份
 * 优先读取 `userInfo`（与 userStore 持久化结构一致），缺失时兼容读取 userId/role 独立 key。
 * @returns {string}
 */
function resolveCurrentIdentity() {
  const rawUserInfo = safeGetItem("userInfo");
  if (rawUserInfo) {
    try {
      const userInfo = JSON.parse(rawUserInfo);
      const identity = buildIdentityFromUserInfo(userInfo);
      if (identity !== MENU_TREE_ANONYMOUS_IDENTITY) return identity;
    } catch {
      // 忽略损坏的 userInfo，继续尝试兼容 key
    }
  }

  const fallbackId = safeGetItem("userId");
  const fallbackRole = safeGetItem("userRole") || safeGetItem("role");
  if (fallbackId !== null || fallbackRole !== null) {
    return buildIdentityFromUserInfo({
      id: fallbackId ?? undefined,
      role: fallbackRole ?? "",
    });
  }
  return MENU_TREE_ANONYMOUS_IDENTITY;
}

/**
 * 解析菜单缓存身份
 * @param {string|object} [identityOverride] 显式身份（字符串或用户信息对象）
 * @returns {string}
 */
export function resolveMenuIdentity(identityOverride) {
  if (typeof identityOverride === "string" && identityOverride.trim()) {
    return identityOverride.trim();
  }
  if (isPlainObject(identityOverride)) {
    return buildIdentityFromUserInfo(identityOverride);
  }
  return resolveCurrentIdentity();
}

/**
 * 生成指定身份的菜单缓存 key
 * @param {string|object} [identity]
 * @returns {string}
 */
export function getMenuCacheKey(identity) {
  const resolved = resolveMenuIdentity(identity);
  // 常见身份（如 admin:1）保持可读；包含不安全字符时再做 URL 编码
  const safeIdentity = /^[A-Za-z0-9_.:-]+$/.test(resolved) ? resolved : encodeURIComponent(resolved);
  return `${MENU_TREE_STORAGE_PREFIX}${safeIdentity}`;
}

/**
 * 判断缓存时间戳是否已过期
 * @param {number} savedAt
 * @param {number} [now]
 * @param {number} [ttlMs]
 * @returns {boolean}
 */
export function isMenuCacheExpired(savedAt, now = Date.now(), ttlMs = MENU_TREE_CACHE_TTL_MS) {
  const savedAtNumber = normalizeTimestamp(savedAt);
  if (savedAtNumber === null) return true;
  const nowNumber = normalizeTimestamp(now);
  if (nowNumber === null) return true;
  const age = nowNumber - savedAtNumber;
  if (age < -MENU_TREE_CLOCK_SKEW_MS) return true; // savedAt 明显来自未来，视为异常数据
  return age >= ttlMs;
}

function resolveTtl(options) {
  const ttl = normalizeTimestamp(options?.ttlMs);
  return ttl !== null && ttl >= 0 ? ttl : MENU_TREE_CACHE_TTL_MS;
}

function isSupportedVersion(version) {
  return version === MENU_TREE_SCHEMA_VERSION || version === `v${MENU_TREE_SCHEMA_VERSION}`;
}

/**
 * 校验 v2 缓存 payload
 * - tree 必须为数组
 * - version 必须与当前 schema 版本一致
 * - payload.identity 若存在必须与当前身份一致（key 已包含身份，缺失时按 key 信任）
 * - savedAt 必须为有效时间戳
 * @param {*} payload
 * @param {string} expectedIdentity
 * @returns {boolean}
 */
function isValidCachePayload(payload, expectedIdentity) {
  if (!isPlainObject(payload)) return false;
  if (!Array.isArray(payload.tree)) return false;
  if (!isSupportedVersion(payload.version)) return false;
  if (payload.identity !== undefined && payload.identity !== null) {
    if (String(payload.identity) !== expectedIdentity) return false;
  }
  return normalizeTimestamp(payload.savedAt) !== null;
}

function buildCachePayload(tree, identity, savedAt) {
  return {
    tree: normalizeMenuTree(tree),
    identity,
    savedAt,
    version: MENU_TREE_SCHEMA_VERSION,
  };
}

/**
 * 读取旧版 `menuTree` 缓存并迁移到当前身份的 v2 key
 * @param {string} identity
 * @param {number} now
 * @param {number} ttlMs
 * @returns {object|null}
 */
function readLegacyMenuCache(identity, now, ttlMs) {
  const raw = safeGetItem(MENU_TREE_LEGACY_STORAGE_KEY);
  if (raw === null) return null;

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    safeRemoveItem(MENU_TREE_LEGACY_STORAGE_KEY);
    return null;
  }

  let tree = null;
  let legacyIdentity = null;
  let legacySavedAt = null;
  let legacyVersion = null;

  if (Array.isArray(parsed)) {
    tree = parsed;
  } else if (isPlainObject(parsed) && Array.isArray(parsed.tree)) {
    tree = parsed.tree;
    legacyIdentity = typeof parsed.identity === "string" && parsed.identity ? parsed.identity : null;
    legacySavedAt = normalizeTimestamp(parsed.savedAt);
    legacyVersion = parsed.version ?? null;
  }

  if (!Array.isArray(tree)) {
    safeRemoveItem(MENU_TREE_LEGACY_STORAGE_KEY);
    return null;
  }

  // 旧缓存若携带身份且与当前身份不一致，不得复用（避免上一账号菜单泄漏给新账号）
  if (legacyIdentity && legacyIdentity !== identity) {
    safeRemoveItem(MENU_TREE_LEGACY_STORAGE_KEY);
    return null;
  }

  // 旧缓存若带版本/时间戳，同样遵循版本与 TTL 校验
  if (legacyVersion !== null && !isSupportedVersion(legacyVersion)) {
    safeRemoveItem(MENU_TREE_LEGACY_STORAGE_KEY);
    return null;
  }
  if (legacySavedAt !== null && isMenuCacheExpired(legacySavedAt, now, ttlMs)) {
    safeRemoveItem(MENU_TREE_LEGACY_STORAGE_KEY);
    return null;
  }

  // 空数组旧缓存没有恢复价值，直接清理
  if (tree.length === 0) {
    safeRemoveItem(MENU_TREE_LEGACY_STORAGE_KEY);
    return null;
  }

  const migratedPayload = buildCachePayload(
    tree,
    identity,
    legacySavedAt !== null ? legacySavedAt : now,
  );
  const migrated = safeSetItem(getMenuCacheKey(identity), JSON.stringify(migratedPayload));
  if (migrated) {
    safeRemoveItem(MENU_TREE_LEGACY_STORAGE_KEY);
  }

  return {
    tree: migratedPayload.tree,
    identity,
    savedAt: migratedPayload.savedAt,
    version: MENU_TREE_SCHEMA_VERSION,
    key: getMenuCacheKey(identity),
    source: "legacy",
  };
}

/**
 * 读取菜单缓存完整信息（含身份、保存时间、schema 版本等）
 * 缓存缺失、身份不符、版本不符、过期或损坏时会被清理并返回 null。
 * @param {object|string} [options]
 * @param {string|object} [options.identity] 显式身份，默认按当前登录用户解析
 * @param {number} [options.now] 注入当前时间（测试用）
 * @param {number} [options.ttlMs] 覆盖默认 TTL（测试用）
 * @returns {{tree: Array, identity: string, savedAt: number, version: number, key: string, source: string}|null}
 */
export function readStoredMenuCache(options = {}) {
  const opts = normalizeOptions(options);
  const explicitIdentity = getExplicitIdentityOption(opts);
  const identity = resolveMenuIdentity(explicitIdentity);
  trackMenuIdentity(identity);

  const now = normalizeTimestamp(opts.now) ?? Date.now();
  const ttlMs = resolveTtl(opts);
  const key = getMenuCacheKey(identity);
  const raw = safeGetItem(key);

  if (raw !== null) {
    let payload = null;
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = null;
    }

    if (!isValidCachePayload(payload, identity)) {
      // 损坏/结构不符/身份不符：清理，避免后续继续读到脏数据
      safeRemoveItem(key);
      return null;
    }
    if (isMenuCacheExpired(payload.savedAt, now, ttlMs)) {
      safeRemoveItem(key);
      return null;
    }
    return {
      tree: payload.tree,
      identity,
      savedAt: normalizeTimestamp(payload.savedAt),
      version: MENU_TREE_SCHEMA_VERSION,
      key,
      source: "v2",
    };
  }

  return readLegacyMenuCache(identity, now, ttlMs);
}

/**
 * 从 localStorage 中读取当前身份菜单树；任何异常/过期/身份不符都返回空数组
 * @param {object|string} [options] 同 readStoredMenuCache
 * @return {Array} 菜单树数组
 */
export function readStoredMenuTree(options = {}) {
  const cache = readStoredMenuCache(options);
  return cache ? cache.tree : [];
}

/**
 * 将菜单树写入 localStorage（按当前身份隔离）
 * 空数组写入时先清理全部旧菜单缓存，保证空树不会回流出旧菜单。
 * @param {Array} tree 菜单树数组
 * @param {object|string} [options]
 * @param {string|object} [options.identity] 显式身份
 * @param {number} [options.now] 注入当前时间（测试用）
 * @return {boolean} 写入是否成功
 */
export function writeStoredMenuTree(tree, options = {}) {
  const opts = normalizeOptions(options);
  const normalized = normalizeMenuTree(tree);
  const explicitIdentity = getExplicitIdentityOption(opts);
  const identity = resolveMenuIdentity(explicitIdentity);
  trackMenuIdentity(identity);

  const now = normalizeTimestamp(opts.now) ?? Date.now();

  // 空树：彻底清理旧身份/旧格式缓存，再为当前身份写入空树
  if (normalized.length === 0) {
    clearAllStoredMenuTrees();
  }

  const key = getMenuCacheKey(identity);
  const payload = buildCachePayload(normalized, identity, now);
  const written = safeSetItem(key, JSON.stringify(payload));
  if (written) {
    // 新格式已写入，旧格式不再需要，避免后续误迁移
    safeRemoveItem(MENU_TREE_LEGACY_STORAGE_KEY);
  }
  return written;
}

/**
 * 清理菜单缓存
 * - 不传 identity：清理全部身份的菜单缓存与旧版 `menuTree`（退出/重置场景）
 * - 传 identity：仅清理该身份的缓存与旧版 `menuTree`
 * @param {object|string} [options]
 * @param {string|object} [options.identity]
 * @return {boolean} 清理是否成功（存储不可用时也返回 true，表示无需清理）
 */
export function clearStoredMenuTree(options = {}) {
  const opts = normalizeOptions(options);
  const explicitIdentity = getExplicitIdentityOption(opts);
  if (explicitIdentity !== undefined) {
    const resolvedIdentity = resolveMenuIdentity(explicitIdentity);
    safeRemoveItem(getMenuCacheKey(resolvedIdentity));
    knownMenuIdentities.delete(resolvedIdentity);
    safeRemoveItem(MENU_TREE_LEGACY_STORAGE_KEY);
    return true;
  }
  return clearAllStoredMenuTrees();
}

/**
 * 清理全部身份的菜单缓存与旧版 `menuTree` 缓存
 * @return {boolean}
 */
export function clearAllStoredMenuTrees() {
  const keys = safeStorageKeys();
  keys.forEach((key) => {
    if (key === MENU_TREE_LEGACY_STORAGE_KEY || key.startsWith(MENU_TREE_STORAGE_PREFIX)) {
      safeRemoveItem(key);
    }
  });
  // 即使环境不支持枚举 key，也兜底移除旧 key 与最近使用的身份 key
  safeRemoveItem(MENU_TREE_LEGACY_STORAGE_KEY);
  knownMenuIdentities.forEach((identity) => {
    safeRemoveItem(getMenuCacheKey(identity));
  });
  knownMenuIdentities.clear();
  safeRemoveItem(getMenuCacheKey(resolveCurrentIdentity()));
  return true;
}

export {
  MENU_TREE_STORAGE_KEY,
  MENU_TREE_LEGACY_STORAGE_KEY,
  MENU_TREE_STORAGE_PREFIX,
  MENU_TREE_SCHEMA_VERSION,
  MENU_TREE_CACHE_TTL_MS,
  MENU_TREE_CLOCK_SKEW_MS,
  MENU_TREE_ANONYMOUS_IDENTITY,
};
