import { normalizeUploadedSubmissionFile, submissionApi } from '@/api/submission';
import { computeFileFingerprint } from '@/domain/submissionFileHash';
import ChunkedUploader from '@/utils/chunked-upload';

const DIRECT_LIMIT = Number(import.meta.env.VITE_DIRECT_UPLOAD_LIMIT) || 10 * 1024 * 1024;
const CHUNK_SIZE = Number(import.meta.env.VITE_UPLOAD_CHUNK_SIZE) || 4 * 1024 * 1024;
const MERGE_TIMEOUT = Number(import.meta.env.VITE_UPLOAD_MERGE_TIMEOUT) || 5 * 60 * 1000;

function recordProgress(task) {
  let last = Date.now();
  let previous = 0;
  return loaded => {
    if (task.signal.aborted || task.phase !== 'uploading') return;
    task.loaded = Math.max(task.loaded, Math.min(task.file.size, loaded));
    const now = Date.now();
    if (now > last) {
      task.speed = (task.loaded - previous) * 1000 / (now - last);
      last = now;
      previous = task.loaded;
    }
  };
}

async function uploadChunks(task, metadata) {
  const { file, signal } = task;
  const progress = recordProgress(task);
  let uploadId;
  const uploader = new ChunkedUploader({
    file,
    chunkSize: CHUNK_SIZE,
    onChunkHashProgress: value => { task.checked = value; },
    onUploading: () => { task.phase = 'uploading'; },
    onProgress: (_, loaded) => progress(loaded),
    checkUploadedChunks: async () => {
      task.ensureCurrent();
      const response = await submissionApi.checkUploadedChunks({ ...metadata, uploadId });
      return response.uploadedChunks;
    },
    uploadChunk: async (chunk, report) => {
      task.ensureCurrent();
      await submissionApi.uploadSubmissionChunk({
        ...metadata, uploadId, fileHash: uploader.fileHash, totalChunks: uploader.chunks.length,
        chunk: chunk.blob, chunkHash: chunk.hash, index: chunk.index,
        onUploadProgress: ({ loaded, total }) => report(loaded * 100 / (total || chunk.size)),
      });
    },
  });

  const cancel = () => uploader.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const { fileHash, chunks } = await uploader.init();
    task.ensureCurrent();
    task.phase = 'checking';
    const layout = { ...metadata, fileHash, totalChunks: chunks.length };
    const session = await submissionApi.createUploadSession({
      ...layout, fileSize: file.size, chunkSize: CHUNK_SIZE,
    });
    uploadId = session.uploadId;
    task.ensureCurrent();
    await uploader.start();
    task.ensureCurrent();
    task.phase = 'merging';
    const response = await submissionApi.mergeSubmissionChunks({
      ...layout, uploadId, timeout: MERGE_TIMEOUT,
    });
    return { fileHash, response };
  } finally {
    signal.removeEventListener('abort', cancel);
    uploader.destroy();
  }
}

async function uploadDirect(task, metadata) {
  const file = task.file;
  const fileHash = await computeFileFingerprint(file);
  task.ensureCurrent();
  task.phase = 'uploading';
  const progress = recordProgress(task);
  const response = await submissionApi.uploadSubmissionDirect({
    ...metadata, file, fileHash,
    onUploadProgress: ({ loaded, total }) => progress(Math.floor(file.size * loaded / (total || file.size))),
  });
  return { fileHash, response };
}

// 后台上传只依赖当前任务，不捕获组件实例或切页后的表单。
export async function transferSubmissionFile(task, projectId, fileType) {
  const { file, signal } = task;
  const metadata = { projectId, fileType, fileName: file.name, signal };
  const transfer = file.size <= DIRECT_LIMIT ? uploadDirect : uploadChunks;
  const { fileHash, response } = await transfer(task, metadata);
  task.ensureCurrent();
  const result = normalizeUploadedSubmissionFile(response);
  if (String(result.projectId) !== projectId || result.fileType !== fileType || result.hash !== fileHash
    || result.size !== file.size || !result.path || !result.originalName || !result.receipt) {
    throw new Error('上传回执与文件不一致，请重试上传');
  }
  return result;
}
