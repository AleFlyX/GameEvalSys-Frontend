export function notFoundHandler(req, res) {
  res.status(404).json({
    status: "error",
    message: "Route not found",
    details: [
      {
        code: "ROUTE_NOT_FOUND",
        path: req.originalUrl,
        method: req.method,
      },
    ],
    requestId: req.requestId,
  });
}
/**
 * 错误处理中间件，捕获所有未处理的错误，并返回统一格式的错误响应，
 * 同时记录服务器错误日志
 * @param {Error} error
 * @param {Request} req
 * @param {Response} res
 * @param {Function} _next
 */
export function errorHandler(error, req, res, _next) {
  const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
  const message = error?.message || "Internal server error";

  if (statusCode >= 500) {
    console.error(`[upload-bff] request failed reqId=${req.requestId}`, error);
  }

  res.status(statusCode).json({
    status: "error",
    message,
    details: Array.isArray(error?.details) ? error.details : [],
    requestId: req.requestId,
  });
}
