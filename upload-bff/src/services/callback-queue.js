import path from "node:path";
import { appendFile } from "node:fs/promises";
import { config } from "../config/index.js";
import { ensureDir } from "../utils/fs.js";
import { createUploadId } from "../utils/hash.js";

/**
 * callback-queue.js 模块提供了一个函数 enqueueFailedCallback，用于将失败的回调请求记录到一个队列文件中，以便后续处理。该函数会确保队列文件所在的目录存在，并将每条记录以 JSON 格式追加到文件中，每条记录包含唯一 ID、入队时间、回调 URL、请求 ID、请求负载和错误信息。
 *
 * 主要功能：
 * - 确保队列文件所在目录存在
 * - 将失败的回调请求记录为 JSON 格式，包含必要的元数据
 * - 提供错误信息的标准化处理，确保包含 message、statusCode 和 details 字段
 */

/**
 * 格式化报错信息，确保包含 message、statusCode 和 details 字段
 * @param {Object} error
 * @returns
 */
function normalizeError(error) {
  return {
    message: error?.message || "Unknown callback error",
    statusCode: error?.statusCode,
    details: Array.isArray(error?.details) ? error.details : [],
  };
}

/**
 * 将失败的回调请求添加到队列中
 * @param {Object} param0
 * @param {Object} param0.payload - 请求负载
 * @param {string} param0.callbackUrl - 回调 URL
 * @param {string} param0.requestId - 请求 ID
 * @param {Object} param0.error - 错误信息
 * @returns {Promise<Object>} - 返回记录对象
 */
export async function enqueueFailedCallback({ payload, callbackUrl, requestId, error }) {
  await ensureDir(path.dirname(config.callbackQueueFile));

  const record = {
    id: createUploadId(),
    queuedAt: new Date().toISOString(),
    callbackUrl,
    requestId,
    payload,
    error: normalizeError(error),
  };

  await appendFile(config.callbackQueueFile, `${JSON.stringify(record)}\n`, "utf8");
  return record;
}
