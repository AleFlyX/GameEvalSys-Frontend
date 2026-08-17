import path from "node:path";
import { once } from "node:events";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, stat, unlink, writeFile } from "node:fs/promises";
import { config } from "../config/index.js";
import { badRequest } from "../utils/http-error.js";
import { createUploadId, hashText } from "../utils/hash.js";
import { ensureDir } from "../utils/fs.js";

const CHUNK_FILE_PATTERN = /^chunk-(\d+)\.part$/;

// 分片所在的目录路径，基于文件哈希值生成唯一目录
function chunkDir(fileHash) {
  return path.join(config.tempDir, hashText(fileHash));
}

// 文件分片的路径，基于文件哈希值和分片索引生成唯一文件名
function chunkPath(fileHash, index) {
  return path.join(chunkDir(fileHash), `chunk-${String(index).padStart(5, "0")}.part`);
}

// 获取当前日期的年、月、日部分
function dateParts(date = new Date()) {
  return {
    yyyy: String(date.getFullYear()),
    mm: String(date.getMonth() + 1).padStart(2, "0"),
    dd: String(date.getDate()).padStart(2, "0"),
  };
}

/**
 * 创建存储文件名
 * @param {string} originalFileName
 * @returns {string}
 */
export function createStoredFileName(originalFileName) {
  const ext = path.extname(originalFileName).toLowerCase();
  return `${createUploadId()}${ext}`;
}

/**
 * 保存分片
 * @param {Object} param0
 * @returns {Promise<string>}
 */
export async function saveChunk({ fileHash, index, buffer }) {
  const dir = await ensureDir(chunkDir(fileHash));
  const target = path.join(dir, `chunk-${String(index).padStart(5, "0")}.part`);
  await writeFile(target, buffer);
  return target;
}

/**
 * 列出已上传的分片
 * @param {string} fileHash
 * @returns {Promise<number[]>}
 */
export async function listUploadedChunks(fileHash) {
  const dir = chunkDir(fileHash);

  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name.match(CHUNK_FILE_PATTERN))
      .filter(Boolean)
      .map((match) => Number.parseInt(match[1], 10))
      .filter((index) => Number.isInteger(index) && index >= 0)
      .sort((a, b) => a - b);
  } catch (error) {
    if (error?.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

/**
 * 获取缺失的分片
 * @param {number[]} uploadedChunks
 * @param {number} totalChunks
 * @returns {number[]}
 */
export function getMissingChunks(uploadedChunks, totalChunks) {
  const uploaded = new Set(uploadedChunks);
  const missing = [];

  for (let index = 0; index < totalChunks; index += 1) {
    if (!uploaded.has(index)) {
      missing.push(index);
    }
  }

  return missing;
}

/**
 * 获取分片的上传状态
 * @param {string} fileHash
 * @param {number} totalChunks
 * @returns {Promise<{ uploadedChunks: number[], missingChunks: number[] }>}
 */
export async function getChunkStats(fileHash, totalChunks) {
  const uploadedChunks = await listUploadedChunks(fileHash);
  const missingChunks = Number.isInteger(totalChunks) && totalChunks > 0
    ? getMissingChunks(uploadedChunks, totalChunks)
    : [];

  return { uploadedChunks, missingChunks };
}

/**
 * 保存直接上传的文件
 * @param {Object} param0
 * @returns {Promise<{ fileName: string, absolutePath: string, filePath: string, size: number }>}
 */
export async function saveDirectFile({ originalFileName, buffer }) {
  const { yyyy, mm, dd } = dateParts();
  const uploadDir = path.join(config.uploadDir, yyyy, mm, dd);
  await ensureDir(uploadDir);

  const fileName = createStoredFileName(originalFileName);
  const absolutePath = path.join(uploadDir, fileName);
  await writeFile(absolutePath, buffer);

  return {
    fileName,
    absolutePath,
    filePath: `/uploads/${yyyy}/${mm}/${dd}/${fileName}`,
    size: buffer.length,
  };
}

/**
 * 确保分片文件可读
 * @param {string} fileHash
 * @param {number} index
 * @returns {Promise<string>}
 */
async function ensureChunkReadable(fileHash, index) {
  const target = chunkPath(fileHash, index);
  try {
    const info = await stat(target);
    if (!info.isFile()) {
      throw badRequest("Chunk file is invalid", [
        { code: "INVALID_CHUNK_FILE", index, path: target },
      ]);
    }
    return target;
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw badRequest("Chunk file is missing", [
        { code: "MISSING_CHUNK_FILE", index },
      ]);
    }
    throw error;
  }
}

/**
 * 合并分片
 * @param {Object} param0
 * @param {string} param0.fileHash - 文件哈希值
 * @param {string} param0.originalFileName - 原始文件名
 * @param {number} param0.totalChunks - 总分片数
 * @returns {Promise<Object>}
 */
export async function mergeChunks({ fileHash, originalFileName, totalChunks }) {
  const uploadedChunks = await listUploadedChunks(fileHash);
  const missingChunks = getMissingChunks(uploadedChunks, totalChunks);

  if (missingChunks.length > 0) {
    throw badRequest("Cannot merge while chunks are missing", [
      { code: "MISSING_CHUNKS", missingChunks },
    ]);
  }

  const { yyyy, mm, dd } = dateParts();
  const uploadDir = path.join(config.uploadDir, yyyy, mm, dd);
  await mkdir(uploadDir, { recursive: true });

  const fileName = createStoredFileName(originalFileName);
  const absolutePath = path.join(uploadDir, fileName);
  const output = createWriteStream(absolutePath, { flags: "wx" });
  let size = 0;

  try {
    for (let index = 0; index < totalChunks; index += 1) {
      const source = await ensureChunkReadable(fileHash, index);
      const info = await stat(source);
      size += info.size;
      for await (const data of createReadStream(source)) {
        if (!output.write(data)) {
          await once(output, "drain");
        }
      }
    }
  } finally {
    output.end();
    await once(output, "close");
  }

  for (let index = 0; index < totalChunks; index += 1) {
    const target = chunkPath(fileHash, index);
    try {
      await unlink(target);
    } catch (error) {
      if (error?.code !== "ENOENT") {
        throw error;
      }
    }
  }

  return {
    fileName,
    absolutePath,
    filePath: `/uploads/${yyyy}/${mm}/${dd}/${fileName}`,
    size,
  };
}
