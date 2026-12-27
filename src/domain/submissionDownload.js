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
    hash: record[prefix + 'Hash']?.trim().toLowerCase(),
  };
}

export function verifyAttachment(blob, size) {
  if (!(blob instanceof Blob) || blob.type.split(';')[0] !== 'application/octet-stream' || !blob.size) {
    throw new Error('未收到作业文件，请刷新后重试');
  }
  if (size && blob.size !== size) throw new Error('作业文件大小已变化，请刷新后重新下载');
  return blob;
}
