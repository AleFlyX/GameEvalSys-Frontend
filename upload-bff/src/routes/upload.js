import { Router } from "express";
import multer from "multer";
import { unlink } from "node:fs/promises";
import { config } from "../config/index.js";
import {
  deleteChunks,
  getChunkStats,
  listUploadedChunks,
  mergeChunks,
  saveChunk,
  saveDirectFile,
} from "../services/chunk-manager.js";
import {
  validateChunkHash,
  validateChunkIndex,
  validateExtension,
  validateFileHash,
  validateMagicNumber,
  validateSize,
} from "../services/file-validator.js";
import { hasUsableFileReceipt, issueFileReceipt, requireReceiptSigner } from "../services/file-receipt.js";
import {
  createOrGetManifest,
  deleteManifest,
  getManifestForOwner,
  updateManifest,
} from "../services/upload-manifest.js";
import { badRequest } from "../utils/http-error.js";
import { hashBuffer, hashText } from "../utils/hash.js";

export const uploadRouter = Router();

/**
 * 文件上传路由模块，提供了分块上传和直接上传两种方式，以及一个检查接口用于查询文件的上传状态
 * - /check 接口允许客户端查询一个文件（通过 fileHash 标识）的上传状态，包括已经上传的分块索引和缺失的分块索引，帮助客户端实现断点续传功能
 * - /chunk 接口处理分块上传，接收一个分块文件和相关元数据（如 fileHash、projectId、index、totalChunks 等），验证分块的合法性后保存，并返回当前已上传的分块信息
 * - /direct 接口处理直接上传，接收一个完整的文件和相关元数据，验证文件的合法性后保存并返回文件元数据
 * - /merge 接口处理分块合并，接收一个文件标识和总分块数，验证所有分块都已上传后进行合并并返回文件元数据
 */

// 使用 multer 中间件处理 multipart/form-data 请求，配置内存存储和文件大小限制
const chunkUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    // Multer 的 fileSize 限制是针对单个文件的大小，这里设置为分块大小加上 1MB 的缓冲，以防止分块上传时出现意外的大小限制问题
    fileSize: config.chunkSize + 1024 * 1024,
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

function requirePositiveInteger(value, field) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw badRequest(`Invalid ${field}`, [
      { code: `INVALID_${field.replace(/([A-Z])/g, "_$1").toUpperCase()}`, field },
    ]);
  }
  return parsed;
}

function getUploadOwner(req) {
  const userId = req.user?.userId ?? req.user?.id ?? req.user?.sub ?? null;
  if (userId !== null && userId !== undefined && String(userId).trim()) {
    return { ownerKey: `user:${String(userId)}`, userId: String(userId) };
  }

  if (req.auth?.token) {
    return { ownerKey: `token:${hashText(req.auth.token)}`, userId: null };
  }

  if (config.authMode === "off") {
    return { ownerKey: "auth-off", userId: null };
  }

  throw badRequest("Upload owner is unavailable", [
    { code: "UPLOAD_OWNER_UNAVAILABLE" },
  ]);
}

function requireUploadId(uploadId) {
  const value = String(uploadId || "").trim();
  if (!value) {
    throw badRequest("uploadId is required", [
      { code: "UPLOAD_ID_REQUIRED", field: "uploadId" },
    ]);
  }
  return value;
}

function requireManifestMetadata(manifest, metadata) {
  const mismatches = Object.entries(metadata)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .filter(([field, value]) => String(manifest[field]) !== String(value))
    .map(([field]) => field);

  if (mismatches.length > 0) {
    throw badRequest("Upload session metadata does not match", [
      { code: "UPLOAD_SESSION_METADATA_MISMATCH", fields: mismatches },
    ]);
  }
}

uploadRouter.post("/session", async (req, res) => {
  const fileHash = validateFileHash(req.body.fileHash);
  const projectId = requireProjectId(req.body.projectId);
  const { fileType, fileName } = validateExtension(req.body.fileName, req.body.fileType);
  const fileSize = requirePositiveInteger(req.body.fileSize, "fileSize");
  const chunkSize = requirePositiveInteger(req.body.chunkSize, "chunkSize");
  const totalChunks = parseTotalChunks(req.body.totalChunks);

  validateSize(fileSize, config.maxFileSize, "file");
  if (chunkSize > config.chunkSize || Math.ceil(fileSize / chunkSize) !== totalChunks) {
    throw badRequest("Upload chunk metadata is inconsistent", [
      { code: "INVALID_CHUNK_LAYOUT" },
    ]);
  }

  const manifest = await createOrGetManifest({
    ...getUploadOwner(req),
    projectId,
    fileType,
    fileName,
    fileHash,
    fileSize,
    chunkSize,
    totalChunks,
  });

  const { uploadedChunks, missingChunks } = await getChunkStats(
    manifest.uploadId,
    manifest.totalChunks,
  );

  res.status(201).json({
    uploadId: manifest.uploadId,
    uploadedChunks,
    missingChunks,
    totalChunks: manifest.totalChunks,
  });
});

