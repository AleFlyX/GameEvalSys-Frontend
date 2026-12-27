import axios from "axios";
import { useMessage } from "@/composables/useMessage";
import { showMsgBox } from "./ConfirmBox";
import {
  clearSession,
  createSessionSupersededError,
  getSessionEpoch,
  isSessionSupersededError,
  readSid,
  readToken,
  updateSession,
} from "@/domain/auth/session";
import { ensureRequestId, resolveRequestId } from "./requestId";

const message = useMessage();

// 创建axios实例
const service = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || "/api/v1", // 基础路径（从环境变量读取）
  timeout: 10000, // 请求超时时间
  headers: {
    "Content-Type": "application/json;charset=utf-8", // 默认请求格式
  },
});

const refreshClient = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || "/api/v1",
  timeout: 10000,
  withCredentials: true, //只有在刷新token接口需要携带cookie（如sid），其他接口不需要，避免不必要的cookie传输
  headers: {
    "Content-Type": "application/json;charset=utf-8",
  },
});

let refreshPromise = null;
let refreshPromiseEpoch = null;
let reloginPromptVisible = false;

/* ==================== 请求诊断辅助（G06-F / Issue #23） ====================
 * 错误日志只输出白名单字段（requestId / method / path / status / code / message），
 * 不输出 Authorization、Cookie、请求体（可能含密码）或完整响应体；消息文本做敏感词脱敏与截断。
 */
const MAX_LOG_TEXT_LENGTH = 200;

function redactSensitiveText(value) {
  let text = String(value ?? "");
  text = text.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]");
  text = text.replace(
    /((?:password|passwd|pwd|token|accessToken|refreshToken|authorization|secret|apiKey|cookie|sid)\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;&}]+)/gi,
    "$1[REDACTED]",
  );
  if (text.length > MAX_LOG_TEXT_LENGTH) {
    text = `${text.slice(0, MAX_LOG_TEXT_LENGTH)}...`;
  }
  return text;
}

function sanitizeRequestUrl(url) {
  const text = String(url ?? "");
  const withoutQuery = text.split("?")[0].split("#")[0];
  return withoutQuery.length > 160 ? `${withoutQuery.slice(0, 160)}...` : withoutQuery;
}

function logRequestError(error, context = "") {
  const requestId = resolveRequestId(error, { generateFallback: false }) || "unknown";
  const method = String(error?.config?.method || "GET").toUpperCase();
  const url = sanitizeRequestUrl(error?.config?.url);
  const status = error?.response?.status ?? null;
  const code = error?.response?.data?.code ?? error?.code ?? null;
  const message = error?.config?.handleErrorLocally
    ? "请求失败"
    : redactSensitiveText(error?.response?.data?.message || error?.message || "请求失败");
  console.error(`[request]${context ? ` ${context}` : ""} ${method} ${url} failed`, {
    requestId,
    status,
    code,
    message,
  });
}

function appendRequestId(messageText, requestId) {
  if (!messageText || !requestId) return messageText;
  return `${messageText}（请求 ID: ${requestId}）`;
}

function attachRequestId(target, requestId) {
  if (!target || typeof target !== "object" || !requestId) return target;
  try {
    Object.defineProperty(target, "requestId", {
      value: requestId,
      enumerable: false,
      configurable: true,
      writable: true,
    });
  } catch {
    // 冻结对象等场景忽略，不影响业务返回
  }
  return target;
}

// 路由实例（用于401跳转）
let router = null;
export function setRouter(r) {
  router = r;
}

