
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

  next();
}
