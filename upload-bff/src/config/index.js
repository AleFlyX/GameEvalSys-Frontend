import dotenv from "dotenv";
import { readStorageConfig } from "./storage.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
/**
 * 配置文件，读取环境变量并提供应用所需的配置信息
 */

dotenv.config();// 读取 .env 文件中的环境变量

const currentDir = path.dirname(fileURLToPath(import.meta.url));// 获取当前文件所在绝对目录
const projectRoot = path.resolve(currentDir, "../..");// 获取项目根目录绝对路径

const toInteger = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/**
 * 将值转换为认证模式
 * @param {string} value
 * @returns {string} - 返回 "off" 或 "required"，默认为 "required"
 */
const toAuthMode = (value) => {
  const normalized = String(value || "required").trim().toLowerCase();
  return ["off", "required"].includes(normalized) ? normalized : "required";
};

/**
 * 从项目根目录解析路径
 * @param {string} value
 * @param {string} fallback
 * @returns {string}
 */
const resolveFromRoot = (value, fallback) => {
  const target = value || fallback;
  return path.resolve(projectRoot, target);
};

/**
 * 应用配置对象，包含服务名称、项目根目录、环境、端口号、后端 URL、上传目录、临时目录、回调超时时间、请求体大小限制和日志格式等信息
 * @type {object}
 * @property {string} serviceName - 服务名称
 * @property {string} projectRoot - 项目根目录绝对路径
 * @property {string} env - 当前环境（development、production 等）
 * @property {number} port - 服务器监听端口号
 * @property {string} javaBackendUrl - Java 后端服务的 URL
 * @property {string} uploadDir - 文件上传目录绝对路径
 * @property {string} tempDir - 临时文件目录绝对路径
 * @property {number} callbackTimeoutMs - 回调函数超时时间（毫秒）
 * @property {string} jsonBodyLimit - JSON 请求体大小限制
 * @property {string} urlEncodedBodyLimit - URL-encoded 请求体大小限制
 * @property {string} logFormat - morgan 日志格式字符串
 */
export const config = {
  storage: readStorageConfig(process.env),
  serviceName: "upload-bff",
  projectRoot,
  env: process.env.NODE_ENV || "development",
  port: toInteger(process.env.PORT, 3001),
  javaBackendUrl: process.env.JAVA_BACKEND_URL || "",
  javaCallbackPath: process.env.JAVA_CALLBACK_PATH || "/submissions/callback",
  uploadDir: resolveFromRoot(process.env.UPLOAD_DIR, "./uploads"),
  tempDir: resolveFromRoot(process.env.TEMP_DIR, "./temp"),
  callbackQueueFile: resolveFromRoot(process.env.CALLBACK_QUEUE_FILE, "./temp/callback-failures.jsonl"),
  maxFileSize: toInteger(process.env.MAX_FILE_SIZE, 524288000),
  directUploadLimit: toInteger(process.env.DIRECT_UPLOAD_LIMIT, 10485760),
  chunkSize: toInteger(process.env.CHUNK_SIZE, 5242880),
  rateLimitWindowMs: toInteger(process.env.RATE_LIMIT_WINDOW_MS, 60000),
  rateLimitMax: toInteger(process.env.RATE_LIMIT_MAX, 60),
  jwtSecret: process.env.JWT_SECRET || "",
  fileReceiptSecret: process.env.FILE_RECEIPT_SECRET || "",
  fileReceiptTtlSeconds: toInteger(process.env.FILE_RECEIPT_TTL_SECONDS, 1800),
  fileReceiptIssuer: process.env.FILE_RECEIPT_ISSUER || "upload-bff",
  fileReceiptAudience: process.env.FILE_RECEIPT_AUDIENCE || "game-evaluate-backend",
  authMode: toAuthMode(process.env.AUTH_MODE),
  corsOrigin: process.env.CORS_ORIGIN || "http://localhost:5173",
  callbackTimeoutMs: toInteger(process.env.CALLBACK_TIMEOUT_MS, 10000),
  jsonBodyLimit: "1mb",
  urlEncodedBodyLimit: "1mb",
  logFormat: ":method :url :status :response-time ms reqId=:request-id",
};
