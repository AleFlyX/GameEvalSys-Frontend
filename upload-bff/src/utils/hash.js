import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";

/**
 * 计算缓冲区的哈希值
 * @param {Buffer} buffer 文件缓冲区
 * @param {string} algorithm 哈希计算算法
 * @returns {string} 返回计算后的哈希值（十六进制字符串）
 */
export function hashBuffer(buffer, algorithm = "sha256") {
  return createHash(algorithm).update(buffer).digest("hex");
}

export async function hashFile(filePath, algorithm = "sha256") {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

/**
 * 计算文本的哈希值
 * @param {string} text 文本内容
 * @param {string} algorithm 哈希计算算法
 * @returns {string} 返回计算后的哈希值（十六进制字符串）
 */
export function hashText(text, algorithm = "sha256") {
  return createHash(algorithm).update(String(text)).digest("hex");
}

/**
 * 创建上传 ID
 * @returns {string} 返回生成的上传 ID
 */
export function createUploadId() {
  const date = new Date();
  const ymd = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("");

  return `upload_${ymd}_${randomUUID().replace(/-/g, "")}`;
}