/* ==================== 认证错误/刷新契约 ====================
 * 1. HTTP 状态码驱动传输层认证逻辑：
 *    - HTTP 401：受保护接口 → 并发共享一次 /auth/refresh；刷新成功后重试原请求一次（_retry 防无限循环）；
 *      刷新失败 → 清理会话（Store + localStorage + 动态路由缓存）并提示重新登录。
 *    - `/auth/login`、`/auth/refresh`、`/auth/logout` 跳过刷新：
 *      · login 401：仅提示登录失败，不清理现有会话、不弹“登录已失效”；
 *      · logout 401：不刷新、不弹重登提示，清理会话（userStore.logout finally 仍会兜底清理）；
 *      · refresh 401（若经 service 发出）：清理会话并提示重新登录。
 *    - 退出/切换会话后晚到的 401、晚到的刷新响应或晚到的刷新失败：通过 epoch + sid/token 比对识别，
 *      不再刷新、不写回旧会话、不清理新会话、不提示。
 * 2. HTTP 200 响应体业务 code：
 *    - code === 200：视为成功返回 res；
 *    - code !== 200：视为业务错误（含 code=401，例如登录用户名/密码错误），message.error 后 reject(res)，
 *      不触发刷新、不清理会话（/auth/login 的 code=401 不能当成会话过期）。
 *    - `/auth/refresh` 走 raw refreshClient，不经过本响应拦截器；doRefreshToken 自行校验业务 code 与 token，
 *      任何非 200 业务码（含 code=401）都按刷新失败处理 → 清理会话并提示重登；
 *      但若该失败属于已退出/已切换会话的旧刷新（epoch 或 sid 已变化），或同会话 token 已被其他标签轮换
 *      （epoch/sid 未变但发起刷新时的 token 已变化），则转为 SESSION_SUPERSEDED 丢弃，不清理、不提示，
 *      避免误伤另一标签已登录或刚轮换 token 的会话。
 * 3. /auth/me 的失败由 userStore 的 profile 状态机处理：401 清会话；业务/网络错误保留 token 并标记 failed。
 * 4. 非 401 错误与业务错误的发起身份校验（Issue #44）：
 *    - 请求拦截器在发起请求时记录 `_authToken`/`_authSid`/`_sessionEpoch`；响应拦截器在 HTTP 非 401 错误
 *      （400/403/404/500 及 default 其他状态码）、网络错误与 HTTP 200 业务 `code !== 200` 分支比对当前会话：
 *      判定与 401 路径的会话变更判定对齐（`sidChanged || (epochChanged && !tokenChanged)`）：
 *      退出/切换账号/多标签切换（sid 变化，或 epoch 变化且发起时 token 未变）即视为旧身份请求，
 *      跳过通用 `message.error`，避免把过期请求的错误提示给当前用户；
 *      同会话跨标签 token 轮换时 storage 同步可能递增 epoch，但 sid 未变且发起时 token 已变化，
 *      不属于旧身份，仍保持同身份提示。
 *    - 旧身份请求仍保留脱敏错误日志、requestId 与既有 reject 载荷（传输错误 reject 原 error，业务错误 reject 原 res），
 *      由页面层既有发起身份校验静默；缺少 `_sessionEpoch` 的 config 不参与旧身份判断，保持原提示行为，避免误判。
 *    - 同身份请求的提示文案、requestId 附加、日志与错误契约完全不变。
 */

function jumpToLogin() {
  if (router && typeof router.push === "function") {
    router.push("/login");
    return;
  }
  try {
    if (typeof window !== "undefined" && window.location) {
      window.location.href = "/login";
    }
  } catch {
    // non-browser/test environment: ignore navigation failure
  }
}

function promptRelogin(messageText = "登录状态已过期，请重新登录") {
  if (reloginPromptVisible) return;
  reloginPromptVisible = true;
  let promptPromise;
  try {
    promptPromise = showMsgBox("提示", messageText, {
      confirmButtonText: "去登录",
      showCancelButton: false,
      showClose: false,
      showDefaultClose: false,
      closeOnClickModal: false,
      alowDefaultClose: false,
      type: "warning",
    });
  } catch {
    reloginPromptVisible = false;
    return;
  }
  Promise.resolve(promptPromise)
    .then(() => {
      jumpToLogin();
    })
    .catch(() => {})
    .finally(() => {
      reloginPromptVisible = false;
    });
}

