import path from "node:path";
import { fileTypeFromBuffer } from "file-type";
import { badRequest, payloadTooLarge } from "../utils/http-error.js";
import { hashBuffer } from "../utils/hash.js";

/**
 * 文件校验模块，提供一系列函数用于验证上传文件的合法性，包括但不限于：
 * - 文件类型和扩展名验证
 * - 文件名安全性检查（防止路径穿越等攻击）
 * - 文件大小验证
 * - 分片上传相关的索引和哈希验证
 * - 文件内容的魔数（magic number）验证，确保文件内容与其扩展名一致
 *
 * 这些函数会在校验失败时抛出带有详细错误信息的异常，供上层调用者捕获并返回适当的错误响应。
 */

//文件总类枚举
const FILE_TYPES = {
  project: new Set(["zip", "rar", "7z"]),
  ppt: new Set(["ppt", "pptx", "pdf"]),
};

// 允许的扩展名与其对应的魔术类型映射表
const MAGIC_BY_EXT = {
  zip: ["zip"],
  pptx: ["zip"], // 本质是一个 zip 文件，里面包含了 pptx 的内容
  pdf: ["pdf"],
  rar: ["rar"],
  "7z": ["7z"],
  ppt: ["ppt", "cfb"], //cfb（复合文件格式）是 ppt 的魔术类型
};

/**
 * 标准化文件扩展名
 * @param {string} fileName
 * @returns {string}
 */
function normalizeExt(fileName) {
  const ext = path.extname(String(fileName || "")).replace(".", "").toLowerCase();
  return ext;
}

function hasAsciiControlCharacter(value) {
  return Array.from(String(value || "")).some((character) => character.charCodeAt(0) <= 31);
}

/**
 * 检查文件名是否包含路径遍历攻击
 * @param {string} fileName
 * @returns {boolean}
 */
function hasPathTraversal(fileName) {
  /**
   * 三个检测条件
    条件	正则/方法	拦截目标	攻击示例
    斜杠	/[\\/]/	包含 \ 或 /	../../etc/passwd
    双点	includes("..")	包含 ..	..\\windows\\win.ini
    控制字符	[\u0000-\u001f]	ASCII 0~31 的控制字符	空字节注入 file.pdf%00.exe

   */
  return /[\\/]/.test(fileName) || fileName.includes("..") || hasAsciiControlCharacter(fileName);
}

/**
 * 根据文件签名检测文件类型
 * @param {Buffer} buffer
 * @returns {Object|null}
 */
function detectFromSignature(buffer) {
  // 如果文件内容不足以进行检测，
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
    return null;// 直接返回 null 让 file-type 库来处理（它会有更全面的检测逻辑）
  }

  // 下面是一些常见文件类型的魔数检测，可以覆盖部分 file-type 库未涵盖的类型，或者作为快速检测手段
  // 参考表：
  // PDF: 25 50 44 46 (%PDF)
  // ZIP: 50 4B 03 04 或 50 4B 05 06 或 50 4B 07 08 (PK..)
  // 7z: 37 7A BC AF 27 1C
  // RAR: 52 61 72 21 1A 07 00
  // PPT (CFB): D0 CF 11 E0 A1 B1 1A E1
  if (buffer.subarray(0, 4).equals(Buffer.from([0x25, 0x50, 0x44, 0x46]))) {
    return { ext: "pdf", mime: "application/pdf" };
  }

  if (buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
    || buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    || buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x07, 0x08]))) {
    return { ext: "zip", mime: "application/zip" };
  }

  // 下面的类型虽然也有对应的 file-type 检测，但我们优先使用自定义的魔数检测函数，可以更快地排除不匹配的文件，减少对 file-type 库的调用次数
  if (buffer.length >= 8 && buffer.subarray(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))) {
    return { ext: "7z", mime: "application/x-7z-compressed" };
  }

  if (buffer.length >= 7 && buffer.subarray(0, 7).equals(Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]))) {
    return { ext: "rar", mime: "application/vnd.rar" };
  }

  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
    return { ext: "ppt", mime: "application/vnd.ms-powerpoint" };
  }

  return null;
}

/**
 * 标准化文件类型
 * @param {string} fileType
 * @returns {string} 标准化后的文件类型
 */
export function normalizeFileType(fileType) {
  const normalized = String(fileType || "").trim().toLowerCase();
  if (!FILE_TYPES[normalized]) {
    throw badRequest("Invalid fileType", [
      { code: "INVALID_FILE_TYPE", field: "fileType", allowed: Object.keys(FILE_TYPES) },
    ]);
  }
  return normalized;
}

/**
 * 验证文件名的合法性
 * @param {string} fileName
 * @returns {string} 验证后的文件名
 */
export function validateFileName(fileName) {
  const normalized = path.basename(String(fileName || "").trim());

  if (!normalized || hasPathTraversal(fileName)) {
    throw badRequest("Invalid fileName", [
      { code: "INVALID_FILE_NAME", field: "fileName" },
    ]);
  }

  return normalized;
}

