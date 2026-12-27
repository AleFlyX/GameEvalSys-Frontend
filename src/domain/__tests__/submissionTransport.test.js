import { it, expect } from 'vitest';
import { checkUploadedChunks, createUploadSession, uploadSubmissionChunk, uploadSubmissionDirect, mergeSubmissionChunks } from '@/api/submission';

it('取消上传后会话、查重、直传、分片和合并都不发送已取消的请求', async () => {
  const abort = new AbortController();
  abort.abort();
  const params = { signal: abort.signal, file: new Blob(['test']), chunk: new Blob(['test']), fileName: 'test.zip' };
  for (const send of [createUploadSession, checkUploadedChunks, uploadSubmissionChunk, uploadSubmissionDirect, mergeSubmissionChunks]) {
    await expect(send(params)).rejects.toMatchObject({ code: 'ERR_CANCELED' });
  }
});
