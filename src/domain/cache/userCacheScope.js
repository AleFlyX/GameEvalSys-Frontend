/**
 * 用户缓存作用域（G05 / Issue #22）
 *
 * 统一 `scoreStore` / `projectStore` 等按用户隔离的缓存口径：
 * - 身份解析：只信任 `session.js` 的会话快照（token + userInfo.id），不再直接读裸 localStorage
 * - 命名空间：已登录且 profile 有 id → `<userId>`；已登录但 id 未水合 → `pending-user`（仅内存）；
 *   未登录 → `guest`。`guest` 与用户命名空间严格分离，避免未登录共享数据混入用户态
 * - 会话代际（epoch）：内存身份包含 epoch，退出/登录/切换/外部 token 轮换后旧内存缓存立即失效
 * - 会话事件：cleared（登出/会话清理/外部退出）→ 清理内存与全部用户缓存持久化；
 *   login → 清理旧用户/guest 持久化；external 切换 → 命名空间变化时清理持久化；
 *   profile 水合 → 仅当身份变化时切换内存命名空间
 * - 存储清理：只删除本模块登记的用户缓存前缀，不触碰认证、菜单、主题等其他 key
 */
import {
  createSessionSupersededError,
  getSessionEpoch,
  readSession,
  subscribeSession,
} from "@/domain/auth/session";

/** 未登录共享命名空间（与用户命名空间严格隔离） */
export const GUEST_CACHE_NAMESPACE = "guest";
/** 已登录但 userInfo.id 尚未水合：仅内存，不落 localStorage，避免误用 guest 或串用户 */
export const PENDING_USER_CACHE_NAMESPACE = "pending-user";

/** 所有按用户隔离的 localStorage 缓存前缀；登出/切换会话时统一清理 */
export const USER_CACHE_STORAGE_PREFIXES = [
  "game-evaluate:score-cache:",
  "game-evaluate:project-cache:",
];

/**
 * 规范化用户 ID：仅接受正整数，其余视为未知
 * @param {*} value
 * @returns {string} 合法用户 ID 字符串，或空字符串
 */
export function normalizeCacheUserId(value) {
  const id = Number(value);
  return Number.isFinite(id) && id > 0 ? String(id) : "";
}

/**
 * 安全获取 localStorage（浏览器与 Node 测试环境均可用）
 * @returns {Storage|null}
 */
export function getCacheStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

/**
 * 解析当前缓存身份
 * @returns {{namespace: string, key: string, isGuest: boolean, persistent: boolean, epoch: number, userId: string}}
 */
export function resolveCacheIdentity() {
  const epoch = getSessionEpoch();
  const session = readSession();
  const hasToken = !!session.token;
  const userId = normalizeCacheUserId(session.userInfo?.id);

  if (!hasToken) {
    return {
      namespace: GUEST_CACHE_NAMESPACE,
      key: `${GUEST_CACHE_NAMESPACE}:${epoch}`,
      isGuest: true,
      persistent: true,
      epoch,
      userId: "",
    };
  }

  if (userId) {
    return {
      namespace: userId,
      key: `user:${userId}:${epoch}`,
      isGuest: false,
      persistent: true,
      epoch,
      userId,
    };
  }

  return {
    namespace: PENDING_USER_CACHE_NAMESPACE,
    key: `${PENDING_USER_CACHE_NAMESPACE}:${epoch}`,
    isGuest: false,
    persistent: false,
    epoch,
    userId: "",
  };
}

/**
 * 判断两个缓存身份是否一致（含 epoch）
 */
export function isSameCacheIdentity(a, b) {
  return !!a && !!b && a.key === b.key && a.epoch === b.epoch;
}

/**
 * 校验请求发起时的缓存身份是否仍为当前身份；否则抛出 SESSION_SUPERSEDED
 * 用于丢弃退出/切换/登录后晚到的旧代际响应，禁止其回写缓存
 * @param {Object} expected 请求发起时捕获的身份
 * @param {string} [message]
 * @returns {Object} 当前身份
 */
