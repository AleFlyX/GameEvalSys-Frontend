/**
 * 统一会话状态入口（F03 / Issue #16）
 *
 * 职责：
 * - 统一读写认证相关的 localStorage：accessToken、token（旧 key 兼容）、sid、expireTime、userInfo
 * - 旧 key `token` -> `accessToken` 迁移，写入时保持两个 key 同步，兼容历史登录态
 * - 异常 localStorage / 损坏 JSON 容错：不抛错、不导致白屏；存储不可用时退回内存兜底
 * - 会话代际（epoch）：logout / clearSession / 新登录时递增，用于丢弃退出后晚到的刷新结果
 * - 订阅通知：request.js 写入刷新结果后，userStore 等订阅者同步 Pinia 状态
 * - 多标签同步：监听 window 的 `storage` 事件同步登录态/退出；无 window 环境（Node 测试）安全降级
 * - 统一清理：clearSession() 清除认证 key、递增 epoch、调用 resetDynamicRouteState() 清理动态路由/菜单缓存
 *
 * 错误契约（与 request.js 配合）：
 * - HTTP 状态码是传输层/认证层信号：HTTP 401 由 request.js 决定刷新或清理会话
 * - HTTP 200 响应体业务 code !== 200 属于业务错误，不改变本模块维护的会话（例如登录密码错误）
 * - 本模块本身不发起网络请求，也不依赖 Pinia / router，避免循环依赖
 */
import { resetDynamicRouteState } from "@/domain/dynamicRoutes/dynamicRouteState";

/** 访问令牌主 key（新） */
export const ACCESS_TOKEN_KEY = "accessToken";
/** 访问令牌旧 key（兼容历史登录态与仍读取 token 的代码） */
export const LEGACY_TOKEN_KEY = "token";
/** 会话 ID */
export const SID_KEY = "sid";
/** 令牌过期时间 */
export const EXPIRE_TIME_KEY = "expireTime";
/** 用户信息（含 profile 水合后的 roles / permissions） */
export const USER_INFO_KEY = "userInfo";
/** 历史 refreshToken 持久化 key，仅用于兼容清理（refreshToken 现在由 HttpOnly Cookie 保存） */
export const LEGACY_REFRESH_TOKEN_KEY = "refreshToken";

/** 需要随会话一起同步/清理的 key */
export const AUTH_STORAGE_KEYS = [
  ACCESS_TOKEN_KEY,
  LEGACY_TOKEN_KEY,
  SID_KEY,
  EXPIRE_TIME_KEY,
  USER_INFO_KEY,
];

const ALL_AUTH_STORAGE_KEYS = [...AUTH_STORAGE_KEYS, LEGACY_REFRESH_TOKEN_KEY];

/** 未登录/无用户信息时的默认值（与历史 userStore 默认值保持一致） */
export const DEFAULT_USER_INFO = Object.freeze({
  id: -1,
  username: "未登录",
  role: "normal",
  name: "未登录",
});

/** 刷新结果因会话已退出/变更而被丢弃时的错误码 */
export const SESSION_SUPERSEDED = "SESSION_SUPERSEDED";

/** 内存兜底：仅当 localStorage 不可用或写入失败时作为读取来源 */
let memoryFallback = new Map();
/** 记录写入 localStorage 失败的 key，用于读取时回退到内存值 */
let failedWriteKeys = new Set();

/** 会话代际：清理/新登录时递增，刷新响应返回时用于比对 */
let sessionEpoch = 0;
/** 当前已知的 token，用于判断 storage 事件是否代表外部登录/切换 */
let knownToken = "";

/** 会话事件订阅者 */
const listeners = new Set();

/* ==================== localStorage 安全访问 ==================== */

function getStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function safeGetItem(key) {
  try {
    const storage = getStorage();
    if (storage) {
      const value = storage.getItem(key);
      if (value !== null && value !== undefined) {
        failedWriteKeys.delete(key);
        return value;
      }
      // 存储可读但值为空：若此前写入失败则使用内存兜底，否则尊重外部清理结果
      if (!failedWriteKeys.has(key)) return null;
    }
  } catch {
    // localStorage 不可用/被禁用，退回内存兜底
  }
  return memoryFallback.has(key) ? memoryFallback.get(key) : null;
}