/**
 * 验证文件扩展名是否与文件类型匹配
 * @param {string} fileName
 * @param {string} fileType
 * @returns
 */
export function validateExtension(fileName, fileType) {
  const normalizedType = normalizeFileType(fileType);
  const normalizedName = validateFileName(fileName);
  const ext = normalizeExt(normalizedName);

  if (!FILE_TYPES[normalizedType].has(ext)) {
    throw badRequest("File extension is not allowed", [
      {
        code: "FILE_EXTENSION_NOT_ALLOWED",
        field: "fileName",
        ext,
        fileType: normalizedType,
        allowed: [...FILE_TYPES[normalizedType]],
      },
    ]);
  }

  return { fileType: normalizedType, fileName: normalizedName, ext };
}

/**
 * 验证文件哈希值的合法性
 * @param {string} fileHash - 文件哈希值
 * @returns {string} 验证后的文件哈希值
 * @throws {Error} 如果文件哈希值不存在、为空或不合法
 * @returns
 */
export function validateFileHash(fileHash) {
  const value = String(fileHash || "").trim();
  if (!value || value.length > 4096 || /[\\/]/.test(value) || hasAsciiControlCharacter(value)) {
    throw badRequest("Invalid fileHash", [
      { code: "INVALID_FILE_HASH", field: "fileHash" },
    ]);
  }
  return value;
}

/**
 * 验证分片下标的合法性
 * @param {string} index - 分片下标
 * @param {string} totalChunks - 总分块数
 * @returns {Object} 验证后的分片下标和总分块数
 * @throws {Error} 如果分片下标或总分块数无效
 */
export function validateChunkIndex(index, totalChunks) {
  const parsedIndex = Number.parseInt(index, 10);
  const parsedTotal = Number.parseInt(totalChunks, 10);

  if (!Number.isInteger(parsedIndex) || parsedIndex < 0) {
    throw badRequest("Invalid chunk index", [
      { code: "INVALID_CHUNK_INDEX", field: "index" },
    ]);
  }

  if (!Number.isInteger(parsedTotal) || parsedTotal <= 0) {
    throw badRequest("Invalid totalChunks", [
      { code: "INVALID_TOTAL_CHUNKS", field: "totalChunks" },
    ]);
  }

  if (parsedIndex >= parsedTotal) {
    throw badRequest("Chunk index is out of range", [
      { code: "CHUNK_INDEX_OUT_OF_RANGE", index: parsedIndex, totalChunks: parsedTotal },
    ]);
  }

  return { index: parsedIndex, totalChunks: parsedTotal };
}

/**
 * 验证上传的文件的大小是否符合要求
 * @param {number} size - 上传文件的大小（字节数）
 * @param {number} limit - 允许的最大文件大小（字节数）
 * @param {string} field - 文件字段名，默认值为 "file"
 * @throws {Error} 如果文件大小为零或超过限制
 */
export function validateSize(size, limit, field = "file") {
  if (!Number.isFinite(size) || size <= 0) {
    throw badRequest("Uploaded file is empty", [
      { code: "EMPTY_UPLOAD_FILE", field },
    ]);
  }

  if (size > limit) {
    throw payloadTooLarge("Uploaded file exceeds size limit", [
      { code: "UPLOAD_FILE_TOO_LARGE", field, size, limit },
    ]);
  }
}

/**
 * 验证分片哈希值的合法性
 * @param {Buffer} buffer
 * @param {string} chunkHash
 * @returns {string} 验证后的分片哈希值
 * @throws {Error} 如果分片哈希值不存在、为空或不合法
 */
export function validateChunkHash(buffer, chunkHash) {
  const expected = String(chunkHash || "").trim().toLowerCase();
  if (!expected) {
    return;
  }

  const md5 = hashBuffer(buffer, "md5");
  const sha256 = hashBuffer(buffer, "sha256");
  if (expected !== md5 && expected !== sha256) {
    throw badRequest("Chunk hash does not match uploaded content", [
      { code: "CHUNK_HASH_MISMATCH", field: "chunkHash" },
    ]);
  }
}

/**
 * 验证文件内容的魔数（magic number），确保文件内容与其扩展名一致
 * @param {Buffer} buffer
 * @param {string} ext
 * @returns {Object|null}
 */
export async function validateMagicNumber(buffer, ext) {
  // 取前 8KB 进行检测，足够覆盖常见文件的魔数长度
  const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
  // 优先使用自定义的魔数检测函数，fallback 到 file-type 库的检测
  const detected = detectFromSignature(sample) || await fileTypeFromBuffer(sample);
  // 获取允许的魔数类型列表
  const allowedDetectedExts = MAGIC_BY_EXT[ext] || [];

  if (!detected || !allowedDetectedExts.includes(detected.ext)) {
    throw badRequest("File signature does not match file extension", [
      {
        code: "MAGIC_NUMBER_MISMATCH",
        field: "file",
        ext,
        detected: detected?.ext || "unknown",
      },
    ]);
  }

  return detected;
}