export function assertSameCacheIdentity(
  expected,
  message = "会话已变更，忽略过期的缓存响应",
) {
  const current = resolveCacheIdentity();
  if (!isSameCacheIdentity(expected, current)) {
    throw createSessionSupersededError(message);
  }
  return current;
}

/**
 * 生成带用户命名空间的存储 key；仅内存身份（pending-user）返回空字符串
 */
export function getCacheStorageKey(identity, prefix, suffix) {
  if (!identity || !identity.persistent) return "";
  return `${prefix}${identity.namespace}:${suffix}`;
}

/**
 * 清理全部已登记的用户缓存持久化 key
 * @param {string[]} [prefixes]
 * @returns {number} 删除的 key 数量
 */
export function clearUserCacheStorage(prefixes = USER_CACHE_STORAGE_PREFIXES) {
  const storage = getCacheStorage();
  if (!storage) return 0;
  const keysToRemove = [];
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (typeof key === "string" && prefixes.some((prefix) => key.startsWith(prefix))) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((key) => storage.removeItem(key));
  } catch {
    return 0;
  }
  return keysToRemove.length;
}

/**
 * 分类会话事件对应的缓存处理模式
 * @param {Object} event session 事件
 * @returns {'clear'|'login'|'external'|'profile'|null}
 */
export function getSessionCacheResetMode(event) {
  if (!event || typeof event !== "object") return null;
  if (event.type === "cleared") return "clear";
  if (event.type === "updated" && event.source === "login") return "login";
  if (event.type === "updated" && event.source === "profile") return "profile";
  if (event.type === "synced") {
    if (!event.session?.token) return "clear";
    return event.tokenChanged ? "external" : "profile";
  }
  return null;
}

/**
 * 订阅会话变化；监听器异常不影响会话主流程（subscribeSession 内部已隔离）
 * @param {(event: Object) => void} listener
 * @returns {() => void}
 */
export function subscribeCacheSession(listener) {
  return subscribeSession(listener);
}

/**
 * 从 localStorage 读取缓存 Map；损坏/非数组/过期条目直接丢弃
 * @param {string} storageKey
 * @param {Map} targetMap
 * @param {(entry: Object) => boolean} isEntryValid
 */
export function readCacheEntriesFromStorage(storageKey, targetMap, isEntryValid) {
  const storage = getCacheStorage();
  if (!storage || !storageKey) return;
  let rawText = null;
  try {
    rawText = storage.getItem(storageKey);
  } catch {
    return;
  }
  if (!rawText) return;

  try {
    const parsed = JSON.parse(rawText);
    if (!Array.isArray(parsed)) {
      storage.removeItem(storageKey);
      return;
    }
    parsed.forEach((item) => {
      if (!Array.isArray(item) || item.length !== 2) return;
      const [cacheKey, cacheEntry] = item;
      if (isEntryValid(cacheEntry)) {
        targetMap.set(cacheKey, cacheEntry);
      }
    });
  } catch {
    try {
      storage.removeItem(storageKey);
    } catch {
      // ignore cleanup failure
    }
  }
}

/**
 * 将缓存 Map 写入 localStorage；写入前惰性清理过期条目；仅内存身份（storageKey 为空）跳过
 * @param {string} storageKey
 * @param {Map} cacheMap
 * @param {(entry: Object) => boolean} isEntryValid
 * @param {string} [label] 日志标签
 */
export function writeCacheEntriesToStorage(
  storageKey,
  cacheMap,
  isEntryValid,
  label = "cache",
) {
  const storage = getCacheStorage();
  if (!storage || !storageKey) return;

  for (const [cacheKey, cacheEntry] of cacheMap.entries()) {
    if (!isEntryValid(cacheEntry)) {
      cacheMap.delete(cacheKey);
    }
  }

  if (cacheMap.size === 0) {
    try {
      storage.removeItem(storageKey);
    } catch {
      // ignore cleanup failure
    }
    return;
  }

  try {
    storage.setItem(storageKey, JSON.stringify(Array.from(cacheMap.entries())));
  } catch (error) {
    console.warn(`write ${label} to localStorage failed:`, error);
  }
}
