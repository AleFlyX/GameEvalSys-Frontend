import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker as Thread } from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ChunkedUploader from '@/utils/chunked-upload';

let workerResults = 0;
const workerUrl = pathToFileURL(resolve('src/utils/chunked-upload/hash-worker.js')).href;
const digest = async (blob) => createHash('sha256').update(new Uint8Array(await blob.arrayBuffer())).digest('hex');

// Run the production worker in a real thread, adapting Node's event API to the browser interface.
class BrowserWorker extends EventTarget {
  constructor() {
    super();
    const code = `
      import { parentPort } from 'node:worker_threads';
      globalThis.self = globalThis;
      globalThis.onmessage = null;
      globalThis.postMessage = data => parentPort.postMessage(data);
      await import('${workerUrl}');
      parentPort.on('message', data => onmessage({ data }));
    `;
    this.thread = new Thread(new URL('data:text/javascript,' + encodeURIComponent(code)));
    this.thread.on('message', data => {
      if (data.fileHash) workerResults++;
      this.dispatchEvent(new MessageEvent('message', { data }));
    });
    this.thread.on('error', () => this.dispatchEvent(new Event('error')));
  }
  postMessage(...args) { this.thread.postMessage(...args); }
  terminate() { return this.thread.terminate(); }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  workerResults = 0;
});

describe('分片上传', () => {
  it('在真实工作线程中返回完整的 SHA-256 和每个分片的 SHA-256', async () => {
    vi.stubGlobal('Worker', BrowserWorker);
    const file = new Blob(['abcdefghij']);
    const progress = [];
    const uploader = new ChunkedUploader({ file, chunkSize: 4, onChunkHashProgress: p => progress.push(p) });
    try {
      const { fileHash, chunks } = await uploader.init();
      expect(workerResults).toBe(1);
      expect(fileHash).toBe(await digest(file));
      expect(chunks.map(chunk => chunk.size)).toEqual([4, 4, 2]);
      for (const chunk of chunks) expect(chunk.hash).toBe(await digest(chunk.blob));
      expect(progress.at(-1)).toBe(100);
    } finally {
      uploader.destroy();
    }
  });

  it('工作线程无响应时回退，局域网 HTTP 无 Web Crypto 也能计算', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('crypto', {});
    vi.stubGlobal('Worker', class extends EventTarget { postMessage() {} terminate() {} });
    const file = new Blob(['abcde']);
    const uploader = new ChunkedUploader({ file, chunkSize: 3 });
    const task = uploader.init();
    await vi.runAllTimersAsync();
    expect((await task).fileHash).toBe(await digest(file));
    expect(vi.getTimerCount()).toBe(0);
    uploader.destroy();
  });

  it('取消待计算任务后及时结束，迟到的上传不会重启', async () => {
    vi.stubGlobal('Worker', class extends EventTarget { postMessage() {} terminate() {} });
    const uploader = new ChunkedUploader({ file: new Blob(['abc']) });
    const task = uploader.init();
    uploader.cancel();
    await expect(task).rejects.toMatchObject({ name: 'AbortError' });
    await expect(uploader.start()).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('按字节累计已传分片和并发中的进度，尾片大小不同也不会提前达到 100%', async () => {
    const bytes = [];
    const sent = [];
    const uploader = new ChunkedUploader({
      file: new Blob(['abcdefghij']),
      chunkSize: 4,
      checkUploadedChunks: async () => [2, 2, -1, 3],
      onProgress: (_, loaded) => bytes.push(loaded),
      uploadChunk: async (chunk, progress) => {
        sent.push(chunk.index);
        progress(50);
      },
    });
    await uploader.init();
    await uploader.start();
    expect(sent).toEqual([0, 1]);
    expect(bytes).toEqual([2, 4, 6, 8, 10]);
    uploader.destroy();
  });
});
