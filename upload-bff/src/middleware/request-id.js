import { randomUUID } from "node:crypto";

/**
 * 请求 ID 中间件，为每个请求生成唯一的 ID，
 * 并将其存储在 req.requestId 中，同时在响应头中设置 X-Request-Id。
 * @param {Request} req
 * @param {Response} res
 * @param {Function} next
 */
export function requestIdMiddleware(req, res, next) {
  const requestId = req.get("x-request-id") || randomUUID();

  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);

  next();
}
