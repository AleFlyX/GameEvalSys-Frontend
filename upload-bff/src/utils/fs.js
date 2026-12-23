import { access, mkdir } from "node:fs/promises";
import { constants } from "node:fs";

/**
 * 确保目标路径存在，如果不存在则创建
 * @param {string} targetPath - 要确保存在的路径
 * @returns
 */
export async function ensureDir(targetPath) {
  await mkdir(targetPath, { recursive: true });
  return targetPath;
}

/**
 * 检查路径是否可写
 * @param {string} targetPath - 要检查的路径
 * @param {string} field - 用于标识这个路径的字段名，方便日志和错误信息中说明是哪个路径有问题
 * @returns
 */
export async function checkPathWritable(targetPath, field) {
  try {
    await ensureDir(targetPath);// 确保路径存在
    await access(targetPath, constants.W_OK);// 可写权限
    return {
      ok: true,
      field,
      path: targetPath,
    };
  } catch (error) {
    return {
      ok: false,
      code: "PATH_NOT_WRITABLE",
      field,
      path: targetPath,
      message: error?.message || `${field} is not writable`,
    };
  }
}
