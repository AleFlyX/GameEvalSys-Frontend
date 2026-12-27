import { fingerprint } from './fingerprint.js';

const WORKER_IDLE_MS = 30_000;

// 线程可因 CSP、浏览器限制或资源加载失败而没有结果。每处理完一片刷新等待时间。
async function fingerprintInWorker(file, chunkSize, progress, signal) {
  const worker = new Worker(new URL('./hash-worker.js', import.meta.url), { type: 'module' });
  let timer;
  let abort;
  try {
    // 必须等待最终消息，再在 finally 里释放线程。
    return await new Promise((resolve, reject) => {
      const armTimer = () => {
        clearTimeout(timer);
        timer = setTimeout(reject, WORKER_IDLE_MS);
      };
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      worker.addEventListener('error', reject);
      worker.addEventListener('messageerror', reject);
      worker.addEventListener('message', ({ data }) => {
        if (data.failed) reject();
        else if (data.fileHash) resolve(data);
        else {
          armTimer();
          progress(data.progress);
        }
      });
      armTimer();
      worker.postMessage({ file, chunkSize });
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    worker.terminate();
  }
}

export async function fingerprintBlob(file, chunkSize, progress = () => {}, signal = new AbortController().signal) {
  try {
    return await fingerprintInWorker(file, chunkSize, progress, signal);
  } catch {
    signal.throwIfAborted();
    return fingerprint(file, chunkSize, progress, signal);
  }
}

export class ChunkedUploader {
  constructor(options = {}) {
    this.file = options.file;
    this.chunkSize = options.chunkSize || 5 * 1024 * 1024;
    this.concurrent = options.concurrent || 3;
    this.onProgress = options.onProgress || (() => {});
    this.onChunkHashProgress = options.onChunkHashProgress || (() => {});
    this.onUploadChunkProgress = options.onUploadChunkProgress || (() => {});
    this.onChecking = options.onChecking || (() => {});
    this.onUploading = options.onUploading || (() => {});
    this.checkUploadedChunksFn = options.checkUploadedChunks;
    this.uploadChunkFn = options.uploadChunk;
    this.controller = new AbortController();
    this.chunks = [];
  }

  async init() {
    const { file, chunkSize, controller: { signal } } = this;
    signal.throwIfAborted();
    let processed = 0;
    const progress = value => {
      if (value > processed && !signal.aborted) {
        processed = value;
        this.onChunkHashProgress(value);
      }
    };
    const result = await fingerprintBlob(file, chunkSize, progress, signal);
    signal.throwIfAborted();
    this.fileHash = result.fileHash;
    this.chunks = result.hashes.map((hash, index) => {
      const start = index * chunkSize;
      const end = Math.min(start + chunkSize, file.size);
      return { index, start, end, size: end - start, hash, blob: file.slice(start, end) };
    });
    progress(100);
    return { fileHash: this.fileHash, chunks: this.chunks };
  }

  async start(uploadChunk = this.uploadChunkFn) {
    const { signal } = this.controller;
    signal.throwIfAborted();
    if (!uploadChunk) throw new Error('uploadChunk function is required');
    this.onChecking();
    const existing = await this.checkUploadedChunksFn?.(this.fileHash, this.chunks.length);
    signal.throwIfAborted();
    const completed = new Set((existing || []).map(Number));
    const remaining = this.chunks.filter(c => !completed.has(c.index));
    this.onUploading();
    const bytes = this.chunks.map(chunk => completed.has(chunk.index) ? chunk.size : 0);
    let loaded = bytes.reduce((sum, size) => sum + size, 0);
    const report = () => this.onProgress(Math.round((loaded / this.file.size) * 100), loaded);
    if (loaded > 0) report();

    let next = 0;
    const send = async () => {
      while (next < remaining.length) {
        signal.throwIfAborted();
        const { index, size } = remaining[next++];
        const progress = percent => {
          if (signal.aborted) return;
          const value = Math.min(size, Math.round(size * percent / 100));
          if (value <= bytes[index]) return;
          loaded += value - bytes[index];
          bytes[index] = value;
          this.onUploadChunkProgress(index, percent);
          report();
        };
        await uploadChunk(this.chunks[index], progress);
        progress(100);
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.concurrent, remaining.length) }, send));
    signal.throwIfAborted();
  }

  cancel() {
    this.controller.abort();
  }

  destroy() {
    this.cancel();
  }
}

export default ChunkedUploader;