function safeSetItem(key, value) {
  const stringValue = String(value ?? "");
  memoryFallback.set(key, stringValue);
  try {
    const storage = getStorage();
    if (!storage) {
      failedWriteKeys.add(key);
      return false;
    }
    storage.setItem(key, stringValue);
    failedWriteKeys.delete(key);
    return true;
  } catch {
    failedWriteKeys.add(key);
    return false;
  }
}

function safeRemoveItem(key) {
  memoryFallback.delete(key);
  failedWriteKeys.delete(key);
  try {
    const storage = getStorage();
    if (storage) storage.removeItem(key);
  } catch {
    // ignore storage cleanup failure
  }
}

/* ==================== JSON / 数据结构容错 ==================== */

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function safeParseJson(raw) {
  if (raw === null || raw === undefined) return { ok: false, value: null, empty: true };
  if (typeof raw !== "string") return { ok: false, value: null, empty: false };
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "undefined" || trimmed === "NaN") {
    return { ok: false, value: null, empty: true };
  }
  try {
    return { ok: true, value: JSON.parse(trimmed), empty: false };
  } catch {
    return { ok: false, value: null, empty: false };
  }
}

function normalizeUserInfo(value) {
  if (!isPlainObject(value)) return null;
  return { ...value };
}

/* ==================== 读取接口 ==================== */

/**
 * 迁移旧登录态：仅有旧 key `token` 时补齐 `accessToken`；
 * 两个 key 不一致时以 `accessToken` 为准并同步 `token`，保持双向兼容。
 * 任何 storage 异常都不会抛出。
 * @returns {{ migrated: boolean, token: string }}
 */
function migrateSessionStorage() {
  let accessToken = safeGetItem(ACCESS_TOKEN_KEY) || "";
  const legacyToken = safeGetItem(LEGACY_TOKEN_KEY) || "";
  let migrated = false;

  if (!accessToken && legacyToken) {
    accessToken = legacyToken;
    safeSetItem(ACCESS_TOKEN_KEY, accessToken);
    migrated = true;
  } else if (accessToken && legacyToken !== accessToken) {
    safeSetItem(LEGACY_TOKEN_KEY, accessToken);
    migrated = true;
  }

  return { migrated, token: accessToken };
}

/**
 * 读取访问令牌（兼容旧 key，自动完成迁移）
 * @returns {string}
 */
function readToken() {
  return migrateSessionStorage().token;
}

/**
 * 读取会话 ID
 * @returns {string}
 */
function readSid() {
  return safeGetItem(SID_KEY) || "";
}

/**
 * 读取令牌过期时间
 * @returns {string}
 */
function readExpireTime() {
  return safeGetItem(EXPIRE_TIME_KEY) || "";
}

/**
 * 安全读取 userInfo；损坏 JSON / 非对象会清理该 key 并返回 null，避免页面白屏
 * @returns {Object|null}
 */
function readUserInfo() {
  const raw = safeGetItem(USER_INFO_KEY);
  if (raw === null || raw === undefined || raw === "") return null;
  const parsed = safeParseJson(raw);
  if (!parsed.ok || !isPlainObject(parsed.value)) {
    safeRemoveItem(USER_INFO_KEY);
    return null;
  }
  return parsed.value;
}

/**
 * 读取完整会话快照（不抛错）
 * @returns {{ token: string, sid: string, expireTime: string, userInfo: Object|null }}
 */
function readSession() {
  const { token } = migrateSessionStorage();
  return {
    token: token || "",
    sid: readSid(),
    expireTime: readExpireTime(),
    userInfo: readUserInfo(),
  };
}

function hasSession() {
  return !!readToken();
}

/* ==================== 会话代际（epoch） ==================== */

function getSessionEpoch() {
  return sessionEpoch;
}

