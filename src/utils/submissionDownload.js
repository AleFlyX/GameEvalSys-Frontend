import { getSubmissionFile } from '@/api/submission';
import { trackSessionOwner } from '@/domain/auth/session';
import { attachmentRequest, verifyAttachment } from '@/domain/submissionDownload';
import { fingerprintBlob } from '@/utils/chunked-upload';

export async function verifyDownload(data, { size, hash }) {
  const blob = verifyAttachment(data, size);
  // 学生可在同一提交 ID 下覆盖相同大小的附件，保存前核对打开详情时的文件。
  if (!hash || (await fingerprintBlob(blob, 4 * 1024 * 1024)).fileHash !== hash) {
    throw new Error('作业附件已变化，请刷新后重新下载');
  }
  return blob;
}

export async function downloadSubmissionFile(record, fileType) {
  const attachment = attachmentRequest(record, fileType);
  const session = trackSessionOwner();
  try {
    let data;
    try {
      data = await getSubmissionFile(attachment.path, session.isCurrent);
    } catch (error) {
      if (error.response?.status === 404) throw new Error('文件不存在、已变更或无权限下载');
      throw new Error('下载失败，请检查登录状态和网络后重试');
    }
    const file = await verifyDownload(data, attachment);
    if (!session.isCurrent()) throw new Error('登录状态已改变，请重新下载');
    saveFile(file, attachment.name);
  } finally {
    session.dispose();
  }
}

function saveFile(file, name) {
  const url = URL.createObjectURL(file);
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
