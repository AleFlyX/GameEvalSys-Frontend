export const AI_SCORE_PENDING_STATUSES = ['QUEUED', 'GENERATING'];

const STATUS_VALUES = ['QUEUED', 'GENERATING', 'READY', 'FAILED'];

const ERROR_MESSAGES = {
  AI_QUEUE_FULL: 'AI 评分队列已满，请稍后再试或使用人工评分。',
  AI_QUOTA_EXCEEDED: '今日 AI 评分额度已用完，请使用人工评分或稍后再试。',
  AI_TIMEOUT: 'AI 评分超时，请使用人工评分。',
  AI_OUTPUT_TRUNCATED: 'AI 评分输出已截断，请使用人工评分，并联系管理员检查作业评分输出上限。',
  AI_OUTPUT_INVALID: 'AI 评分结果未通过校验，请使用人工评分。',
  AI_SOURCE_UNAVAILABLE: '服务暂时无法读取上传文件，请使用人工评分。',
  AI_SOURCE_UNVERIFIED: '上传文件与提交记录不一致，无法进行 AI 评分。',
  AI_SOURCE_EMPTY: '上传文件中没有可读取的文本内容，无法进行 AI 评分。',
  AI_SOURCE_UNSUPPORTED: '当前文件格式不支持 AI 评分，请使用人工评分。',
  AI_SOURCE_LIMIT: '文件内容超出 AI 评分限制，请使用人工评分。',
  AI_RUBRIC_UNAVAILABLE: '项目尚未配置可用的评分指标，无法进行 AI 评分。',
  AI_ACCESS_REVOKED: '当前提交或 AI 评分配置已变更，未生成 AI 评分。',
  AI_USAGE_UNKNOWN: 'AI 用量状态未知，本次未发布评分结果。',
};

/**
 * 后端 AI 评分接口可能返回 null（无任务）、排队/生成中、失败或就绪状态。
 * @param {object|null|undefined} score
 * @returns {'EMPTY'|'QUEUED'|'GENERATING'|'READY'|'FAILED'}
 */
export const resolveAiScoreState = (score) => {
  if (!score || typeof score !== 'object') return 'EMPTY';
  const status = String(score.status || '').toUpperCase();
  if (STATUS_VALUES.includes(status)) return status;
  if (score.totalScore !== null && score.totalScore !== undefined) return 'READY';
  return 'EMPTY';
};

export const isAiScorePending = (score) => AI_SCORE_PENDING_STATUSES.includes(resolveAiScoreState(score));

const validId = (id) => typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id) &&
  (id.length < 19 || id <= '9223372036854775807');

// 旧后端不返回任务编号和提交次数，只读展示原有评分。
export const isAiScoreVersionMismatch = (score, record) => {
  if (!score || (score.runId == null && score.submitCount == null)) return false;
  return score.submissionId !== record.id || !Number.isInteger(score.submitCount) ||
    score.submitCount !== record.submitCount;
};

export const canRetryAiScore = (score, submissionId = score?.submissionId) =>
  score?.status === 'FAILED' && score.retryable === true && validId(score.runId) &&
  validId(submissionId) && (score.submissionId == null || score.submissionId === submissionId) &&
  !['AI_USAGE_UNKNOWN', 'AI_ACCESS_REVOKED'].includes(String(score.errorCode || '').toUpperCase());

export const isQueuedRetry = (score, submissionId, previousRunId) =>
  score?.status === 'QUEUED' && score.submissionId === submissionId &&
  validId(score.runId) && score.runId !== previousRunId;

export const hasPendingAiScore = (scores) =>
  Array.isArray(scores) && scores.some((score) => isAiScorePending(score));

export const aiScoreErrorMessage = (errorCode, retryable = false) => {
  const code = String(errorCode || '').toUpperCase();
  if (code === 'AI_SOURCE_LIMIT' && retryable) {
    return '上次评分时文件内容超出处理限制。可以重试，也可以直接人工评分。';
  }
  return ERROR_MESSAGES[code] || 'AI 评分暂不可用，请使用人工评分。';
};

export const aiScoreStatusTag = (score) => {
  const state = resolveAiScoreState(score);
  if (state === 'READY') return { type: 'success', label: '已生成' };
  if (state === 'FAILED') return { type: 'danger', label: '生成失败' };
  if (state === 'QUEUED') return { type: 'info', label: '排队中' };
  if (state === 'GENERATING') return { type: 'warning', label: '生成中' };
  return { type: 'info', label: '暂无' };
};