/**
 * 递增会话代际，使在途刷新结果失效（例如 logout 开始时立即调用）
 * @returns {number}
 */
function invalidateSessionEpoch() {
  sessionEpoch += 1;
  return sessionEpoch;
}

/* ==================== 订阅与通知 ==================== */

/**
 * 订阅会话变化
 * @param {(event: {type: 'updated'|'cleared'|'synced', session: Object, epoch: number, source?: string, external?: boolean, tokenChanged?: boolean}) => void} listener
 * @returns {() => void} 取消订阅函数
 */
function subscribeSession(listener) {
  if (typeof listener !== "function") return () => {};
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emitSessionEvent(event) {
  listeners.forEach((listener) => {
    try {
      listener(event);
    } catch (error) {
      console.warn("[session] listener failed", error);
    }
  });
}

// 页面和连续请求只属于打开时的登录会话。同一会话的跨标签令牌轮换可继续使用。
export function trackSessionOwner(onChange = () => {}) {
  const { userInfo, sid } = readSession();
  const matches = (current) =>
    !!current.token &&
    current.sid === sid &&
    String(current.userInfo?.id) === String(userInfo?.id);
  let epoch = getSessionEpoch();
  let active = true;
  const unsubscribe = subscribeSession((event) => {
    const rotation = event.type === "synced" && event.tokenChanged && sid;
    if (!matches(event.session) || (event.epoch !== epoch && !rotation)) {
      invalidate();
    } else {
      epoch = event.epoch;
    }
  });
  function dispose() {
    active = false;
    unsubscribe();
  }
  function invalidate() {
    if (!active) return;
    dispose();
    onChange();
  }
  function isCurrent(requestToken) {
    // 另一个标签更新了存储，但 storage 通知可能尚未送达。
    if (!active) return false;
    const session = readSession();
    // 写请求派发时还要核对实际将使用的令牌，防止另一标签刚开始改写凭证。
    const changed = requestToken !== undefined &&
      (requestToken !== session.token || requestToken !== knownToken);
    if (changed || epoch !== getSessionEpoch() || !matches(session)) invalidate();
    return active;
  }
  return { isCurrent, dispose };
}

/* ==================== 写入接口 ==================== */

/**
 * 写入会话字段并通知订阅者
 * - token 非空时同时写 accessToken 与旧 key token，保持兼容
 * - 仅更新传入的字段；未传字段保持原值
 * @param {Object} partial
 * @param {Object} [options]
 * @param {boolean} [options.bumpEpoch=false] 是否递增会话代际（新登录时使用）
 * @param {string} [options.source='local'] 来源标记，供订阅者区分 login / refresh / profile 等
 * @returns {Object} 写入后的会话快照
 */
function saveSession(partial = {}, options = {}) {
  const { bumpEpoch = false, source = "local" } = options || {};
  const data = partial || {};

  if (typeof data.token === "string" && data.token) {
    safeSetItem(ACCESS_TOKEN_KEY, data.token);
    safeSetItem(LEGACY_TOKEN_KEY, data.token);
    knownToken = data.token;
  }
  if (data.sid !== undefined && data.sid !== null) {
    safeSetItem(SID_KEY, data.sid);
  }
  if (data.expireTime !== undefined && data.expireTime !== null) {
    safeSetItem(EXPIRE_TIME_KEY, data.expireTime);
  }
  if (Object.prototype.hasOwnProperty.call(data, "userInfo")) {
    const normalized = normalizeUserInfo(data.userInfo);
    if (normalized) {
      try {
        safeSetItem(USER_INFO_KEY, JSON.stringify(normalized));
      } catch {
        safeRemoveItem(USER_INFO_KEY);
      }
    } else if (data.userInfo === null) {
      safeRemoveItem(USER_INFO_KEY);
    }
  }

  if (bumpEpoch) sessionEpoch += 1;

  const session = readSession();
  emitSessionEvent({ type: "updated", session, epoch: sessionEpoch, source, bumpEpoch });
  return session;
}

/**
 * 开始新会话（登录成功）：写入凭证并递增 epoch，使旧会话在途刷新失效
 * @param {{token: string, sid?: string, expireTime?: string, userInfo?: Object|null}} session
 */
function startSession(session = {}) {
  const data = session || {};
  // 防止旧会话未覆盖的字段残留到新会话
  if (!data.token) {
    safeRemoveItem(ACCESS_TOKEN_KEY);
    safeRemoveItem(LEGACY_TOKEN_KEY);
    knownToken = "";
  }
  if (!data.sid) safeRemoveItem(SID_KEY);
  if (!data.expireTime) safeRemoveItem(EXPIRE_TIME_KEY);
  if (!data.userInfo) safeRemoveItem(USER_INFO_KEY);
  safeRemoveItem(LEGACY_REFRESH_TOKEN_KEY);
  return saveSession(data, { bumpEpoch: true, source: "login" });
}

/**
 * 更新会话（如刷新 token）：不递增 epoch，避免影响并发刷新判断
 * @param {{token?: string, sid?: string, expireTime?: string, userInfo?: Object}} partial
 * @param {string} [source='refresh']
 */
function updateSession(partial = {}, source = "refresh") {
  return saveSession(partial, { bumpEpoch: false, source });
}

/**
 * 统一清理认证状态与缓存
 * - 清除全部认证 key（含历史 refreshToken 持久化）
 * - 递增 epoch，使退出后晚到的刷新响应/资料响应失效
 * - 调用 resetDynamicRouteState() 清理已注入动态路由与菜单缓存（由 frontend-route 维护）
 * - 通知订阅者（userStore 收到 cleared 后重置 token/permissions/profileStatus）
 * @param {{source?: string, external?: boolean, resetRoutes?: boolean}} [options]
 * @returns {{token: string, sid: string, expireTime: string, userInfo: null}}
 */
function clearSession(options = {}) {
  const { source = "local", external = false, resetRoutes = true } = options || {};

  ALL_AUTH_STORAGE_KEYS.forEach((key) => safeRemoveItem(key));
  sessionEpoch += 1;
  knownToken = "";

  if (resetRoutes) {
    try {
      resetDynamicRouteState();
    } catch (error) {
      console.warn("[session] resetDynamicRouteState failed", error);
    }
  }

  const session = { token: "", sid: "", expireTime: "", userInfo: null };
  emitSessionEvent({ type: "cleared", session, epoch: sessionEpoch, source, external });
  return session;
}

/* ==================== 会话代际错误 ==================== */

function createSessionSupersededError(message = "会话已变更，忽略过期的刷新结果") {
  const error = new Error(message);
  error.code = SESSION_SUPERSEDED;
  error.isSessionSuperseded = true;
  return error;
}

function isSessionSupersededError(error) {
  return !!error && (error.code === SESSION_SUPERSEDED || error.isSessionSuperseded === true);
}

/* ==================== 多标签同步（storage 事件） ==================== */

/**
 * 从当前 localStorage 同步会话状态；外部退出时走统一清理，外部登录/变更时更新代际并通知
 * @param {{external?: boolean, source?: string}} [options]
 */
function syncSessionFromStorage(options = {}) {
  const { external = true, source = "storage" } = options || {};
  const previousToken = knownToken;
  const session = readSession();

  if (!session.token) {
    // 外部退出/清理：统一清理剩余 key、递增 epoch、重置动态路由并通知 Store
    clearSession({ source, external, resetRoutes: true });
    return {
      type: "cleared",
      session: { token: "", sid: "", expireTime: "", userInfo: null },
      epoch: sessionEpoch,
      source,
      external,
    };
  }

  const tokenChanged = session.token !== previousToken;
  if (tokenChanged) {
    // 外部登录或 token 轮换：递增 epoch，使本标签页在途的旧刷新失效
    sessionEpoch += 1;
  }
  knownToken = session.token;

  const event = {
    type: "synced",
    session,
    epoch: sessionEpoch,
    source,
    external,
    tokenChanged,
  };
  emitSessionEvent(event);
  return event;
}

/**
 * 处理 window `storage` 事件；供自动监听与单测直接调用
 * @param {StorageEvent|{key?: string|null, newValue?: string|null}} event
 */
function handleStorageEvent(event) {
  if (!event || typeof event !== "object") return null;
  if (event.storageArea) {
    const storage = getStorage();
    if (storage && event.storageArea !== storage) return null;
  }
  if (event.key === null) {
    return syncSessionFromStorage({ external: true, source: "storage-clear" });
  }
  if (typeof event.key !== "string") return null;
  if (!ALL_AUTH_STORAGE_KEYS.includes(event.key)) return null;
  return syncSessionFromStorage({ external: true, source: "storage" });
}

let storageSyncTarget = null;
let storageSyncHandler = null;

function teardownSessionStorageSync() {
  if (
    storageSyncTarget &&
    storageSyncHandler &&
    typeof storageSyncTarget.removeEventListener === "function"
  ) {
    try {
      storageSyncTarget.removeEventListener("storage", storageSyncHandler);
    } catch {
      // ignore
    }
  }
  storageSyncTarget = null;
  storageSyncHandler = null;
}

/**
 * 绑定多标签 storage 监听（无 window 环境安全降级为空操作）
 * @param {Window|{addEventListener?: Function, removeEventListener?: Function}} [targetWindow]
 * @returns {() => void} 解绑函数
 */
function initSessionStorageSync(targetWindow) {
  const target =
    targetWindow || (typeof window !== "undefined" ? window : null);
  if (!target || typeof target.addEventListener !== "function") {
    return () => {};
  }
  if (storageSyncTarget === target && storageSyncHandler) {
    return () => {
      if (storageSyncTarget === target) teardownSessionStorageSync();
    };
  }
  teardownSessionStorageSync();
  const handler = (event) => {
    handleStorageEvent(event);
  };
  target.addEventListener("storage", handler);
  storageSyncTarget = target;
  storageSyncHandler = handler;
  return () => {
    if (storageSyncTarget === target) teardownSessionStorageSync();
  };
}

/* ==================== 测试辅助 ==================== */

/**
 * 仅用于测试：重置模块内代际、监听器与内存兜底，避免用例间状态串扰
 */
function __resetSessionForTests() {
  teardownSessionStorageSync();
  listeners.clear();
  sessionEpoch = 0;
  memoryFallback = new Map();
  failedWriteKeys = new Set();
  knownToken = safeGetItem(ACCESS_TOKEN_KEY) || safeGetItem(LEGACY_TOKEN_KEY) || "";
}

// 模块加载时记录当前 token，避免把其他标签页的同会话 userInfo 更新误判为外部登录
knownToken = safeGetItem(ACCESS_TOKEN_KEY) || safeGetItem(LEGACY_TOKEN_KEY) || "";

// 浏览器环境自动绑定多标签同步；Node 测试环境无 window 时安全跳过
try {
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    initSessionStorageSync(window);
  }
} catch {
  // ignore
}

export {
  clearSession,
  createSessionSupersededError,
  getSessionEpoch,
  handleStorageEvent,
  hasSession,
  initSessionStorageSync,
  invalidateSessionEpoch,
  isSessionSupersededError,
  migrateSessionStorage,
  normalizeUserInfo,
  readExpireTime,
  readSession,
  readSid,
  readToken,
  readUserInfo,
  saveSession,
  startSession,
  subscribeSession,
  syncSessionFromStorage,
  teardownSessionStorageSync,
  updateSession,
  __resetSessionForTests,
};

export default {
  ACCESS_TOKEN_KEY,
  LEGACY_TOKEN_KEY,
  SID_KEY,
  EXPIRE_TIME_KEY,
  USER_INFO_KEY,
  clearSession,
  getSessionEpoch,
  handleStorageEvent,
  hasSession,
  initSessionStorageSync,
  invalidateSessionEpoch,
  isSessionSupersededError,
  readExpireTime,
  readSession,
  readSid,
  readToken,
  readUserInfo,
  saveSession,
  startSession,
  subscribeSession,
  updateSession,
};
