import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';

// 分片和合并结果都按上传网关的 SHA-256 校验，一次只读取一个分片。
export async function fingerprint(file, chunkSize, progress, signal) {
  const full = sha256.create();
  const hashes = [];
  for (let start = 0; start < file.size; start += chunkSize) {
    signal?.throwIfAborted();
    const end = Math.min(file.size, start + chunkSize);
    const bytes = new Uint8Array(await file.slice(start, end).arrayBuffer());
    signal?.throwIfAborted();
    full.update(bytes);
    hashes.push(bytesToHex(sha256(bytes)));
    if (end < file.size) progress(Math.floor((end / file.size) * 100));
  }
  return { hashes, fileHash: bytesToHex(full.digest()) };
}
