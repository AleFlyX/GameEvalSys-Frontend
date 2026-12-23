// src/utils/chunked-upload/index.js
/**
 * 分片上传工具类
 * 支持：
 *  1. Web Worker 并行计算分片哈希（CPU 密集操作）
 *  2. 断点续传（基于 fileHash）
 *  3. 并发控制上传
 *  4. 进度回调
 */
import HashWorker from './hash-worker.js?worker';

// 默认配置
const DEFAULT_CHUNK_SIZE = 5 * 1024 * 1024; // 5MB
const DEFAULT_CONCURRENT = 3;

export class ChunkedUploader {
  constructor(options = {}) {
    this.file = options.file;
    this.chunkSize = options.chunkSize || DEFAULT_CHUNK_SIZE;
    this.concurrent = options.concurrent || DEFAULT_CONCURRENT;
    this.onProgress = options.onProgress || (() => {});
    this.onChunkHashProgress = options.onChunkHashProgress || (() => {});
    this.onUploadChunkProgress = options.onUploadChunkProgress || (() => {});
    this.onChecking = options.onChecking || (() => {});
    this.onUploading = options.onUploading || (() => {});
    this.checkUploadedChunksFn = options.checkUploadedChunks || null;
    this.uploadChunkFn = options.uploadChunk || null;

    this.fileHash = null;
    this.chunks = [];
    this.uploadedChunks = [];
    this.isCancelled = false;

    // Worker 池（复用 Worker 避免频繁创建销毁）
    this.workers = [];
    this.maxWorkers = Math.min(navigator.hardwareConcurrency || 2, 4);
  }

  /**
   * 初始化：计算文件总哈希、创建分片信息
   */
  async init() {
    // 1. 计算文件总哈希和分片信息
    const { fileHash, chunks } = await this.computeFileHash();
    this.fileHash = fileHash;
    this.chunks = chunks;
    return { fileHash, chunks };
  }

  /**
   * 使用流式 + Worker 计算文件哈希
   */
  async computeFileHash() {
    const file = this.file;
    const chunkSize = this.chunkSize;
    const chunkCount = Math.ceil(file.size / chunkSize);
    // 创建 Worker 池（最多 4 个）
    for (let i = 0; i < this.maxWorkers; i++) {
      this.workers.push(new HashWorker());
    }

    // 结果列表
    const chunkResults = new Array(chunkCount);

    // 进度回调
    let processedCount = 0;
    const updateProgress = () => {
      processedCount++;
      this.onChunkHashProgress(Math.round((processedCount / chunkCount) * 100));
    };

    // 任务队列（并发控制）
    let taskIndex = 0;
    const runTask = async (worker) => {
      while (taskIndex < chunkCount && !this.isCancelled) {
        const idx = taskIndex++;
        const start = idx * chunkSize;
        const end = Math.min(start + chunkSize, file.size);

        // 读取分片数据（ArrayBuffer）
        const buffer = await this.readFileChunk(file, start, end);

        // 发送到 Worker 计算哈希
        const hash = await this.computeHashWithWorker(worker, buffer, idx);

        chunkResults[idx] = {
          index: idx,
          start,
          end,
          size: end - start,
          hash,
          blob: file.slice(start, end), // 保留 Blob 用于上传
        };

        updateProgress();
      }
    };

    // 启动所有 Worker 开始处理
    await Promise.all(this.workers.map((w) => runTask(w)));

    const fileHash = await this.computeWholeFileHash();

    const chunks = chunkResults.filter(Boolean).sort((a, b) => a.index - b.index);
    return { fileHash, chunks };
  }

  async computeWholeFileHash() {
    const worker = new HashWorker();
    const chunkCount = Math.ceil(this.file.size / this.chunkSize);

    try {
      for (let index = 0; index < chunkCount; index += 1) {
        if (this.isCancelled) {
          throw new Error('Upload cancelled');
        }

        const start = index * this.chunkSize;
        const end = Math.min(start + this.chunkSize, this.file.size);
        const buffer = await this.readFileChunk(this.file, start, end);
        await this.updateFileHashWithWorker(worker, buffer, false);
      }

      return this.updateFileHashWithWorker(worker, null, true);
    } finally {
      worker.terminate();
    }
  }

