import { Router } from "express";
import multer from "multer";
import { config } from "../config/index.js";
import {
  getChunkStats,
  listUploadedChunks,
  mergeChunks,
  saveChunk,
  saveDirectFile,
} from "../services/chunk-manager.js";
import { notifyBackendUpload } from "../services/backend-notifier.js";
import {
  validateChunkHash,
  validateChunkIndex,
  validateExtension,
  validateFileHash,
  validateMagicNumber,
  validateSize,
} from "../services/file-validator.js";
import { badRequest } from "../utils/http-error.js";
import { hashBuffer } from "../utils/hash.js";

export const uploadRouter = Router();

/**
 * 文件上传路由模块，提供了分块上传和直接上传两种方式，以及一个检查接口用于查询文件的上传状态
 * - /check 接口允许客户端查询一个文件（通过 fileHash 标识）的上传状态，包括已经上传的分块索引和缺失的分块索引，帮助客户端实现断点续传功能
 * - /chunk 接口处理分块上传，接收一个分块文件和相关元数据（如 fileHash、projectId、index、totalChunks 等），验证分块的合法性后保存，并返回当前已上传的分块信息
 * - /direct 接口处理直接上传，接收一个完整的文件和相关元数据，验证文件的合法性后保存，并在成功后通知后端服务进行后续处理
 * - /merge 接口处理分块合并，接收一个文件标识和总分块数，验证所有分块都已上传后进行合并，并在成功后通知后端服务进行后续处理
 */

// 使用 multer 中间件处理 multipart/form-data 请求，配置内存存储和文件大小限制
const chunkUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.chunkSize,
    files: 1,
  },
});

// 直接上传的 multer 实例，允许上传更大的文件，限制为 directUploadLimit 配置项指定的大小
const directUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.directUploadLimit,
    files: 1,
  },
});

/**
 * 验证上传文件的必要性
 * @param {Object} file - 上传的文件对象
 * @param {string} field - 文件字段名
 * @throws {Error} 如果文件不存在或为空
 */
function requireFile(file, field) {
  if (!file?.buffer?.length) {
    throw badRequest("Upload file is required", [
      { code: "UPLOAD_FILE_REQUIRED", field },
    ]);
  }
  return file;
}

/**
 * 验证项目 ID 的必要性
 * @param {string} projectId - 项目 ID
 * @returns {string} 验证后的项目 ID
 * @throws {Error} 如果项目 ID 不存在或为空
 */
function requireProjectId(projectId) {
  const value = String(projectId || "").trim();
  if (!value) {
    throw badRequest("projectId is required", [
      { code: "PROJECT_ID_REQUIRED", field: "projectId" },
    ]);
  }
  return value;
}

/**
 * 解析总分块数
 * @param {string} value - 总分块数的字符串表示
 * @param {Object} param1 - 配置选项
 * @param {boolean} param1.optional - 是否为可选
 * @returns {number|null} 解析后的总分块数，如果 optional 为 true 且值缺失则返回 null
 * @throws {Error} 如果值无效或不符合要求
 */
function parseTotalChunks(value, { optional = false } = {}) {
  if ((value === undefined || value === null || value === "") && optional) {
    return null;
  }

  const totalChunks = Number.parseInt(value, 10);
  if (!Number.isInteger(totalChunks) || totalChunks <= 0) {
    throw badRequest("Invalid totalChunks", [
      { code: "INVALID_TOTAL_CHUNKS", field: "totalChunks" },
    ]);
  }
  return totalChunks;
}

/**
 * 获取用户 ID
 * @param {Object} req - Express 请求对象
 * @returns {string|undefined} 用户 ID，如果无法获取则返回 undefined
 */
function getUserId(req) {
  if (!req.user || typeof req.user !== "object") {
    return undefined;
  }

  return req.user.userId || req.user.id || req.user.sub;
}

async function sendBackendCallback(req, payload) {
  await notifyBackendUpload(payload, {
    authorization: req.auth?.raw || "",
    requestId: req.requestId,
  });
}

/**
 * /check 接口允许客户端查询一个文件（通过 fileHash 标识）的上传状态，包括已经上传的分块索引和缺失的分块索引，帮助客户端实现断点续传功能
 * @route GET /check
 * @query {string} fileHash - 文件的哈希值，用于唯一标识文件
 * @query {number} [totalChunks] - 可选的总分块数，如果提供则可以计算缺失的分块索引
 * @returns {Object} 包含 fileHash、uploadedChunks（已上传的分块索引数组）和 missingChunks（缺失的分块索引数组）的 JSON 响应
 * @throws {Error} 如果 fileHash 无效或 totalChunks 无效（如果提供）
 */
uploadRouter.get("/check", async (req, res) => {
  const fileHash = validateFileHash(req.query.fileHash);
  const totalChunks = parseTotalChunks(req.query.totalChunks, { optional: true });
  const { uploadedChunks, missingChunks } = await getChunkStats(fileHash, totalChunks);

  res.status(200).json({
    fileHash,
    uploadedChunks,
    missingChunks,
  });
});

