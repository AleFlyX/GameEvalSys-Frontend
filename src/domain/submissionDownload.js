import service from '@/utils/request';
import { getSessionEpoch } from '@/domain/auth/session';

export function attachmentRequest(record, fileType) {
  if (!['project', 'ppt'].includes(fileType) || !/^[1-9]\d*$/.test(String(record?.id))) {
    throw new Error('无效的作业附件');
  }
  const prefix = fileType === 'project' ? 'file' : 'ppt';
  const name = record[prefix + 'OriginalName'];
  if (!name || !record[prefix + 'Path']) throw new Error('这份作业未附该文件');
  return {
    path: '/submissions/' + record.id + '/files/' + fileType,
    name: name.replace(/[\\/:*?"<>|]/g, '_'),
    size: Number(record[prefix + 'Size']),
  };
}

export function verifyAttachment(blob, size) {
  if (!(blob instanceof Blob) || blob.type.split(';')[0] !== 'application/octet-stream' || !blob.size) {
    throw new Error('未收到作业文件，请刷新后重试');
  }
  if (size && blob.size !== size) throw new Error('作业文件大小已变化，请刷新后重新下载');
  return blob;
}

export async function downloadSubmissionFile(record, fileType) {
  const { path, name, size } = attachmentRequest(record, fileType);
  const epoch = getSessionEpoch();
  let data;
  try {
    data = await service.get(path, { responseType: 'blob', timeout: 300000, handleErrorLocally: true });
  } catch (error) {
    if (error.response?.status === 404) throw new Error('文件不存在、已变更或无权限下载');
    throw new Error('下载失败，请检查登录状态和网络后重试');
  }
  if (epoch !== getSessionEpoch()) throw new Error('登录状态已改变，请重新下载');
  const url = URL.createObjectURL(verifyAttachment(data, size));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}
