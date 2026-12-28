import axios from "axios";
import service from "@/utils/request";
import { normalizeProjectSubmissionConfig } from "@/utils/submission";

const ACCESS_TOKEN_KEY = "accessToken";
const LEGACY_TOKEN_KEY = "token";

const uploadClient = axios.create({
  baseURL: import.meta.env.VITE_UPLOAD_BASE_URL || "/api/upload",
  timeout: 5 * 60 * 1000,
});

function getAccessToken() {
  return localStorage.getItem(ACCESS_TOKEN_KEY) || localStorage.getItem(LEGACY_TOKEN_KEY) || "";
}

uploadClient.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
}, undefined, { synchronous: true });

uploadClient.interceptors.response.use(
  (response) => response.data,
  (error) => {
    const message = error.code === 'ECONNABORTED'
      ? '文件处理超时，请稍后重试'
      : error.response?.data?.message || error.message || '上传失败';
    error.message = message;
    return Promise.reject(error);
  }
);

/**
 * 检查对象中指定的键是否存在，并返回第一个定义的值，如果都不存在则返回默认值
 * @param {Object} source - 要检查的对象
 * @param {*} keys - 要检查的键数组
 * @param {*} fallback - 如果所有键都不存在时返回的默认值
 * @returns
 */
const pickFirstDefined = (source, keys, fallback = undefined) => {
  if (!source || typeof source !== 'object') {
    return fallback;
  }

  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null) {
      return source[key];
    }
  }

  return fallback;
};

/**
 * 将值转换为可为空的数字
 * @param {*} value - 要转换的值
 * @returns {number|null} - 转换后的数字或 null
 */
