/**
 * 请求 ID 与诊断工具（G06-F / Issue #23）
 *
 * 与后端约定：
 * - 请求头/响应头：`X-Request-Id`
 * - 合法格式：`[A-Za-z0-9._-]{8,64}`（前端生成的 UUID 满足该规则）
 * - 前端为每个逻辑请求生成/携带合法 ID；后端回写响应头；若后端未回写或回写非法值，
 *   前端回退到请求拦截器记录的 `config._requestId`
 * - 同一逻辑请求的重试（401 刷新后重放、token 轮换后重试）沿用同一 ID；
 *   `/auth/refresh` 本身是独立 HTTP 请求，使用自己的 ID
 */
export const REQUEST_ID_HEADER = "X-Request-Id";
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;
export const REQUEST_ID_MIN_LENGTH = 8;
export const REQUEST_ID_MAX_LENGTH = 64;

/**
 * 判断值是否为后端契约允许的请求 ID
 * @param {*} value
 * @returns {boolean}
 */
export function isValidRequestId(value) {
  return typeof value === "string" && REQUEST_ID_PATTERN.test(value);
}

/**
 * 规范化请求 ID：去除首尾空白，非法值返回空字符串
 * @param {*} value
 * @returns {string}
 */
export function normalizeRequestId(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return isValidRequestId(trimmed) ? trimmed : "";
}

/**
 * 生成满足后端规则的请求 ID
 * 优先 `crypto.randomUUID()`；不可用时使用 `crypto.getRandomValues()`；
 * 最后回退到时间戳 + 随机串（仍满足 `[A-Za-z0-9._-]{8,64}`）。
 * @returns {string}
 */
export function generateRequestId() {
  try {
    const cryptoApi = globalThis.crypto;
    if (cryptoApi && typeof cryptoApi.randomUUID === "function") {
      const uuid = cryptoApi.randomUUID();
      if (isValidRequestId(uuid)) return uuid;
    }
    if (cryptoApi && typeof cryptoApi.getRandomValues === "function") {
      const bytes = new Uint8Array(16);
      cryptoApi.getRandomValues(bytes);
      const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      const id = `req-${hex}`;
      if (isValidRequestId(id)) return id;
    }
  } catch {
    // 降级到时间戳 + 随机串
  }
  const fallback = `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return isValidRequestId(fallback) ? fallback : `req-${Math.random().toString(36).slice(2, 14)}`;
}

/**
 * 大小写不敏感读取 header（兼容普通对象与 AxiosHeaders）
 * @param {Object|Headers|undefined} headers
 * @param {string} name
 * @returns {*}
 */
export function getHeaderValue(headers, name) {
  if (!headers || typeof headers !== "object") return undefined;
  if (typeof headers.get === "function") {
    try {
      const value = headers.get(name);
      if (value !== undefined && value !== null) return value;
      const lower = headers.get(String(name).toLowerCase());
      if (lower !== undefined && lower !== null) return lower;
    } catch {
      // fall through to object scan
    }
  }
  const target = String(name).toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === target) {
      return headers[key];
    }
  }
  return undefined;
}

/**
 * 从 headers 读取合法请求 ID（大小写兼容；数组值取第一个）
 * @param {Object} headers
 * @returns {string}
 */
export function readRequestIdFromHeaders(headers) {
  const value = getHeaderValue(headers, REQUEST_ID_HEADER);
  const raw = Array.isArray(value) ? value[0] : value;
  return normalizeRequestId(raw);
}

/**
 * 大小写不敏感写入 header（兼容普通对象与 AxiosHeaders）
 * @param {Object} headers
 * @param {string} name
 * @param {string} value
 * @returns {Object}
 */
export function setHeaderCaseInsensitive(headers, name, value) {
  if (!headers || typeof headers !== "object") return headers;
  if (typeof headers.set === "function") {
    try {
      headers.set(name, value);
      return headers;
    } catch {
      // fall through to object assignment
    }
  }
  const target = String(name).toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === target) {
      delete headers[key];
    }
  }
  headers[name] = value;
  return headers;
}

/**
 * 为 axios 请求配置确保存在合法的 `X-Request-Id`
 * - 重试请求（config._requestId 已存在）沿用原 ID
 * - 调用方显式传入合法 header 时沿用；非法/缺失时生成并覆盖
 * @param {Object} config axios 请求配置
 * @returns {string} 最终请求 ID
 */
export function ensureRequestId(config = {}) {
  const target = config && typeof config === "object" ? config : {};
  if (!target.headers || typeof target.headers !== "object") {
    target.headers = {};
  }
  const existing =
    normalizeRequestId(target._requestId) || readRequestIdFromHeaders(target.headers);
  const requestId = existing || generateRequestId();
  target._requestId = requestId;
  setHeaderCaseInsensitive(target.headers, REQUEST_ID_HEADER, requestId);
  return requestId;
}

/**
 * 解析响应/错误对象对应的请求 ID：
 * 优先响应头 `X-Request-Id`，其次请求拦截器记录的 `config._requestId`，最后回退生成
 * @param {Object} source axios response 或 error（含 response/config）
 * @param {Object} [options]
 * @param {boolean} [options.generateFallback=true]
 * @returns {string}
 */
export function resolveRequestId(source, options = {}) {
  const { generateFallback = true } = options || {};
  const headers = source?.headers ?? source?.response?.headers;
  const headerId = readRequestIdFromHeaders(headers);
  if (headerId) return headerId;
  const recorded =
    normalizeRequestId(source?.requestId) || normalizeRequestId(source?.config?._requestId);
  if (recorded) return recorded;
  return generateFallback ? generateRequestId() : "";
}
