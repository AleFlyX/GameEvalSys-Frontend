import { Router } from "express";
import { config } from "../config/index.js";
import { checkPathWritable } from "../utils/fs.js";

export const healthRouter = Router();
/**
 * 健康检查路由，提供 /health 和 /readyz 两个接口，
 * /health 用于简单的存活检查，返回服务状态和当前时间，
 * /readyz 用于就绪检查，验证上传所需的文件系统权限是否满足，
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
 * /readyz 接口验证上传目录和临时目录的可写权限。如果检查失败，
 * 返回 503 错误，并在响应中包含详细错误信息。
 */
healthRouter.get("/readyz", async (req, res) => {
  // A write-only S3 account cannot probe the bucket without creating an object.
  const checks = [];
  if (config.storage.mode === "local") {
    checks.push(await checkPathWritable(config.uploadDir, "UPLOAD_DIR"));
  }
  checks.push(await checkPathWritable(config.tempDir, "TEMP_DIR"));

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

  if (!config.fileReceiptSecret || config.fileReceiptSecret.length < 32) {
    details.push({
      code: "FILE_RECEIPT_SECRET_INVALID",
      field: "FILE_RECEIPT_SECRET",
      message: "FILE_RECEIPT_SECRET must contain at least 32 characters",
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
      ...checks,
      { field: "FILE_RECEIPT_SECRET", ok: true },
    ],
  });
});
