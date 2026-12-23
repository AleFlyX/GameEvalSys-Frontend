/**
 * 简单的日志工具，统一日志前缀和格式
 * @param {string} message
 * @param {Object} context
 */
export function logInfo(message, context = {}) {
  console.log(`[upload-bff] ${message}`, context);
}

/**
 * 记录错误日志
 * @param {string} message
 * @param {Object} context
 */
export function logError(message, context = {}) {
  console.error(`[upload-bff] ${message}`, context);
}