function isLoginRequest(url = "") {
  return url.includes("/auth/login");
}

function isRefreshRequest(url = "") {
  return url.includes("/auth/refresh");
}

function isLogoutRequest(url = "") {
  return url.includes("/auth/logout");
}

/**
 * 这些接口不参与 401 自动刷新：
 * - /auth/login：登录失败（401）不是会话过期
 * - /auth/refresh：刷新接口自身失败不能再次触发刷新（防循环）
 * - /auth/logout：退出流程不应尝试续期，避免退出时弹出重登提示或恢复会话
 */
function shouldSkipRefresh(url = "") {
  return isLoginRequest(url) || isRefreshRequest(url) || isLogoutRequest(url);
}

function extractBearerToken(headers) {
  const authorization = headers?.Authorization ?? headers?.authorization;
  if (typeof authorization !== "string") return "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : authorization;
}

/**
 * 刷新 Token
 * - 使用 raw refreshClient（withCredentials 携带 HttpOnly refresh cookie），不经过响应拦截器
 * - 校验业务 code === 200 且返回 token；否则抛出刷新失败错误
 * - 成功与失败都在返回/抛出前校验会话代际与 sid：退出/切换会话后晚到的响应或失败
 *   统一转为 SESSION_SUPERSEDED 丢弃，不写回旧会话，也不让调用方清理新会话
 * @returns {Promise<string>} 新的 access token
 */
async function doRefreshToken() {
  const sid = readSid();
  const epoch = getSessionEpoch();
  const isSessionChanged = () => getSessionEpoch() !== epoch || readSid() !== sid;

  try {
    if (!sid) {
      throw new Error("缺少会话标识，无法刷新登录");
    }
    let response;
    try {
      response = await refreshClient.post("/auth/refresh", { sid });
    } catch (error) {
      if (error && typeof error === "object" && !error.requestId) {
        error.requestId = resolveRequestId(error);
      }
      throw error;
    }
    const responseRequestId = resolveRequestId(response);
    const res = response?.data;
    if (!res || res.code !== 200 || !res.data?.token) {
      const refreshError = new Error(res?.message || "刷新登录失败");
      refreshError.code = res?.code;
      refreshError.requestId = responseRequestId;
      if (response?.config) refreshError.config = response.config;
      refreshError.response = { data: res, status: 200, headers: response?.headers };
      throw refreshError;
    }

    // 退出/切换会话后晚到的刷新结果：禁止写回旧会话
    if (isSessionChanged()) {
      const supersededError = createSessionSupersededError();
      supersededError.requestId = responseRequestId;
      throw supersededError;
    }

    const data = res.data;
    updateSession(
      {
        token: data.token,
        ...(data.sid ? { sid: data.sid } : {}),
        ...(data.expireTime ? { expireTime: data.expireTime } : {}),
      },
      "refresh",
    );
    return data.token;
  } catch (error) {
    if (isSessionSupersededError(error)) throw error;
    // 退出/切换会话后晚到的刷新失败（缺 sid、业务非 200、HTTP/网络/超时等）同样按
    // SESSION_SUPERSEDED 丢弃，避免调用方按“刷新失败”清理并误伤已登录的新会话；
    // 同会话 token 被其他标签轮换（epoch/sid 不变）的失败由 startRefreshAttempt 在清理前比对 token 处理
    if (isSessionChanged()) {
      const supersededError = createSessionSupersededError("会话已变更，忽略过期的刷新失败");
      if (error && typeof error === "object" && error.requestId) {
        supersededError.requestId = error.requestId;
      }
      throw supersededError;
    }
    throw error;
  }
}

