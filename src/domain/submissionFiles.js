function isComplete(file, projectId, fileType) {
  return file && String(file.projectId) === String(projectId)
    && file.fileType === fileType
    && Number.isSafeInteger(file.size) && file.size > 0
    && [file.path, file.hash, file.originalName, file.receipt].every(
      (value) => typeof value === 'string' && value.trim()
    );
}

// 按本次上传重建整条提交记录，覆盖提交也不会沿用历史附件。
export function prepareSubmission({ project, description, uploadStates, uploadedFiles }) {
  if (!project?.id) return { reason: '请先选择项目', payload: null };

  const { id: projectId, submissionPptMode: mode } = project;
  const { project: file, ppt } = uploadedFiles;
  if (uploadStates.project !== 'done' || !isComplete(file, projectId, 'project')) {
    return { reason: '请完成项目文件上传', payload: null };
  }

  const payload = {
    projectId,
    description: description || '',
    filePath: file.path,
    fileHash: file.hash,
    fileSize: file.size,
    fileOriginalName: file.originalName,
    fileReceipt: file.receipt,
  };

  if (mode === 'DISABLED' || (mode === 'OPTIONAL' && uploadStates.ppt === 'idle' && !ppt)) {
    return { reason: '', payload };
  }
  if (uploadStates.ppt !== 'done' || !isComplete(ppt, projectId, 'ppt')) {
    const reason = mode === 'OPTIONAL' ? '请完成答辩材料上传，或移除后提交' : '请完成答辩材料上传';
    return { reason, payload: null };
  }

  return {
    reason: '',
    payload: {
      ...payload,
      pptPath: ppt.path,
      pptHash: ppt.hash,
      pptSize: ppt.size,
      pptOriginalName: ppt.originalName,
      pptReceipt: ppt.receipt,
    },
  };
}
