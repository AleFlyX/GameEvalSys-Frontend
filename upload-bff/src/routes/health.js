import { Router } from "express";
import { config } from "../config/index.js";
import { checkPathWritable } from "../utils/fs.js";

export const healthRouter = Router();
/**
 * 健康检查路由，提供 /health 和 /readyz 两个接口，
 * /health 用于简单的存活检查，返回服务状态和当前时间，
 * /readyz 用于就绪检查，验证关键依赖（如文件系统权限和必要配置）是否满足，
 * 如果检查失败则返回 503 错误，并提供详细的错误信息
 */
healthRouter.get("/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    service: config.serviceName,
    time: new Date().toISOString(),
  });
});

/**
 * /readyz 接口实现了更全面的就绪检查，验证了上传目录和临时目录的可写权限，
 * 以及 JAVA_BACKEND_URL 配置项的存在，如果任何检查失败，都会返回 503 错误，并在响应中包含详细的错误信息，帮助诊断问题
 */
healthRouter.get("/readyz", async (req, res) => {
  const checks = await Promise.all([
    checkPathWritable(config.uploadDir, "UPLOAD_DIR"),
    checkPathWritable(config.tempDir, "TEMP_DIR"),
  ]);

  const details = [];

  for (const check of checks) {
    if (!check.ok) {
      details.push({
        code: check.code,
        field: check.field,
        path: check.path,
        message: check.message,
      });
    }
  }

  if (!config.javaBackendUrl) {
    details.push({
      code: "MISSING_CONFIG",
      field: "JAVA_BACKEND_URL",
      message: "JAVA_BACKEND_URL is required for readiness",
    });
  }

  if (details.length > 0) {
    res.status(503).json({
      status: "error",
      message: "Service is not ready",
      details,
      requestId: req.requestId,
    });
    return;
  }

  res.status(200).json({
    status: "ok",
    service: config.serviceName,
    time: new Date().toISOString(), // 返回当前时间，帮助监控系统判断服务是否响应及时
    details: [
      { field: "UPLOAD_DIR", path: config.uploadDir, ok: true },
      { field: "TEMP_DIR", path: config.tempDir, ok: true },
      { field: "JAVA_BACKEND_URL", value: config.javaBackendUrl, ok: true },
    ],
  });
});
