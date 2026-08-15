import { Router } from "express";

export const uploadRouter = Router();

/**
 * 占位路由，所有上传相关的接口在 Phase1 都未实现，
 * 返回 501 Not Implemented 错误提示
 */
uploadRouter.use((req, res) => {
  res.status(501).json({
    status: "error",
    message: "Upload endpoints are not implemented in Phase1",
    details: [
      {
        code: "UPLOAD_ENDPOINT_NOT_IMPLEMENTED",
        path: req.originalUrl,
        method: req.method,
      },
    ],
    requestId: req.requestId,
  });
});