  updateFileHashWithWorker(worker, buffer, done) {
    return new Promise((resolve, reject) => {
      const onMessage = (e) => {
        if (e.data.action === 'hash-file-done') {
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
          resolve(e.data.payload.hash);
        } else if (!done && e.data.action === 'hash-file-progress') {
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
          resolve();
        } else if (e.data.action === 'error') {
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
          reject(new Error(e.data.payload));
        }
      };
      const onError = (err) => {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        reject(err);
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.postMessage({
        action: 'hash-file-stream',
        payload: { buffer, done },
      }, buffer ? [buffer] : []);
    });
  }

  /**
   * 读取文件分片为 ArrayBuffer
   */
  readFileChunk(file, start, end) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      const blob = file.slice(start, end);
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsArrayBuffer(blob);
    });
  }

  /**
   * 单个分片哈希计算（使用 Worker）
   */
  computeHashWithWorker(worker, buffer, index) {
    return new Promise((resolve, reject) => {
      const onMessage = (e) => {
        if (e.data.action === 'hash-chunk-done' && e.data.payload.index === index) {
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
          resolve(e.data.payload.hash);
        } else if (e.data.action === 'error') {
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
          reject(new Error(e.data.payload));
        }
      };
      const onError = (err) => {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        reject(err);
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.postMessage({
        action: 'hash-chunk',
        payload: { buffer, index },
      }, [buffer]); // 转移所有权避免拷贝
    });
  }

  /**
   * 上传分片（实际项目中替换为真实接口调用）
   */
  async uploadChunk(chunk, onProgress) {
    if (!this.uploadChunkFn) {
      throw new Error('uploadChunk function is required');
    }
    return this.uploadChunkFn(chunk, onProgress);
  }

  /**
   * 检查已上传分片（断点续传用）
   * 实际项目需调用后端接口
   */
  async checkUploadedChunks(fileHash) {
    if (!this.checkUploadedChunksFn) {
      return [];
    }
    return this.checkUploadedChunksFn(fileHash, this.chunks.length);
  }

  /**
   * 开始上传
   */
  async start(uploadChunkFn) {
    const fn = uploadChunkFn || this.uploadChunk.bind(this);
    this.isCancelled = false;

    // 1. 检查已上传分片
    this.onChecking();
    const uploadedChunks = (await this.checkUploadedChunks(this.fileHash))
      .map((item) => Number(item))
      .filter((item) => Number.isInteger(item));
    this.uploadedChunks = uploadedChunks;

    // 2. 过滤未上传分片
    const chunksToUpload = this.chunks.filter((c) => !uploadedChunks.includes(c.index));
    this.onUploading();

    // 3. 并发上传
    const totalChunks = this.chunks.length;
    let completedCount = uploadedChunks.length;

    const onChunkComplete = () => {
      completedCount++;
      this.onProgress(Math.round((completedCount / totalChunks) * 100));
    };

    let uploadIndex = 0;
    const uploadTask = async () => {
      while (uploadIndex < chunksToUpload.length && !this.isCancelled) {
        const chunk = chunksToUpload[uploadIndex++];
        await fn(chunk, (progress) => {
          this.onUploadChunkProgress(chunk.index, progress);
        });
        onChunkComplete();
      }
    };

    // 启动 concurrent 个并发任务
    const workers = [];
    for (let i = 0; i < this.concurrent; i++) {
      workers.push(uploadTask());
    }
    await Promise.all(workers);

    if (this.isCancelled) throw new Error('Upload cancelled');
  }

  /**
   * 取消上传
   */
  cancel() {
    this.isCancelled = true;
  }

  /**
   * 销毁
   */
  destroy() {
    this.isCancelled = true;
    this.workers.forEach((w) => w.terminate());
    this.workers = [];
  }
}

export default ChunkedUploader;
