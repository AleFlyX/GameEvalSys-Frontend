import { describe, expect, it } from 'vitest';
import { prepareSubmission } from '@/domain/submissionFiles';

const projectId = '9007199254740993';
const archive = {
  projectId, fileType: 'project', path: '/project.zip', originalName: '项目.zip',
  size: 120, hash: 'a'.repeat(64), receipt: 'project-receipt',
};
const slides = {
  projectId, fileType: 'ppt', path: '/slides.pdf', originalName: '脚本.pdf',
  size: 90, hash: 'b'.repeat(64), receipt: 'ppt-receipt',
};
const projectOnly = {
  projectId, description: '第 2 次提交', filePath: archive.path, fileHash: archive.hash,
  fileSize: archive.size, fileOriginalName: archive.originalName, fileReceipt: archive.receipt,
};

function prepare(submissionPptMode, ppt = null, state = ppt ? 'done' : 'idle', file = archive) {
  return prepareSubmission({
    project: { id: projectId, submissionPptMode },
    description: projectOnly.description,
    uploadStates: { project: file ? 'done' : 'idle', ppt: state },
    uploadedFiles: { project: file, ppt },
  });
}

describe('学生提交与覆盖提交', () => {
  it.each([undefined, 'REQUIRED', 'INVALID'])('默认及必交模式 %s 缺少答辩材料不可提交', (mode) => {
    expect(prepare(mode).payload).toBeNull();
    expect(prepare(mode).reason).toContain('答辩材料');
  });

  it.each(['REQUIRED', 'OPTIONAL', 'DISABLED'])('模式 %s 都必须上传项目文件及有效回执', (mode) => {
    expect(prepare(mode, slides, 'done', null).payload).toBeNull();
    expect(prepare(mode, slides, 'done', { ...archive, receipt: '' }).payload).toBeNull();
  });

  it.each(['REQUIRED', 'OPTIONAL'])('模式 %s 上传了答辩材料时提交全部字段', (mode) => {
    expect(prepare(mode, slides)).toStrictEqual({
      reason: '',
      payload: {
        ...projectOnly, pptPath: slides.path, pptHash: slides.hash, pptSize: slides.size,
        pptOriginalName: slides.originalName, pptReceipt: slides.receipt,
      },
    });
  });

  it('选交未上传或主动移除后不带任何答辩字段', () => {
    expect(prepare('OPTIONAL')).toStrictEqual({ reason: '', payload: projectOnly });
  });

  it('不收取时忽略残留的答辩文件和回执', () => {
    expect(prepare('DISABLED', slides)).toStrictEqual({ reason: '', payload: projectOnly });
  });

  it.each(['error', 'uploading'])('选交中已选文件状态为 %s 时不静默丢弃', (state) => {
    expect(prepare('OPTIONAL', null, state).payload).toBeNull();
    expect(prepare('OPTIONAL', null, state).reason).toContain('答辩材料');
  });

  it.each(['path', 'hash', 'size', 'originalName', 'receipt'])('选交的答辩材料缺失 %s 时不可提交', (key) => {
    expect(prepare('OPTIONAL', { ...slides, [key]: undefined }).payload).toBeNull();
  });

  it('切换项目时不能沿用其他项目的档案或答辩材料', () => {
    const staleProject = { projectId: '9007199254740992' };
    expect(prepare('OPTIONAL', { ...slides, ...staleProject }).payload).toBeNull();
    expect(prepare('DISABLED', null, 'idle', { ...archive, ...staleProject }).payload).toBeNull();
  });
});
