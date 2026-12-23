// src/utils/chunked-upload/hash-worker.js
// 专门用于计算文件哈希的 Web Worker，避免阻塞主线程
import SparkMD5 from 'spark-md5';

let spark;

function initSpark() {
  if (!spark) {
    spark = new SparkMD5.ArrayBuffer();
  } else {
    spark.reset();
  }
}

function computeChunkHash(arrayBuffer) {
  const sparkLocal = new SparkMD5.ArrayBuffer();
  sparkLocal.append(arrayBuffer);
  return sparkLocal.end();
}

// 逐步计算整个文件的哈希（流式）
function updateFileHash(arrayBuffer) {
  if (!spark) initSpark();
  spark.append(arrayBuffer);
}

function getFileHash() {
  if (!spark) return '';
  return spark.end();
}

onmessage = function (e) {
  const { action, payload } = e.data;

  try {
    switch (action) {
      case 'hash-chunk': {
        // 计算单个分片哈希
        const { buffer, index } = payload;
        const hash = computeChunkHash(buffer);
        self.postMessage({ action: 'hash-chunk-done', payload: { index, hash } });
        break;
      }
      case 'hash-file-stream': {
        // 流式更新文件总哈希
        const { buffer, done } = payload;
        if (buffer) updateFileHash(buffer);
        if (done) {
          const totalHash = getFileHash();
          self.postMessage({ action: 'hash-file-done', payload: { hash: totalHash } });
          initSpark(); // 重置
        } else {
          self.postMessage({ action: 'hash-file-progress' });
        }
        break;
      }
      case 'reset': {
        initSpark();
        self.postMessage({ action: 'reset-done' });
        break;
      }
    }
  } catch (err) {
    self.postMessage({ action: 'error', payload: err.toString() });
  }
};