/**
 * /chunk 接口处理分块上传，接收一个分块文件和相关元数据（如 fileHash、projectId、index、totalChunks 等），验证分块的合法性后保存，并返回当前已上传的分块信息
 * @route POST /chunk
 * @body {file} chunk - 分块文件，使用 multipart/form-data 上传
 * @body {string} fileHash - 文件的哈希值，用于唯一标识文件
 * @body {string} projectId - 项目 ID，标识文件所属项目
 * @body {number} index - 当前分块的索引，从 0 开始
 * @body {number} totalChunks - 总分块数
 * @body {string} fileName - 原始文件名，用于验证扩展名和魔数
 * @body {string} fileType - 文件 MIME 类型，用于验证扩展名和魔数
 * @body {string} chunkHash - 分块的哈希值，用于验证分块内容的完整性
 * @returns {Object} 包含 fileHash、fileName、fileType、projectId、uploadedChunks（已上传的分块索引数组）和 totalChunks 的 JSON 响应
 * @throws {Error} 如果文件或元数据无效，或者分块验证失败
 */
uploadRouter.post("/chunk", chunkUpload.single("chunk"), async (req, res) => {
  const file = requireFile(req.file, "chunk");
  const fileHash = validateFileHash(req.body.fileHash);
  const projectId = requireProjectId(req.body.projectId);
  const { index, totalChunks } = validateChunkIndex(req.body.index, req.body.totalChunks);
  const { fileType, fileName, ext } = validateExtension(req.body.fileName, req.body.fileType);

  validateSize(file.size, config.chunkSize, "chunk");
  validateChunkHash(file.buffer, req.body.chunkHash);

  if (index === 0) {
    await validateMagicNumber(file.buffer, ext);
  }

  await saveChunk({ fileHash, index, buffer: file.buffer });
  const uploadedChunks = await listUploadedChunks(fileHash);

  res.status(200).json({
    fileHash,
    fileName,
    fileType,
    projectId,
    uploadedChunks,
    totalChunks,
  });
});

/**
 * /direct 接口处理直接上传，接收一个完整的文件和相关元数据，验证文件的合法性后保存，并在成功后通知后端服务进行后续处理
 * @route POST /direct
 * @body {file} file - 完整的文件，使用 multipart/form-data 上传
 * @body {string} fileHash - 文件的哈希值，用于唯一标识文件，如果未提供则会根据文件内容计算
 * @body {string} projectId - 项目 ID，标识文件所属项目
 * @body {string} fileName - 原始文件名，用于验证扩展名和魔数
 * @body {string} fileType - 文件 MIME 类型，用于验证扩展名和魔数
 * @returns {Object} 包含 fileId、fileName、originalFileName、filePath、size、fileHash、fileType 和 projectId 的 JSON 响应
 * @throws {Error} 如果文件或元数据无效，或者文件验证失败
 */
uploadRouter.post("/direct", directUpload.single("file"), async (req, res) => {
  const file = requireFile(req.file, "file");
  const projectId = requireProjectId(req.body.projectId);
  const {
    fileType,
    fileName: originalFileName,
    ext,
  } = validateExtension(req.body.fileName || file.originalname, req.body.fileType);
  const fileHash = req.body.fileHash
    ? validateFileHash(req.body.fileHash)
    : hashBuffer(file.buffer, "sha256");

  validateSize(file.size, config.directUploadLimit, "file");
  validateSize(file.size, config.maxFileSize, "file");
  await validateMagicNumber(file.buffer, ext);

  const stored = await saveDirectFile({ originalFileName, buffer: file.buffer });
  const fileId = stored.fileName.replace(/\.[^.]+$/, "");
  const response = {
    fileId,
    fileName: stored.fileName,
    originalFileName,
    filePath: stored.filePath,
    size: stored.size,
    fileHash,
    fileType,
    projectId,
  };

  await sendBackendCallback(req, {
    ...response,
    userId: getUserId(req),
  });

  res.status(200).json(response);
});

/**
 * /merge 接口处理分块合并，接收一个文件标识和总分块数，验证所有分块都已上传后进行合并，并在成功后通知后端服务进行后续处理
 * @route POST /merge
 * @body {string} fileHash - 文件的哈希值，用于唯一标识文件
 * @body {string} projectId - 项目 ID，标识文件所属项目
 * @body {number} totalChunks - 总分块数
 * @body {string} fileName - 原始文件名，用于验证扩展名和魔数
 * @body {string} fileType - 文件 MIME 类型，用于验证扩展名和魔数
 * @returns {Object} 包含 fileId、fileName、originalFileName、filePath、size、fileHash、fileType 和 projectId 的 JSON 响应
 * @throws {Error} 如果文件或元数据无效，或者分块合并失败
 */
uploadRouter.post("/merge", async (req, res) => {
  const fileHash = validateFileHash(req.body.fileHash);
  const projectId = requireProjectId(req.body.projectId);
  const totalChunks = parseTotalChunks(req.body.totalChunks);
  const { fileType, fileName } = validateExtension(req.body.fileName, req.body.fileType);

  const stored = await mergeChunks({
    fileHash,
    originalFileName: fileName,
    totalChunks,
  });

  validateSize(stored.size, config.maxFileSize, "file");

  const fileId = stored.fileName.replace(/\.[^.]+$/, "");
  const response = {
    fileId,
    fileName: stored.fileName,
    originalFileName: fileName,
    filePath: stored.filePath,
    size: stored.size,
    fileHash,
    fileType,
    projectId,
  };

  await sendBackendCallback(req, {
    ...response,
    userId: getUserId(req),
  });

  res.status(200).json(response);
});