/**
 * 发起一次刷新尝试（单飞共享）：
 * - 记录尝试开始时的会话代际、sid 与 token
 * - 刷新失败时在清理/提示前再次核对会话：若期间已退出/切换会话（例如另一标签退出并登录新会话，
 *   或失败处理间隙会话发生切换），或同会话 token 已被其他标签轮换（epoch/sid 未变但 token 已变化），
 *   旧刷新失败转为 SESSION_SUPERSEDED 丢弃，不清理、不提示
 * - 非过期失败才清理会话并提示重新登录（同一刷新尝试只处理一次，避免并发等待者重复清理）
 * @returns {Promise<string>} 新的 access token
 */
function startRefreshAttempt() {
  const epoch = getSessionEpoch();
  const sid = readSid();
  // 刷新发起时的 token：用于识别同会话内被其他标签轮换后晚到的旧刷新失败
  const token = readToken();
  let promise;
  promise = (async () => {
    try {
      return await doRefreshToken();
    } catch (refreshError) {
      if (isSessionSupersededError(refreshError)) throw refreshError;
      // 退出/切换会话（epoch 或 sid 变化），或同会话 token 已被其他标签轮换
      // （epoch/sid 不变但 token 已变化）：旧刷新失败按 SESSION_SUPERSEDED 丢弃，不清理、不提示
      if (getSessionEpoch() !== epoch || readSid() !== sid || readToken() !== token) {
        const supersededError = createSessionSupersededError("会话已变更，忽略过期的刷新失败");
        if (refreshError && typeof refreshError === "object" && refreshError.requestId) {
          supersededError.requestId = refreshError.requestId;
        }
        throw supersededError;
      }
      logRequestError(refreshError, "refresh failed");
      clearSession({ source: "refresh-failed" });
      promptRelogin("登录已失效，请重新登录");
      throw refreshError;
    }
  })().finally(() => {
    if (refreshPromise === promise) {
      refreshPromise = null;
      refreshPromiseEpoch = null;
    }
  });
  refreshPromise = promise;
  refreshPromiseEpoch = epoch;
  return promise;
}

/**
 * 处理 HTTP 401：
 * - 会话已退出/切换/其他请求已刷新 → 直接重试一次（仅同会话 token 轮换）或静默丢弃
 * - login/logout/refresh 跳过刷新
 * - 其余 401：并发共享一次刷新；成功后重试原请求一次；失败时在刷新尝试内按会话代际/sid 校验，
 *   并比对发起刷新时的 token（同会话跨标签轮换），过期失败按 SESSION_SUPERSEDED 丢弃，其余统一清理 + 提示重新登录
 * @param {Error} error
 * @returns {Promise<any>}
 */
