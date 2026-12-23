/**
 * 实验性 Page Agent 配置解析（G07 / Issue #25）
 *
 * 默认关闭：只有 `VITE_ENABLE_PAGE_AGENT === "true"` 且配置了合法的
 * `VITE_PAGE_AGENT_BASE_URL` 时才可用。源码不内置任何外部端点或密钥，
 * 关闭时不加载 page-agent、不渲染入口、不发起外部请求。
 */
export const PAGE_AGENT_ENV_KEYS = Object.freeze({
  ENABLED: "VITE_ENABLE_PAGE_AGENT",
  BASE_URL: "VITE_PAGE_AGENT_BASE_URL",
  API_KEY: "VITE_PAGE_AGENT_API_KEY",
  MODEL: "VITE_PAGE_AGENT_MODEL",
});

export const DEFAULT_PAGE_AGENT_MODEL = "qwen3.5-plus";

const readEnv = (env) => (env && typeof env === "object" ? env : {});

const normalizeText = (value) => (typeof value === "string" ? value.trim() : "");

const isHttpUrl = (value) => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
};

/**
 * 仅当显式配置为字符串 "true" 时视为开启；"1"、"TRUE"、未设置等一律关闭
 * @param {Record<string, *>} [env]
 * @returns {boolean}
 */
export function isPageAgentEnabled(env = import.meta.env) {
  return readEnv(env)[PAGE_AGENT_ENV_KEYS.ENABLED] === "true";
}

/**
 * 解析 Page Agent 运行配置
 * @param {Record<string, *>} [env]
 * @returns {{enabled: boolean, reason: 'disabled'|'missing-base-url'|'invalid-base-url'|'enabled', baseURL: string, apiKey: string, model: string}}
 */
export function resolvePageAgentConfig(env = import.meta.env) {
  const source = readEnv(env);
  const baseConfig = {
    enabled: false,
    reason: "disabled",
    baseURL: "",
    apiKey: "",
    model: DEFAULT_PAGE_AGENT_MODEL,
  };

  if (!isPageAgentEnabled(source)) {
    return baseConfig;
  }

  const baseURL = normalizeText(source[PAGE_AGENT_ENV_KEYS.BASE_URL]);
  if (!baseURL) {
    return { ...baseConfig, reason: "missing-base-url" };
  }
  if (!isHttpUrl(baseURL)) {
    return { ...baseConfig, reason: "invalid-base-url" };
  }

  return {
    enabled: true,
    reason: "enabled",
    baseURL,
    apiKey: normalizeText(source[PAGE_AGENT_ENV_KEYS.API_KEY]),
    model: normalizeText(source[PAGE_AGENT_ENV_KEYS.MODEL]) || DEFAULT_PAGE_AGENT_MODEL,
  };
}

/**
 * Page Agent 是否可用（开关开启且端点配置合法）
 * @param {Record<string, *>} [env]
 * @returns {boolean}
 */
export function isPageAgentAvailable(env = import.meta.env) {
  return resolvePageAgentConfig(env).enabled;
}

/**
 * 管理端入口/测试路由是否可见：仅管理员且 Page Agent 可用时展示
 * @param {{isAdmin?: boolean, env?: Record<string, *>}} [options]
 * @returns {boolean}
 */
export function canShowPageAgentEntry(options = {}) {
  const { isAdmin = false, env } = options || {};
  return !!isAdmin && isPageAgentAvailable(env);
}
