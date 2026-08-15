import dotenv from "dotenv";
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
  serviceName: "upload-bff",
  projectRoot,
  env: process.env.NODE_ENV || "development",
  port: toInteger(process.env.PORT, 3001),
  javaBackendUrl: process.env.JAVA_BACKEND_URL || "",
  uploadDir: resolveFromRoot(process.env.UPLOAD_DIR, "./uploads"),
  tempDir: resolveFromRoot(process.env.TEMP_DIR, "./temp"),
  callbackTimeoutMs: toInteger(process.env.CALLBACK_TIMEOUT_MS, 10000),
  jsonBodyLimit: "1mb",
  urlEncodedBodyLimit: "1mb",
  logFormat: ":method :url :status :response-time ms reqId=:request-id",
};