/**
 * /check 接口允许客户端查询一个文件（通过 fileHash 标识）的上传状态，包括已经上传的分块索引和缺失的分块索引，帮助客户端实现断点续传功能
 * @route GET /check
 * @query {string} fileHash - 文件的哈希值，用于唯一标识文件
 * @query {number} [totalChunks] - 可选的总分块数，如果提供则可以计算缺失的分块索引
 * @returns {Object} 包含 fileHash、uploadedChunks（已上传的分块索引数组）和 missingChunks（缺失的分块索引数组）的 JSON 响应
 * @throws {Error} 如果 fileHash 无效或 totalChunks 无效（如果提供）
 */
uploadRouter.get("/check", async (req, res) => {
  const uploadId = requireUploadId(req.query.uploadId);
  const owner = getUploadOwner(req);
  const manifest = await getManifestForOwner(uploadId, owner.ownerKey);
  const projectId = requireProjectId(req.query.projectId);
  const fileType = String(req.query.fileType || "").trim();
  requireManifestMetadata(manifest, { projectId, fileType });
  const { uploadedChunks, missingChunks } = await getChunkStats(uploadId, manifest.totalChunks);

  res.status(200).json({
    uploadId,
    fileHash: manifest.fileHash,
    uploadedChunks,
    missingChunks,
    totalChunks: manifest.totalChunks,
    state: manifest.state,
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
  const uploadId = requireUploadId(req.body.uploadId);
  const owner = getUploadOwner(req);
  const manifest = await getManifestForOwner(uploadId, owner.ownerKey);
  const fileHash = validateFileHash(req.body.fileHash);
  const projectId = requireProjectId(req.body.projectId);
  const { index, totalChunks } = validateChunkIndex(req.body.index, req.body.totalChunks);
  const { fileType, fileName, ext } = validateExtension(req.body.fileName, req.body.fileType);
  requireManifestMetadata(manifest, {
    fileHash,
    projectId,
    totalChunks,
    fileType,
    fileName,
  });

  if (!["created", "uploading"].includes(manifest.state)) {
    throw badRequest("Upload session cannot accept chunks", [
      { code: "UPLOAD_SESSION_NOT_WRITABLE", state: manifest.state },
    ]);
  }

  const expectedSize = index === totalChunks - 1
    ? manifest.fileSize - manifest.chunkSize * index
    : manifest.chunkSize;
  if (file.size !== expectedSize) {
    throw badRequest("Chunk size does not match upload session", [
      { code: "CHUNK_SIZE_MISMATCH", index, expectedSize, actualSize: file.size },
    ]);
  }
  validateChunkHash(file.buffer, req.body.chunkHash);

  if (index === 0) {
    await validateMagicNumber(file.buffer, ext);
  }

  await saveChunk({
    uploadId,
    index,
    buffer: file.buffer,
    chunkHash: req.body.chunkHash,
  });
  if (manifest.state === "created") {
    await updateManifest(uploadId, owner.ownerKey, { state: "uploading" });
  }
  const uploadedChunks = await listUploadedChunks(uploadId);

  res.status(200).json({
    uploadId,
    fileHash,
    fileName,
    fileType,
    projectId,
    uploadedChunks,
    totalChunks,
  });
});

/**
 * /direct 接口处理直接上传，接收一个完整的文件和相关元数据，验证文件的合法性后保存并返回文件元数据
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
  const claimedFileHash = req.body.fileHash ? validateFileHash(req.body.fileHash) : null;
  const fileHash = hashBuffer(file.buffer, "sha256");

  if (claimedFileHash && claimedFileHash !== fileHash) {
    throw badRequest("File hash does not match uploaded content", [
      {
        code: "FILE_HASH_MISMATCH",
        expectedHash: claimedFileHash,
        actualHash: fileHash,
      },
    ]);
  }

  validateSize(file.size, config.directUploadLimit, "file");
  validateSize(file.size, config.maxFileSize, "file");
  await validateMagicNumber(file.buffer, ext);

  const owner = getUploadOwner(req);
  const manifest = await createOrGetManifest({
    ...owner,
    projectId,
    fileType,
    fileName: originalFileName,
    fileHash,
    fileSize: file.size,
    chunkSize: file.size,
    totalChunks: 1,
  });
  requireReceiptSigner(manifest);
  const stored = await saveDirectFile({ originalFileName, buffer: file.buffer, fileHash });
  const fileId = stored.fileName.replace(/\.[^.]+$/, "");
  const fileResponse = {
    fileId,
    uploadId: manifest.uploadId,
    fileName: stored.fileName,
    originalFileName,
    filePath: stored.filePath,
    size: stored.size,
    fileHash,
    fileType,
    projectId,
  };
  const response = issueFileReceipt(manifest, fileResponse);

  try {
    await updateManifest(manifest.uploadId, owner.ownerKey, {
      state: "merged",
      mergedFile: response,
    });
  } catch (error) {
    await deleteManifest(manifest.uploadId);
    if (stored.absolutePath) await unlink(stored.absolutePath);
    throw error;
  }

  res.status(200).json(response);
});

// 与本机分片会话同生命周期。只串行同一 uploadId 的合并，其他上传互不阻塞。
const pendingMerges = new Map();

/**
 * /merge 接口处理分块合并，接收一个文件标识和总分块数，验证所有分块都已上传后进行合并并返回文件元数据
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
  const uploadId = requireUploadId(req.body.uploadId);
  const owner = getUploadOwner(req);
  const previous = pendingMerges.get(uploadId) ?? Promise.resolve();
  // 前一个请求不论成功或失败，后一个都要重新检查归属、元数据和最新会话状态。
  const merge = () => mergeSession(uploadId, owner, req.body);
  const pending = previous.then(merge, merge);
  pendingMerges.set(uploadId, pending);
  try {
    res.status(200).json(await pending);
  } finally {
    if (pendingMerges.get(uploadId) === pending) pendingMerges.delete(uploadId);
  }
});

async function mergeSession(uploadId, owner, body) {
  const manifest = await getManifestForOwner(uploadId, owner.ownerKey);
  requireManifestMetadata(manifest, {
    fileHash: body.fileHash,
    projectId: body.projectId,
    totalChunks: body.totalChunks,
    fileType: body.fileType,
    fileName: body.fileName,
  });

  if (manifest.state === "merged" && manifest.mergedFile) {
    return manifest.mergedFile;
  }

  if (!["created", "uploading"].includes(manifest.state)) {
    throw badRequest("Upload session cannot be merged", [
      { code: "UPLOAD_SESSION_NOT_MERGEABLE", state: manifest.state },
    ]);
  }

  requireReceiptSigner(manifest);
  validateSize(manifest.fileSize, config.maxFileSize, "file");
  const stored = await mergeChunks({
    uploadId,
    fileHash: manifest.fileHash,
    fileSize: manifest.fileSize,
    originalFileName: manifest.fileName,
    totalChunks: manifest.totalChunks,
  });

  const fileId = stored.fileName.replace(/\.[^.]+$/, "");
  const fileResponse = {
    fileId,
    uploadId,
    fileName: stored.fileName,
    originalFileName: manifest.fileName,
    filePath: stored.filePath,
    size: stored.size,
    fileHash: stored.fileHash,
    fileType: manifest.fileType,
    projectId: manifest.projectId,
  };
  const response = issueFileReceipt(manifest, fileResponse);

  await updateManifest(uploadId, owner.ownerKey, {
    state: "merged",
    mergedFile: response,
  });
  await deleteChunks(uploadId, manifest.totalChunks);
  return response;
}

uploadRouter.post("/receipt", async (req, res) => {
  const uploadId = requireUploadId(req.body.uploadId);
  const owner = getUploadOwner(req);
  const manifest = await getManifestForOwner(uploadId, owner.ownerKey);

  if (manifest.state !== "merged" || !manifest.mergedFile) {
    throw badRequest("Upload session has not been merged", [
      { code: "UPLOAD_SESSION_NOT_MERGED", state: manifest.state },
    ]);
  }

  if (hasUsableFileReceipt(manifest.mergedFile)) {
    res.status(200).json(manifest.mergedFile);
    return;
  }

  const response = issueFileReceipt(manifest, manifest.mergedFile);
  await updateManifest(uploadId, owner.ownerKey, { mergedFile: response });
  res.status(200).json(response);
});
