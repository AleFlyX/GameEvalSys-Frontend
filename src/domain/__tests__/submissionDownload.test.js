import { describe, expect, it } from 'vitest';
import { attachmentRequest, verifyAttachment } from '@/domain/submissionDownload';

describe('作业附件下载', () => {
  const record = {
    id: '9007199254740993', filePath: '/uploads/opaque.zip', fileOriginalName: '实训项目.zip', fileSize: 3, fileHash: 'a'.repeat(64),
    pptPath: '/uploads/opaque.pdf', pptOriginalName: '答辩/说明.pdf', pptSize: 4, pptHash: 'b'.repeat(64),
  };
  it('仅用提交 ID 与文件类型构建受保护的相对路径', () => {
    expect(attachmentRequest(record, 'project')).toEqual({
      path: '/submissions/9007199254740993/files/project', name: '实训项目.zip', size: 3, hash: record.fileHash,
    });
    expect(attachmentRequest(record, 'ppt')).toEqual({
      path: '/submissions/9007199254740993/files/ppt', name: '答辩_说明.pdf', size: 4, hash: record.pptHash,
    });
  });
  it('无答辩附件、未知文件类型和非法 ID 不发起请求', () => {
    expect(() => attachmentRequest({ id: '5' }, 'ppt')).toThrow();
    expect(() => attachmentRequest(record, 'other')).toThrow();
    expect(() => attachmentRequest({ ...record, id: '../6' }, 'project')).toThrow();
  });
  it('拒绝 SPA 兜底页、错误响应和截断的文件流', () => {
    const bytes = new Blob(['zip'], { type: 'application/octet-stream' });
    expect(verifyAttachment(bytes, 3)).toBe(bytes);
    for (const type of ['text/html', 'application/json']) {
      expect(() => verifyAttachment(new Blob(['404'], { type }), 3)).toThrow();
    }
    expect(() => verifyAttachment(bytes, 4)).toThrow();
  });
});

it('同样大小的重交文件不能按旧名称保存，项目与答辩材料独立核对', async () => {
  const { verifyDownload } = await import('@/utils/submissionDownload');
  const { computeFileFingerprint } = await import('@/domain/submissionFileHash');
  const a = new Blob(['zip A'], { type: 'application/octet-stream' });
  const b = new Blob(['zip B'], { type: 'application/octet-stream' });
  const item = { id: '11', fileSize: 5, filePath: '/A', fileOriginalName: 'A.zip', fileHash: await computeFileFingerprint(a),
    pptSize: 5, pptPath: '/B', pptOriginalName: 'B.pdf', pptHash: await computeFileFingerprint(b) };
  await expect(verifyDownload(a, attachmentRequest(item, 'project'))).resolves.toBe(a);
  await expect(verifyDownload(b, attachmentRequest(item, 'project'))).rejects.toThrow('刷新');
  await expect(verifyDownload(b, attachmentRequest(item, 'ppt'))).resolves.toBe(b);
});
