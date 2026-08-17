import cors from "cors";
import express from "express";
import helmet from "helmet";
import morgan from "morgan";
import { config } from "./config/index.js";
import { authMiddleware } from "./middleware/auth.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { uploadRateLimit } from "./middleware/rate-limit.js";
import { requestIdMiddleware } from "./middleware/request-id.js";
import { healthRouter } from "./routes/health.js";
import { uploadRouter } from "./routes/upload.js";

/**
 * 创建 Express 应用实例
 * @returns {express.Application} Express 应用实例
 */
export function createApp() {
  const app = express();

  app.disable("x-powered-by");// 安全考虑，隐藏 Express 版本信息

  // 定义 morgan 日志格式，包含请求 ID
  morgan.token("request-id", (req) => req.requestId || "-");

  // 使用中间件
  app.use(requestIdMiddleware);// 生成并附加请求 ID
  app.use(helmet());// 设置安全相关的 HTTP 头
  app.use(cors({ origin: config.corsOrigin, credentials: true }));// 启用 CORS，允许跨域请求
  app.use(express.json({ limit: config.jsonBodyLimit })); // 解析 JSON 请求体，限制大小
  app.use(express.urlencoded({ extended: true, limit: config.urlEncodedBodyLimit }));// 解析 URL-encoded 请求体，限制大小
  app.use(
    /**
     * morgan 日志中间件，用于记录 HTTP 请求日志
     * @param {string} config.logFormat - 日志格式
     * @param {object} stream - 日志输出流
     * @param {function} stream.write - 写入日志的函数
     */
    morgan(config.logFormat, {
      stream: {
        write(message) {
          process.stdout.write(message);
        },
      },
    })
  );
  app.use(healthRouter); // 健康检查路由，提供服务状态信息
  app.use("/api/upload", authMiddleware, uploadRateLimit, uploadRouter); // 上传路由，处理文件上传相关请求

  app.use(notFoundHandler);// 404 错误处理器，处理未找到的路由
  app.use(errorHandler);// 全局错误处理器，处理应用中的错误

  return app;// 返回 Express 应用实例
}
