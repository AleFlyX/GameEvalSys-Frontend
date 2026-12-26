import { sha256 } from '@noble/hashes/sha256';

const toHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

export function sha256Hex(bytes) {
  return toHex(sha256(bytes));
}

/**
 * 计算上传文件的 SHA-256。Web Crypto 仅在安全上下文（HTTPS / localhost）可用，
 * 局域网 HTTP 试用环境回退到纯 JS SHA-256，保证上传哈希仍与 BFF/后端校验一致。
 */
export async function computeFileFingerprint(file, webCrypto = globalThis.crypto) {
  const buffer = await file.arrayBuffer();
  const subtle = webCrypto?.subtle;
  if (subtle?.digest) {
    try {
      const digest = await subtle.digest('SHA-256', buffer);
      return toHex(new Uint8Array(digest));
    } catch {
      // 个别受限环境 Web Crypto 不可用，继续使用纯 JS 实现。
    }
  }
  return sha256Hex(new Uint8Array(buffer));
}