const toNullableNumber = (value) => {
  if (value === '' || value === null || value === undefined) {
    return null;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
};

/**
 * 规范项目提交配置
 * @param {Object} project - 项目对象
 * @returns {Object} - 正常化后的项目提交配置
 */
export const normalizeSubmissionProject = (project = {}) => {
  const submissionConfig = normalizeProjectSubmissionConfig(project);
  return {
    id: pickFirstDefined(project, ['id']),
    name: pickFirstDefined(project, ['name', 'projectName', 'project_name'], ''),
    status: pickFirstDefined(project, ['status'], ''),
    ...submissionConfig,
  };
};

/**
 * 规范提交记录
 * @param {Object} record - 提交记录对象
 * @returns {Object} - 正常化后的提交记录
 */
export const normalizeSubmissionRecord = (record = {}) => ({
  aiSummary: record.aiSummary ?? null,
  id: pickFirstDefined(record, ['id']),
  projectId: pickFirstDefined(record, ['projectId', 'project_id']),
  projectName: pickFirstDefined(record, ['projectName', 'project_name', 'name'], ''),
  userId: pickFirstDefined(record, ['userId', 'user_id']),
  userName: pickFirstDefined(record, ['userName', 'user_name', 'submitterName', 'submitter_name'], ''),
  description: pickFirstDefined(record, ['description'], ''),
  status: pickFirstDefined(record, ['status'], 'pending'),
  submitCount: toNullableNumber(pickFirstDefined(record, ['submitCount', 'submit_count'])) || 1,
  createdAt: pickFirstDefined(record, ['createdAt', 'created_at', 'submitTime', 'submit_time'], ''),
  updatedAt: pickFirstDefined(record, ['updatedAt', 'updated_at', 'reviewedAt', 'reviewed_at'], ''),
  finalScore: toNullableNumber(pickFirstDefined(record, ['finalScore', 'final_score', 'score'])),
  totalScore: toNullableNumber(pickFirstDefined(record, ['totalScore', 'total_score'])),
  reviewComment: pickFirstDefined(record, ['reviewComment', 'review_comment', 'comment'], ''),
  reviewerId: pickFirstDefined(record, ['reviewerId', 'reviewer_id']),
  gradingStandardId: pickFirstDefined(record, ['gradingStandardId', 'grading_standard_id']),
  filePath: pickFirstDefined(record, ['filePath', 'file_path'], ''),
  fileHash: pickFirstDefined(record, ['fileHash', 'file_hash'], ''),
  fileSize: toNullableNumber(pickFirstDefined(record, ['fileSize', 'file_size'])),
  fileOriginalName: pickFirstDefined(record, ['fileOriginalName', 'file_original_name'], ''),
  pptPath: pickFirstDefined(record, ['pptPath', 'ppt_path'], ''),
  pptHash: pickFirstDefined(record, ['pptHash', 'ppt_hash'], ''),
  pptSize: toNullableNumber(pickFirstDefined(record, ['pptSize', 'ppt_size'])),
  pptOriginalName: pickFirstDefined(record, ['pptOriginalName', 'ppt_original_name'], ''),
});

/**
 * 规范提交分数
 * @param {Object} score - 提交分数对象
 * @returns {Object} - 规范化后的提交分数
 */
export const normalizeSubmissionScore = (score = {}) => ({
  id: pickFirstDefined(score, ['id']),
  submissionId: pickFirstDefined(score, ['submissionId', 'submission_id']),
  submitCount: score.submitCount ?? null,
  gradingStandardId: pickFirstDefined(score, ['gradingStandardId', 'grading_standard_id']),
  scorerType: pickFirstDefined(score, ['scorerType', 'scorer_type'], 'teacher'),
  scorerId: pickFirstDefined(score, ['scorerId', 'scorer_id']),
  totalScore: toNullableNumber(pickFirstDefined(score, ['totalScore', 'total_score'])),
  maxScore: toNullableNumber(pickFirstDefined(score, ['maxScore', 'max_score'])),
  comment: pickFirstDefined(score, ['comment', 'reviewComment', 'review_comment'], ''),
  aiConfidence: toNullableNumber(pickFirstDefined(score, ['aiConfidence', 'ai_confidence'])),
  aiReasoning: pickFirstDefined(score, ['aiReasoning', 'ai_reasoning'], ''),
  isFinal: Boolean(pickFirstDefined(score, ['isFinal', 'is_final'], false)),
  status: pickFirstDefined(score, ['status'], ''),
  errorCode: pickFirstDefined(score, ['errorCode', 'error_code'], ''),
  runId: typeof score.runId === 'string' ? score.runId : null,
  retryable: score.retryable === true,
  dimensionScores: Array.isArray(pickFirstDefined(score, ['dimensionScores', 'dimension_scores'], []))
    ? pickFirstDefined(score, ['dimensionScores', 'dimension_scores'], [])
    : [],
});

/**
 * 规范已上传的提交文件
 * @param {Object} file
 * @returns {Object}
 */
export const normalizeUploadedSubmissionFile = (file = {}) => ({
  id: pickFirstDefined(file, ['fileId', 'id']),
  name: pickFirstDefined(file, ['fileName', 'name'], ''),
  path: pickFirstDefined(file, ['filePath', 'path'], ''),
  hash: pickFirstDefined(file, ['fileHash', 'hash'], ''),
  size: toNullableNumber(pickFirstDefined(file, ['size', 'fileSize', 'file_size'])) || 0,
  originalName: pickFirstDefined(file, ['originalFileName', 'fileOriginalName', 'originalName'], ''),
  fileType: pickFirstDefined(file, ['fileType'], ''),
  projectId: pickFirstDefined(file, ['projectId', 'project_id']),
  uploadId: pickFirstDefined(file, ['uploadId', 'upload_id']),
  receipt: pickFirstDefined(file, ['fileReceipt', 'receipt'], ''),
  receiptExpiresAt: pickFirstDefined(file, ['receiptExpiresAt', 'receipt_expires_at']),
});

/**
 * 将上传的元数据附加到 FormData 对象中
 * @param {FormData} formData
 * @param {Object} params
 */
const appendUploadMeta = (formData, params) => {
  if (params.uploadId) {
    formData.append('uploadId', params.uploadId);
  }
  formData.append('fileHash', params.fileHash);
  formData.append('fileName', params.fileName);
  formData.append('fileType', params.fileType);
  formData.append('projectId', params.projectId);
};

export const createUploadSession = ({
  fileHash,
  fileName,
  fileType,
  projectId,
  fileSize,
  chunkSize,
  totalChunks,
  signal,
}) => {
  return uploadClient.post('/session', {
    fileHash,
    fileName,
    fileType,
    projectId,
    fileSize,
    chunkSize,
    totalChunks,
  }, { signal });
};

/**
 * 检查已上传的分片
 * @param {object} param0 - 参数对象
 * @param {string} param0.fileHash - 文件的哈希值，用于唯一标识文件
 * @param {number} param0.totalChunks - 总分块数
 * @returns {Promise}
 */
export const checkUploadedChunks = ({ uploadId, projectId, fileType, signal }) => {
  return uploadClient.get('/check', {
    signal,
    params: { uploadId, projectId, fileType },
  });
};

/**
 * 上传提交分片
 * @param {Object} param0 - 参数对象
 * @param {Blob} param0.chunk - 分片数据
 * @param {string} param0.chunkHash - 分片哈希值
 * @param {string} param0.fileHash - 文件哈希值
 * @param {number} param0.index - 分片索引
 * @param {number} param0.totalChunks - 总分片数
 * @param {string} param0.fileName - 文件名
 * @param {string} param0.fileType - 文件类型
 * @returns {Promise}
 */
export const uploadSubmissionChunk = ({
  chunk,
  chunkHash,
  uploadId,
  fileHash,
  index,
  totalChunks,
  fileName,
  fileType,
  projectId,
  onUploadProgress,
  signal,
}) => {
  const formData = new FormData();
  formData.append('chunk', chunk, fileName);
  formData.append('chunkHash', chunkHash);
  formData.append('index', index);
  formData.append('totalChunks', totalChunks);
  appendUploadMeta(formData, { uploadId, fileHash, fileName, fileType, projectId });

  return uploadClient.post('/chunk', formData, { onUploadProgress, signal });
};

/**
 * 直接上传提交文件
 * @param {Object} param0
 * @returns {Promise}
 */
export const uploadSubmissionDirect = ({
  file,
  fileHash,
  fileName = file?.name,
  fileType,
  projectId,
  onUploadProgress,
  signal,
}) => {
  const formData = new FormData();
  formData.append('file', file, fileName);
  appendUploadMeta(formData, { fileHash, fileName, fileType, projectId });

  return uploadClient.post('/direct', formData, { onUploadProgress, signal });
};

/**
 * 合并提交分片
 * @param {Object} param0
 * @param {string} param0.fileHash - 文件哈希值
 * @param {string} param0.fileName - 文件名
 * @param {string} param0.fileType - 文件类型
 * @param {string} param0.projectId - 项目ID
 * @param {number} param0.totalChunks - 总分片数
 * @param {number} param0.timeout - 请求超时时间（毫秒） 
 * @returns 
 */
export const mergeSubmissionChunks = ({
  uploadId,
  fileHash,
  fileName,
  fileType,
  projectId,
  totalChunks,
  timeout,
  signal,
}) => {
  return uploadClient.post('/merge', {
    uploadId,
    fileHash,
    fileName,
    fileType,
    projectId,
    totalChunks,
  }, { timeout, signal });
};

export const normalizeSubmissionStats = (stats = {}) => ({
  total: toNullableNumber(pickFirstDefined(stats, ['total', 'totalSubmissions', 'total_submissions'])) || 0,
  pending: toNullableNumber(pickFirstDefined(stats, ['pending', 'pendingCount', 'pending_count'])) || 0,
  scoring: toNullableNumber(pickFirstDefined(stats, ['scoring', 'scoringCount', 'scoring_count'])) || 0,
  scored: toNullableNumber(pickFirstDefined(stats, ['scored', 'scoredCount', 'scored_count'])) || 0,
  returned: toNullableNumber(pickFirstDefined(stats, ['returned', 'returnedCount', 'returned_count'])) || 0,
  averageScore: toNullableNumber(pickFirstDefined(stats, ['averageScore', 'average_score', 'avgScore', 'avg_score'])),
});

export const getMySubmissionProjects = () => {
  return service.get('/submissions/my/projects');
};

export const getMySubmission = (projectId) => {
  return service.get('/submissions/my', { params: { projectId } });
};

export const createSubmission = (params) => {
  return service.post('/submissions', params);
};

export const getMySubmissionHistory = (params = {}) => {
  const defaultParams = { page: 1, size: 10, ...params };
  return service.get('/submissions/my/history', { params: defaultParams });
};

export const getMySubmissionScore = (submissionId) => {
  return service.get('/submissions/my/score', { params: { submissionId } });
};

export const getSubmissionList = (params = {}) => {
  const defaultParams = { page: 1, size: 10, ...params };
  return service.get('/submissions', { params: defaultParams });
};

export const getSubmissionStats = (params = {}) => {
  return service.get('/submissions/stats', { params });
};

export const exportSubmissions = (params = {}) => {
  return service.get('/submissions/export', { params, responseType: 'blob' });
};

export const getGradingSubmissionList = (params = {}) => {
  const defaultParams = { page: 1, size: 10, ...params };
  return service.get('/submissions/grading-list', { params: defaultParams });
};

export function getSubmissionFile(path, isSessionCurrent) {
  return service.get(path, {
    responseType: 'blob', timeout: 300000, handleErrorLocally: true, isSessionCurrent,
  });
}

export const getSubmissionDetail = (submissionId) => {
  return service.get(`/submissions/${submissionId}`);
};

export const getSubmissionAiScore = (submissionId) => {
  return service.get(`/submissions/${submissionId}/ai-score`);
};

export const retrySubmissionAiScore = (submissionId, runId, isSessionCurrent) => {
  return service.post(`/submissions/${submissionId}/ai-score/retry`, { runId }, {
    isSessionCurrent, handleErrorLocally: true,
  });
};

export const submitSubmissionScore = (submissionId, params, isSessionCurrent) => {
  return service.post(`/submissions/${submissionId}/score`, params, { isSessionCurrent });
};

export const finalizeSubmissionScore = (submissionId, params = {}, isSessionCurrent) => {
  return service.put(`/submissions/${submissionId}/score/finalize`, params, { isSessionCurrent });
};

export const returnSubmission = (submissionId, params) => {
  return service.post(`/submissions/${submissionId}/return`, params);
};

export const getGradingStats = (params = {}) => {
  return service.get('/submissions/grading-stats', { params });
};

export const submissionApi = {
  getMySubmissionProjects,
  getMySubmission,
  createSubmission,
  getMySubmissionHistory,
  getMySubmissionScore,
  getSubmissionList,
  getSubmissionStats,
  exportSubmissions,
  getGradingSubmissionList,
  getSubmissionDetail,
  getSubmissionAiScore,
  retrySubmissionAiScore,
  submitSubmissionScore,
  finalizeSubmissionScore,
  returnSubmission,
  getGradingStats,
  checkUploadedChunks,
  createUploadSession,
  uploadSubmissionChunk,
  uploadSubmissionDirect,
  mergeSubmissionChunks,
};
