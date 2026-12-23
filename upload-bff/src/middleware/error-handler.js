/**
 * 错误处理模块，包含 404 路由未找到处理器和全局错误处理中间件
 * @param {Request} req
 * @param {Response} res
 */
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
 * @param {Function} _next - 这个参数是必须的，即使我们不使用它，也需要保留它的位置，以便 Express 能正确识别这是一个错误处理中间件
 */
export function errorHandler(error, req, res, _next) {
  void _next;
  const isMulterSizeError = error?.code === "LIMIT_FILE_SIZE";
  const statusCode = isMulterSizeError
    ? 413
    : Number.isInteger(error?.statusCode) ? error.statusCode : 500;
  const message = error?.message || "Internal server error";

  if (statusCode >= 500) {
    console.error(`[upload-bff] request failed reqId=${req.requestId}`, error);
  }

  res.status(statusCode).json({
    status: "error",
    message,
    details: isMulterSizeError
      ? [{ code: "UPLOAD_FILE_TOO_LARGE", field: error?.field }]
      : Array.isArray(error?.details) ? error.details : [],
    requestId: req.requestId,
  });
}