async function handleUnauthorizedError(error) {
  const originalRequest = error.config || {};
  const requestUrl = originalRequest.url || "";
  const sentToken = originalRequest._authToken || extractBearerToken(originalRequest.headers);
  const sentSid = originalRequest._authSid;
  const currentToken = readToken();
  const currentSid = readSid();
  const requestEpoch = originalRequest._sessionEpoch;
  const sessionChanged = requestEpoch !== undefined && requestEpoch !== getSessionEpoch();
  const sidChanged = sentSid !== undefined && currentSid !== sentSid;
  const tokenChanged = !!currentToken && currentToken !== (sentToken || "");

  // 1) 会话已退出/切换（sid 变化，或会话已清空）：晚到的 401 不刷新、不提示、不恢复旧会话
  if (sidChanged || (sessionChanged && !tokenChanged)) {
    const supersededError = createSessionSupersededError("会话已变更，忽略过期的 401");
    supersededError.requestId = resolveRequestId(error, { generateFallback: false });
    return Promise.reject(supersededError);
  }

  // 2) 跳过自动刷新的接口（优先于 token 变化重试，登录/退出/刷新接口不能自动重放）
  if (shouldSkipRefresh(requestUrl)) {
    if (isLoginRequest(requestUrl)) {
      message.error(error.response?.data?.message || "登录失败");
      return Promise.reject(error);
    }
    if (isLogoutRequest(requestUrl)) {
      clearSession({ source: "logout-unauthorized" });
      return Promise.reject(error);
    }
    // /auth/refresh 经 service 调用时：按刷新失败清理并提示
    clearSession({ source: "refresh-unauthorized" });
    promptRelogin("登录已失效，请重新登录");
    return Promise.reject(error);
  }

  // 3) 同一会话内 token 已被其他请求/标签页刷新：直接用当前 token 重试一次，避免重复刷新
  if (tokenChanged && !originalRequest._retry) {
    originalRequest._retry = true;
    originalRequest.headers = originalRequest.headers || {};
    originalRequest.headers.Authorization = `Bearer ${currentToken}`;
    return service(originalRequest);
  }

  // 4) 已重试过仍 401：不再刷新，清理并提示（防止无限重试）
  if (originalRequest._retry) {
    clearSession({ source: "unauthorized" });
    promptRelogin("登录状态已过期，请重新登录");
    return Promise.reject(error);
  }

  // 5) 正常刷新：多个并发 401 共享同一个 refreshPromise；
  //    失败时的会话校验、清理与重登提示统一在 startRefreshAttempt 内处理
  originalRequest._retry = true;
  const currentEpoch = getSessionEpoch();
  // 仅复用同一会话代际的刷新；退出/重新登录后不复用旧会话的在途刷新 promise
  if (!refreshPromise || refreshPromiseEpoch !== currentEpoch) {
    startRefreshAttempt();
  }
  const newToken = await refreshPromise;
  originalRequest.headers = originalRequest.headers || {};
  originalRequest.headers.Authorization = `Bearer ${newToken}`;
  return service(originalRequest);
}

/**
 * 判断请求发起时的会话身份是否已变化（旧身份请求）
 * - 请求拦截器在发起请求时记录 `_authToken`、`_authSid` 与 `_sessionEpoch`
 * - `_sessionEpoch` 缺失（未经过请求拦截器记录的 config）时不做旧身份判断，避免误抑制同身份错误提示
 * - 与 401 路径 `handleUnauthorizedError` 的会话变更判定对齐：
 *   `sidChanged || (epochChanged && !tokenChanged)`；
 *   同会话跨标签 token 轮换会使 `syncSessionFromStorage` 递增 epoch，但 sid 未变且发起时 token 已变化，
 *   不属于旧身份（token 轮换不算切换账号）；退出/切换账号（sid 变化，或 epoch 变化且 token 未变）才视为旧身份
 * @param {Object|undefined} config 发起请求的 axios config
 * @returns {boolean}
 */
function isRequestIdentityStale(config) {
  if (!config || config._sessionEpoch === undefined) return false;
  const sentToken = config._authToken || extractBearerToken(config.headers);
  const currentToken = readToken();
  const epochChanged = config._sessionEpoch !== getSessionEpoch();
  const sidChanged = config._authSid !== undefined && readSid() !== config._authSid;
  const tokenChanged = !!currentToken && currentToken !== (sentToken || "");
  return sidChanged || (epochChanged && !tokenChanged);
}

// 刷新实例也携带 X-Request-Id（/auth/refresh 是独立 HTTP 请求，拥有自己的请求 ID）
refreshClient.interceptors.request.use(
  (config) => {
    ensureRequestId(config);
    return config;
  },
  (error) => {
    logRequestError(error, "refresh request interceptor");
    return Promise.reject(error);
  },
);

