const DEFAULT_PROJECT_FILE_TYPES = ['zip', 'rar', '7z'];
const DEFAULT_PPT_FILE_TYPES = ['ppt', 'pptx', 'pdf'];
const DEFAULT_PROJECT_FILE_MAX_SIZE = 500 * 1024 * 1024;
const DEFAULT_PPT_FILE_MAX_SIZE = 100 * 1024 * 1024;

export const SUBMISSION_PPT_MODE_LABELS = {
  REQUIRED: '必交',
  OPTIONAL: '选交',
  DISABLED: '不收取',
};

const normalizePptMode = (value) =>
  value === 'OPTIONAL' || value === 'DISABLED' ? value : 'REQUIRED';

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

const toNumber = (value, fallback) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
};

export const normalizeFileTypeList = (value, fallback = []) => {
  if (Array.isArray(value)) {
    return value
      .map((item) => String(item || '').trim().toLowerCase())
      .filter(Boolean);
  }

  if (typeof value === 'string') {
    return value
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);
  }

  return [...fallback];
};

export const serializeFileTypeList = (value, fallback = []) => {
  return normalizeFileTypeList(value, fallback).join(',');
};

export const normalizeProjectSubmissionConfig = (source = {}) => ({
  allowSubmission: Boolean(pickFirstDefined(source, ['allowSubmission', 'allow_submission'], false)),
  submissionStartDate: pickFirstDefined(source, ['submissionStartDate', 'submission_start_date'], null),
  submissionEndDate: pickFirstDefined(source, ['submissionEndDate', 'submission_end_date'], null),
  submissionFileTypes: normalizeFileTypeList(
    pickFirstDefined(source, ['submissionFileTypes', 'submission_file_types']),
    DEFAULT_PROJECT_FILE_TYPES
  ),
  submissionPptMode: normalizePptMode(pickFirstDefined(source, ['submissionPptMode', 'submission_ppt_mode'])),
  submissionPptTypes: normalizeFileTypeList(
    pickFirstDefined(source, ['submissionPptTypes', 'submission_ppt_types']),
    DEFAULT_PPT_FILE_TYPES
  ),
  submissionMaxSize: toNumber(
    pickFirstDefined(source, ['submissionMaxSize', 'submission_max_size']),
    DEFAULT_PROJECT_FILE_MAX_SIZE
  ),
  submissionPptMaxSize: toNumber(
    pickFirstDefined(source, ['submissionPptMaxSize', 'submission_ppt_max_size']),
    DEFAULT_PPT_FILE_MAX_SIZE
  ),
  submissionRequired: Boolean(pickFirstDefined(source, ['submissionRequired', 'submission_required'], false)),
  enableAiScoring: Boolean(pickFirstDefined(source, ['enableAiScoring', 'enable_ai_scoring'], false)),
  enableResubmit: Boolean(pickFirstDefined(source, ['enableResubmit', 'enable_resubmit'], true)),
});

export const buildSubmissionConfigPayload = (source = {}) => {
  const config = normalizeProjectSubmissionConfig(source);
  if (config.submissionPptMode === 'DISABLED') {
    if (!config.submissionPptTypes.length) config.submissionPptTypes = DEFAULT_PPT_FILE_TYPES;
    if (config.submissionPptMaxSize <= 0) config.submissionPptMaxSize = DEFAULT_PPT_FILE_MAX_SIZE;
  }

  return {
    ...config,
    submissionStartDate: config.submissionStartDate || null,
    submissionEndDate: config.submissionEndDate || null,
    submissionFileTypes: config.submissionFileTypes.join(','),
    submissionPptTypes: config.submissionPptTypes.join(','),
  };
};

export {
  DEFAULT_PROJECT_FILE_TYPES,
  DEFAULT_PPT_FILE_TYPES,
  DEFAULT_PROJECT_FILE_MAX_SIZE,
  DEFAULT_PPT_FILE_MAX_SIZE,
};
