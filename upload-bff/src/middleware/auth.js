
import jwt from "jsonwebtoken";
import { config } from "../config/index.js";
import { unauthorized } from "../utils/http-error.js";

/**
 * 提取 Authorization 头部信息，并将其解析为 scheme 和 token，存储在 req.auth 对象中，供后续中间件使用。
 * @param {Request} req
 * @param {Response} _res
 * @param {Function} next
 */
export function authMiddleware(req, _res, next) {
  const authorization = req.get("authorization") || "";
  const [scheme = "", token = ""] = authorization.trim().split(/\s+/, 2);

  req.auth = {
    present: Boolean(authorization),
    scheme,
    token,
    raw: authorization,
  };

  if (config.authMode === "off") { // 调试：如果认证模式被设置为 "off"，则跳过认证逻辑，直接调用
    next();// 告诉 Express 继续执行下一个中间件
    return;// 退出函数
  }

  // 如果 Authorization 头部不存在，或者 scheme 不是 "Bearer"，或者 token 为空，则返回 401 错误
  if (!authorization || scheme.toLowerCase() !== "bearer" || !token) {
    next(unauthorized("Authorization bearer token is required", [
      { code: "AUTH_TOKEN_REQUIRED" },
    ]));
    return;
  }

  // 如果没有配置 JWT 密钥，说明不需要验证 token 的有效性，直接调用 next() 继续处理请求
  if (!config.jwtSecret) {
    next();
    return;
  }

  try {
    // 验证 JWT token 的有效性，如果验证成功，
    // jwt.verify 会返回解码后的 payload，
    // 我们将其存储在 req.user 中，供后续中间件和路由处理函数使用
    req.user = jwt.verify(token, config.jwtSecret);
    next();
  } catch (error) {
    next(unauthorized("Invalid authorization token", [
      { code: "AUTH_TOKEN_INVALID", message: error?.message || "JWT verification failed" },
    ]));
  }
}
