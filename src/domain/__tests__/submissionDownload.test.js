import { describe, expect, it } from 'vitest';
import { attachmentRequest, verifyAttachment } from '@/domain/submissionDownload';

describe('作业附件下载', () => {
  const record = {
    id: '9007199254740993', filePath: '/uploads/opaque.zip', fileOriginalName: '实训项目.zip', fileSize: 3,
    pptPath: '/uploads/opaque.pdf', pptOriginalName: '答辩/说明.pdf', pptSize: 4,
  };
  it('仅用提交 ID 与文件类型构建受保护的相对路径', () => {
    expect(attachmentRequest(record, 'project')).toEqual({
      path: '/submissions/9007199254740993/files/project', name: '实训项目.zip', size: 3,
    });
    expect(attachmentRequest(record, 'ppt')).toEqual({
      path: '/submissions/9007199254740993/files/ppt', name: '答辩_说明.pdf', size: 4,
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