// -------------------------- 请求拦截器：添加token、处理请求前逻辑 --------------------------
service.interceptors.request.use(
  async (config) => {
    // 1. 从统一会话模块读取 token（旧 key 自动迁移）
    const token = readToken();
    config.headers = config.headers || {};
    // 请求 ID：每个逻辑请求生成/携带合法 X-Request-Id；重试沿用 config._requestId
    ensureRequestId(config);
    // 记录本次请求使用的凭证与会话代际，供 401 时判断退出/切换/其他刷新竞态
    config._authToken = token;
    config._authSid = readSid();
    config._sessionEpoch = getSessionEpoch();
    if (config.isSessionCurrent && !config.isSessionCurrent(token)) {
      throw createSessionSupersededError();
    }
    // 2. 自动添加Authorization请求头
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    // 3. GET请求防止缓存
    if (config.method === "get" && config.params) {
      config.params = {
        ...config.params,
        _t: config.params?._t || Date.now(),
      };
      // config.params._t = new Date().getTime()
    }
    if (import.meta.env.VITE_DELAY_REQUEST === "true") {
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    return config;
  },
  (error) => {
    // 请求错误前置处理
    logRequestError(error, "request interceptor");
    return Promise.reject(error);
  },
);

// -------------------------- 响应拦截器：统一处理返回结果、错误码 --------------------------
service.interceptors.response.use(
  (response) => {
    const requestId = resolveRequestId(response);
    response.requestId = requestId;
    // 处理文件流（blob）响应 - 直接返回
    if (response.data instanceof Blob) {
      return response.data;
    }

    const res = response.data;
    // 1. 接口返回成功（code=200）
    if (res && res.code === 200) {
      attachRequestId(res, requestId);
      return res; // 直接返回数据，业务层无需再取data
    } else {
      // 2. HTTP 200 但业务 code !== 200：业务错误（含 code=401）仅提示并 reject，不触发刷新/清理
      logRequestError(
        { config: response.config, response, message: res?.message },
        "business",
      );
      attachRequestId(res, requestId);
      // 保持既有错误契约：登录/业务错误 toast 文案不变（requestId 记录在控制台日志与 res.requestId）
      // 旧身份请求晚到的业务错误：跳过通用提示，仍 reject 原 res 并保留日志/requestId，由页面层身份校验静默
      if (!response.config?.handleErrorLocally && !isRequestIdentityStale(response.config)) {
        message.error(res?.message || "请求失败");
      }
      return Promise.reject(res);
    }
  },
  async (error) => {
    if (isSessionSupersededError(error)) return Promise.reject(error);
    // 3. HTTP状态码错误处理
    if (error?.config?.handleErrorLocally && axios.isCancel(error)) return Promise.reject(error);
    const requestId = resolveRequestId(error);
    if (error && typeof error === "object") {
      error.requestId = requestId;
    }
    const responseData = error.response?.data;
    const backendMessage = responseData?.message;
    if (backendMessage) {
      error.message = backendMessage;
    }
    logRequestError(error, "response");
    const status = error.response?.status;
    if (status === 401) {
      return handleUnauthorizedError(error);
    }
    // 旧身份请求晚到的非 401 错误（HTTP 错误/网络错误）：跳过通用提示，仍保留脱敏日志、
    // requestId 与原 error reject，由页面层既有发起身份校验静默；同身份保持既有提示
    if (!error?.config?.handleErrorLocally && !isRequestIdentityStale(error?.config)) {
      switch (status) {
        case 403:
          message.error(appendRequestId(backendMessage || "没有权限执行该操作", requestId));
          break;
        case 404:
          message.error(appendRequestId(backendMessage || "请求的资源不存在", requestId));
          break;
        case 400:
          message.error(appendRequestId(backendMessage || "参数错误", requestId));
          break;
        case 500:
          message.error(
            appendRequestId(backendMessage || "服务器内部错误，请稍后重试", requestId),
          );
          break;
        default:
          message.error(
            appendRequestId(backendMessage || error.message || "请求出错，请稍后重试", requestId),
          );
      }
    }
    return Promise.reject(error);
  },
);

/**
 * 仅用于测试：重置模块级刷新/提示状态与 router 引用
 */
export function __resetRequestStateForTests() {
  refreshPromise = null;
  refreshPromiseEpoch = null;
  reloginPromptVisible = false;
  router = null;
}

export { shouldSkipRefresh };

export default service;
