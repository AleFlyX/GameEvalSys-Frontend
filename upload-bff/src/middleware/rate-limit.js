import { rateLimit } from "express-rate-limit";
import { config } from "../config/index.js";

/**
 * 上传速率限制中间件，使用 express-rate-limit 实现，根据配置项控制每个 IP 在指定时间窗口内的最大请求次数，
 * 超过限制时返回 429 错误，并在响应中提供详细的错误信息，包括限制窗口和最大请求数，帮助客户端了解被限制的原因和何时可以恢复请求
 */
export const uploadRateLimit = rateLimit({
  windowMs: config.rateLimitWindowMs,
  limit: config.rateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: (req) => ({
    status: "error",
    message: "Too many upload requests",
    details: [
      {
        code: "UPLOAD_RATE_LIMITED",
        windowMs: config.rateLimitWindowMs,
        limit: config.rateLimitMax,
      },
    ],
    requestId: req.requestId,
  }),
});
