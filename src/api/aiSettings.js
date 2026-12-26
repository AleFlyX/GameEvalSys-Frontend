import service from "@/utils/request";

/**
 * 超级管理员 AI 配置 API
 * 所有路径均基于 /api/v1 基础路径。
 *
 * - handleErrorLocally: true 表示由页面自行展示错误（不触发全局 message.error），
 *   但 HTTP 401 的刷新/重登逻辑仍由请求拦截器统一处理。
 * - 页面层不得记录请求体（可能包含 API Key）；服务端也不会在 GET/PUT 响应中回显 Key。
 */
const AI_SETTINGS_PATH = "/admin/ai-settings";

const localRequestConfig = (signal) => ({
  signal,
  handleErrorLocally: true,
});

/**
 * 获取当前 AI 配置（只读视图，含运行就绪状态；不含 API Key）。
 * @param {AbortSignal} [signal]
 * @returns {Promise<{code:number, message:string, data:Object}>}
 */
export function getAiSettings(signal) {
  return service.get(AI_SETTINGS_PATH, {
    ...localRequestConfig(signal),
    params: {},
  });
}

/**
 * 保存 AI 配置。payload 由 buildAiSettingsPayload 生成；apiKey 留空时不会发送。
 * @param {Object} payload
 * @param {AbortSignal} [signal]
 * @returns {Promise<{code:number, message:string, data:Object}>}
 */
export function updateAiSettings(payload, signal) {
  return service.put(AI_SETTINGS_PATH, payload, localRequestConfig(signal));
}

export default {
  getAiSettings,
  updateAiSettings,
};
