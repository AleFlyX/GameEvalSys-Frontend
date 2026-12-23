/**
 * 创建 HTTP 错误
 * @param {number} statusCode
 * @param {string} message
 * @param {Array} details
 * @returns {Error}
 */
export function createHttpError(statusCode, message, details = []) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.details = details;
  return error;
}

/**
 * 创建 400 Bad Request 错误
 * @param {string} message
 * @param {Array} details
 * @returns {Error}
 */
export function badRequest(message, details = []) {
  return createHttpError(400, message, details);
}

/**
 * 创建 401 Unauthorized 错误
 * @param {string} message
 * @param {Array} details
 * @returns {Error}
 */
export function unauthorized(message = "Unauthorized", details = []) {
  return createHttpError(401, message, details);
}

/**
 * 创建 413 Payload Too Large 错误
 * @param {string} message
 * @param {Array} details
 * @returns {Error}
 */
export function payloadTooLarge(message = "Payload too large", details = []) {
  return createHttpError(413, message, details);
}
