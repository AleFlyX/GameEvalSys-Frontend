/**
 * AI 配置领域规则（纯函数，不依赖 Vue / 请求层）
 *
 * - normalizeAiSettings：把 GET/PUT /admin/ai-settings 的响应整理为只读展示模型
 * - createAiSettingsForm：生成可编辑表单模型（永远不预填 API Key）
 * - validateAiSettings：保存前的前端校验（返回字段级错误与中文提示）
 * - buildAiSettingsPayload：构造 PUT 请求体，仅包含可写字段
 * - describeAiReadiness：根据最近保存后的 runtime 标记与当前配置解释就绪状态
 * - extractAiSettingsError：兼容 HTTP 错误与 HTTP 200 业务错误码的报错提取
 *
 * 安全约定：本模块不会把 API Key 写入日志或展示模型；GET 响应中即使携带
 * 非预期的 apiKey 字段也会被丢弃。
 */

/** 仅替换请求和处理上限，保留开关、预算、鉴权与队列配置。 */
export const AI_RECOMMENDED_LIMITS = Object.freeze({
  maxOutputTokens: 8192,
  timeoutSeconds: 90,
  rubricBriefMaxChars: 8000,
  reviewMaxOutputTokens: 256,
  reviewTimeoutSeconds: 30,
  reportMaxOutputTokens: 512,
  reportTimeoutSeconds: 30,
  reportLeaseSeconds: 60,
  submissionMaxOutputTokens: 8192,
  submissionTimeoutSeconds: 120,
  submissionMaterialMaxChars: 32000,
  submissionLeaseSeconds: 150,
});

export const AI_SETTINGS_DEFAULTS = Object.freeze({
  source: "database",
  revision: 0,
  updatedBy: null,
  updatedByName: null,
  updatedAt: null,
  // 缺少字段时按“关闭”处理，避免旧响应意外开启任何能力。
  enabled: false,
  rubricEnabled: false,
  reviewEnabled: false,
  reportEnabled: false,
  submissionEnabled: false,
  provider: "deepseek",
  endpoint: "",
  model: "",
  apiKeyConfigured: false,
  apiKeySource: "none",
  dailyTokens: 30000,
  reviewDailyTokens: 20000,
  reportDailyTokens: 50000,
  submissionDailyTokens: 50000,
  requestsPerMinute: 4,
  ...AI_RECOMMENDED_LIMITS,
  reportWorkerEnabled: false,
  reportWorkers: 1,
  reportQueueLimit: 100,
  submissionWorkerEnabled: false,
  submissionWorkers: 1,
  submissionQueueLimit: 100,
  submissionUploadDir: "",
});

export const AI_SETTINGS_LIMITS = Object.freeze({
  tokenBudget: Object.freeze({ min: 0, max: 2_000_000_000 }),
  requestsPerMinute: Object.freeze({ min: 1, max: 1000 }),
  maxOutputTokens: Object.freeze({ min: 1, max: 32768 }),
  timeoutSeconds: Object.freeze({ min: 1, max: 100 }),
  legacyTimeoutSeconds: Object.freeze({ min: 1, max: 25 }),
  reviewTimeoutSeconds: Object.freeze({ min: 1, max: 30 }),
  reportTimeoutSeconds: Object.freeze({ min: 1, max: 300 }),
  submissionTimeoutSeconds: Object.freeze({ min: 1, max: 300 }),
  rubricBriefMaxChars: Object.freeze({ min: 20, max: 8000 }),
  submissionMaterialMaxChars: Object.freeze({ min: 2000, max: 64000 }),
  workers: Object.freeze({ min: 1, max: 16 }),
  queueLimit: Object.freeze({ min: 1, max: 10000 }),
  leaseSeconds: Object.freeze({ min: 6, max: 600 }),
});

export const AI_LEASE_TIMEOUT_BUFFER_SECONDS = 5;
export const AI_API_KEY_MIN_LENGTH = 8;
export const AI_API_KEY_MAX_LENGTH = 512;
export const AI_ENDPOINT_MAX_LENGTH = 512;
export const AI_MODEL_MAX_LENGTH = 128;
/** 8–512 位可打印、非空白 ASCII 字符。 */
export const AI_API_KEY_PATTERN = /^[\x21-\x7e]{8,512}$/;

/**
 * 四类 AI 能力与开关 / 预算 / 就绪字段的映射。
 * 页面与校验共用，避免各处硬编码字段名。
 */
export const AI_FEATURES = Object.freeze([
  Object.freeze({
    key: "rubric",
    outputField: "maxOutputTokens",
    timeoutField: "timeoutSeconds",
    label: "打分标准 AI 草稿与调整",
    shortLabel: "标准草稿/调整",
    switchField: "rubricEnabled",
    budgetField: "dailyTokens",
    budgetLabel: "标准草稿/调整每日 Token 预算",
    runtimeField: "rubricDraft",
    workerEnabledField: null,
    leaseField: null,
    workerLabel: null,
  }),
  Object.freeze({
    key: "review",
    outputField: "reviewMaxOutputTokens",
    timeoutField: "reviewTimeoutSeconds",
    label: "评审 AI 复核",
    shortLabel: "评审复核",
    switchField: "reviewEnabled",
    budgetField: "reviewDailyTokens",
    budgetLabel: "评审复核每日 Token 预算",
    runtimeField: "review",
    workerEnabledField: null,
    leaseField: null,
    workerLabel: null,
  }),
  Object.freeze({
    key: "report",
    outputField: "reportMaxOutputTokens",
    timeoutField: "reportTimeoutSeconds",
    label: "AI 统计报告",
    shortLabel: "统计报告",
    switchField: "reportEnabled",
    budgetField: "reportDailyTokens",
    budgetLabel: "统计报告每日 Token 预算",
    runtimeField: "report",
    workerEnabledField: "reportWorkerEnabled",
    leaseField: "reportLeaseSeconds",
    workerLabel: "报告后台任务",
  }),
  Object.freeze({
    key: "submission",
    outputField: "submissionMaxOutputTokens",
    timeoutField: "submissionTimeoutSeconds",
    label: "作业 AI 参考评分",
    shortLabel: "作业参考评分",
    switchField: "submissionEnabled",
    budgetField: "submissionDailyTokens",
    budgetLabel: "作业评分每日 Token 预算",
    runtimeField: "submission",
    workerEnabledField: "submissionWorkerEnabled",
    leaseField: "submissionLeaseSeconds",
    workerLabel: "作业评分后台任务",
  }),
]);

const FEATURE_BY_KEY = Object.freeze(
  Object.fromEntries(AI_FEATURES.map((feature) => [feature.key, feature])),
);

const BUSINESS_LIMIT_FIELDS = [
  "reportMaxOutputTokens", "reportTimeoutSeconds",
  "reviewMaxOutputTokens", "reviewTimeoutSeconds",
  "submissionMaxOutputTokens", "submissionTimeoutSeconds",
  "rubricBriefMaxChars", "submissionMaterialMaxChars",
];

export function supportsFeatureLimits(settings) {
  return BUSINESS_LIMIT_FIELDS.every((field) => settings?.[field] != null);
}

function featureLimits(source) {
  const values = {};
  for (const field of BUSINESS_LIMIT_FIELDS) {
    // 旧服务只提供共享的输出与超时，不能把推荐值误报为已保存值。
    const fallback = field.endsWith("TimeoutSeconds") ? source.timeoutSeconds
      : field.endsWith("MaxOutputTokens") ? source.maxOutputTokens : undefined;
    values[field] = toNumber(source[field], toNumber(fallback, AI_SETTINGS_DEFAULTS[field]));
  }
  return values;
}

/** 可编辑表单字段（顺序与表单/校验提示一致）。 */
export const AI_EDITABLE_FORM_FIELDS = Object.freeze([
  "enabled",
  "rubricEnabled",
  "reviewEnabled",
  "reportEnabled",
  "submissionEnabled",
  "endpoint",
  "model",
  "apiKey",
  "dailyTokens",
  "reviewDailyTokens",
  "reportDailyTokens",
  "submissionDailyTokens",
  "requestsPerMinute",
  "maxOutputTokens",
  "timeoutSeconds",
  ...BUSINESS_LIMIT_FIELDS,
  "reportWorkerEnabled",
  "reportWorkers",
  "reportLeaseSeconds",
  "reportQueueLimit",
  "submissionWorkerEnabled",
  "submissionWorkers",
  "submissionLeaseSeconds",
  "submissionQueueLimit",
]);

const AI_FORM_FIELD_KEYS = new Set(AI_EDITABLE_FORM_FIELDS);

/** 只读字段：GET 响应会带、PUT 请求体不得携带。 */
export const AI_READONLY_FIELDS = Object.freeze([
  "source",
  "revision",
  "updatedBy",
  "updatedByName",
  "updatedAt",
  "provider",
  "apiKeyConfigured",
  "apiKeySource",
  "submissionUploadDir",
  "runtime",
]);

const NUMBER_FIELD_SPECS = Object.freeze([
  {
    field: "dailyTokens",
    label: "标准草稿/调整每日 Token 预算",
    ...AI_SETTINGS_LIMITS.tokenBudget,
    featureKey: "rubric",
  },
  {
    field: "reviewDailyTokens",
    label: "评审复核每日 Token 预算",
    ...AI_SETTINGS_LIMITS.tokenBudget,
    featureKey: "review",
  },
  {
    field: "reportDailyTokens",
    label: "统计报告每日 Token 预算",
    ...AI_SETTINGS_LIMITS.tokenBudget,
    featureKey: "report",
  },
  {
    field: "submissionDailyTokens",
    label: "作业评分每日 Token 预算",
    ...AI_SETTINGS_LIMITS.tokenBudget,
    featureKey: "submission",
  },
  {
    field: "requestsPerMinute",
    label: "每分钟请求上限",
    ...AI_SETTINGS_LIMITS.requestsPerMinute,
  },
  ...AI_FEATURES.flatMap((feature) => [
    {
      field: feature.outputField,
      label: feature.shortLabel + "单次最大输出 Token",
      ...AI_SETTINGS_LIMITS.maxOutputTokens,
    },
    {
      field: feature.timeoutField,
      label: feature.shortLabel + "请求超时时间（秒）",
      ...AI_SETTINGS_LIMITS[feature.timeoutField],
    },
  ]),
  { field: "rubricBriefMaxChars", label: "课程简述字数上限", ...AI_SETTINGS_LIMITS.rubricBriefMaxChars },
  { field: "submissionMaterialMaxChars", label: "作业材料字符上限", ...AI_SETTINGS_LIMITS.submissionMaterialMaxChars },
  {
    field: "reportWorkers",
    label: "报告任务 Worker 数量",
    ...AI_SETTINGS_LIMITS.workers,
  },
  {
    field: "reportLeaseSeconds",
    label: "报告任务租约时长（秒）",
    ...AI_SETTINGS_LIMITS.leaseSeconds,
    leaseOfFeatureKey: "report",
  },
  {
    field: "reportQueueLimit",
    label: "报告任务队列上限",
    ...AI_SETTINGS_LIMITS.queueLimit,
  },
  {
    field: "submissionWorkers",
    label: "作业评分任务 Worker 数量",
    ...AI_SETTINGS_LIMITS.workers,
  },
  {
    field: "submissionLeaseSeconds",
    label: "作业评分任务租约时长（秒）",
    ...AI_SETTINGS_LIMITS.leaseSeconds,
    leaseOfFeatureKey: "submission",
  },
  {
    field: "submissionQueueLimit",
    label: "作业评分任务队列上限",
    ...AI_SETTINGS_LIMITS.queueLimit,
  },
]);

const NUMERIC_FIELD_NAMES = Object.freeze(
  NUMBER_FIELD_SPECS.map((spec) => spec.field),
);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function trimText(value) {
  return typeof value === "string" ? value.trim() : "";
}

/** 是否包含空白或 ASCII 控制字符（避免在正则中直接书写控制字符范围）。 */
function hasWhitespaceOrControlChars(value) {
  if (/\s/.test(value)) return true;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function toBool(value, fallback = false) {
  return typeof value === "boolean" ? value : fallback;
}

/** 读取有限数字（兼容数字与数字字符串），无法读取时回退。 */
function toNumber(value, fallback) {
  if (typeof value === "number") return Number.isFinite(value) ? value : fallback;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

/** 读取有限整数；不允许小数、空值或布尔值。 */
function toInteger(value) {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  return Number.isInteger(parsed) ? parsed : null;
}

/** 读取可空整数（如 updatedBy）。 */
function toNullableInteger(value) {
  const parsed = toInteger(value);
  return parsed !== null && parsed >= 0 ? parsed : null;
}

function toNullableText(value) {
  const text = trimText(value);
  return text || null;
}

function normalizeApiKeyInput(value) {
  return trimText(value);
}

function formatLimit(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function rangeErrorMessage(spec) {
  return `${spec.label}需为 ${formatLimit(spec.min)}–${formatLimit(spec.max)} 之间的整数`;
}

const API_KEY_FORMAT_MESSAGE = `API Key 需为 ${AI_API_KEY_MIN_LENGTH}–${AI_API_KEY_MAX_LENGTH} 位可打印 ASCII 字符，且不能包含空格或控制字符`;

function isValidApiKey(value) {
  return AI_API_KEY_PATTERN.test(value);
}

function isWithinRange(value, range) {
  return Number.isInteger(value) && value >= range.min && value <= range.max;
}

/**
 * 把 GET/PUT /admin/ai-settings 的响应 data 归一化为展示模型。
 * - 永不包含 apiKey；未预期字段被丢弃
 * - 缺失字段使用安全默认值（开关默认关闭、预算/限流使用契约默认值）
 * @param {*} raw
 * @returns {Object}
 */
export function normalizeAiSettings(raw) {
  const source = isPlainObject(raw) ? raw : {};
  const defaults = AI_SETTINGS_DEFAULTS;
  const runtime = isPlainObject(source.runtime) ? source.runtime : {};

  const declaredApiKeySource = ["database", "runtime", "none"].includes(source.apiKeySource)
    ? source.apiKeySource
    : null;
  const apiKeyConfigured =
    typeof source.apiKeyConfigured === "boolean"
      ? source.apiKeyConfigured
      : declaredApiKeySource !== null
        ? declaredApiKeySource !== "none"
        : false;
  const apiKeySource =
    declaredApiKeySource ?? (apiKeyConfigured ? "database" : "none");

  const revision = toInteger(source.revision);
  const updatedBy = toNullableInteger(source.updatedBy);

  return {
    source: source.source === "environment" ? "environment" : "database",
    revision: revision !== null && revision >= 0 ? revision : 0,
    updatedBy,
    updatedByName: toNullableText(source.updatedByName),
    updatedAt: toNullableText(source.updatedAt),
    enabled: toBool(source.enabled, defaults.enabled),
    rubricEnabled: toBool(source.rubricEnabled, defaults.rubricEnabled),
    reviewEnabled: toBool(source.reviewEnabled, defaults.reviewEnabled),
    reportEnabled: toBool(source.reportEnabled, defaults.reportEnabled),
    submissionEnabled: toBool(source.submissionEnabled, defaults.submissionEnabled),
    provider: trimText(source.provider) || defaults.provider,
    endpoint: trimText(source.endpoint),
    model: trimText(source.model),
    apiKeyConfigured,
    apiKeySource,
    dailyTokens: toNumber(source.dailyTokens, defaults.dailyTokens),
    reviewDailyTokens: toNumber(source.reviewDailyTokens, defaults.reviewDailyTokens),
    reportDailyTokens: toNumber(source.reportDailyTokens, defaults.reportDailyTokens),
    submissionDailyTokens: toNumber(
      source.submissionDailyTokens,
      defaults.submissionDailyTokens,
    ),
    requestsPerMinute: toNumber(source.requestsPerMinute, defaults.requestsPerMinute),
    maxOutputTokens: toNumber(source.maxOutputTokens, defaults.maxOutputTokens),
    timeoutSeconds: toNumber(source.timeoutSeconds, defaults.timeoutSeconds),
    ...featureLimits(source),
    reportWorkerEnabled: toBool(source.reportWorkerEnabled, defaults.reportWorkerEnabled),
    reportWorkers: toNumber(source.reportWorkers, defaults.reportWorkers),
    reportLeaseSeconds: toNumber(source.reportLeaseSeconds, defaults.reportLeaseSeconds),
    reportQueueLimit: toNumber(source.reportQueueLimit, defaults.reportQueueLimit),
    submissionWorkerEnabled: toBool(
      source.submissionWorkerEnabled,
      defaults.submissionWorkerEnabled,
    ),
    submissionWorkers: toNumber(source.submissionWorkers, defaults.submissionWorkers),
    submissionLeaseSeconds: toNumber(
      source.submissionLeaseSeconds,
      defaults.submissionLeaseSeconds,
    ),
    submissionQueueLimit: toNumber(
      source.submissionQueueLimit,
      defaults.submissionQueueLimit,
    ),
    submissionUploadDir: trimText(source.submissionUploadDir),
    runtime: {
      rubricDraft: toBool(runtime.rubricDraft, false),
      review: toBool(runtime.review, false),
      report: toBool(runtime.report, false),
      submission: toBool(runtime.submission, false),
    },
  };
}

/**
 * 生成可编辑表单模型。API Key 输入永远为空（服务端不会回显，也不允许预填）。
 * @param {*} settings 归一化后的设置或原始响应
 * @returns {Object}
 */
export function createAiSettingsForm(settings) {
  const normalized = normalizeAiSettings(settings);
  return Object.fromEntries(AI_EDITABLE_FORM_FIELDS.map((field) => [
    field, field === "apiKey" ? "" : normalized[field],
  ]));
}

/**
 * 构造 PUT /admin/ai-settings 请求体。
 * - 仅包含可写字段，绝不携带只读字段
 * - apiKey 仅在填写了非空内容时发送（去除首尾空白）；留空则省略，表示保持当前 Key 不变
 * @param {*} form
 * @returns {Object}
 */
export function buildAiSettingsPayload(form, { legacy = false } = {}) {
  const source = isPlainObject(form) ? form : {};
  const normalized = normalizeAiSettings(source);
  const payload = Object.fromEntries(AI_EDITABLE_FORM_FIELDS
    .filter((field) => field !== "apiKey" && !(legacy && BUSINESS_LIMIT_FIELDS.includes(field)))
    .map((field) => [field, normalized[field]]));
  const apiKey = normalizeApiKeyInput(source.apiKey);
  if (apiKey) payload.apiKey = apiKey;

  return payload;
}

function validateEndpointField(rawValue) {
  const value = trimText(rawValue);
  if (!value) return "请输入接口地址";
  if (value.length > AI_ENDPOINT_MAX_LENGTH) {
    return `接口地址长度不能超过 ${AI_ENDPOINT_MAX_LENGTH} 个字符`;
  }
  if (hasWhitespaceOrControlChars(value)) return "接口地址不能包含空白或控制字符";

  let url;
  try {
    url = new URL(value);
  } catch {
    return "接口地址格式不正确，请填写完整的 http:// 或 https:// Chat Completions 地址";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "接口地址必须以 http:// 或 https:// 开头";
  }
  if (!url.hostname) return "接口地址缺少主机名";
  if (url.username || url.password) return "接口地址不能包含用户名或密码";
  if (value.includes("?") || url.search) return "接口地址不能包含查询参数（?）";
  if (value.includes("#") || url.hash) return "接口地址不能包含片段（#）";
  return "";
}

function validateModelField(rawValue) {
  const value = trimText(rawValue);
  if (!value) return "请输入模型名称";
  if (value.length > AI_MODEL_MAX_LENGTH) {
    return `模型名称长度不能超过 ${AI_MODEL_MAX_LENGTH} 个字符`;
  }
  if (hasWhitespaceOrControlChars(value)) {
    return "模型名称不能包含空白或控制字符";
  }
  return "";
}

/**
 * 保存前校验。返回：
 * - valid：是否通过
 * - errors：字段 -> 中文错误消息（供输入框下方展示）
 * - messages：按表单字段顺序排列的错误消息列表（供顶部汇总）
 * - message：第一条错误消息
 *
 * @param {*} form 表单模型
 * @param {Object} [context]
 * @param {boolean} [context.apiKeyConfigured] 服务端已保存的 Key 是否可用（来自最近保存的状态）
 * @param {string} [context.apiKeySource] 未提供 apiKeyConfigured 时用于推断是否已有可用 Key
 */
export function validateAiSettings(form, context = {}) {
  const source = isPlainObject(form) ? form : {};
  const ctx = isPlainObject(context) ? context : {};
  const defaults = AI_SETTINGS_DEFAULTS;
  const errors = {};

  const endpointError = validateEndpointField(source.endpoint);
  if (endpointError) errors.endpoint = endpointError;

  const modelError = validateModelField(source.model);
  if (modelError) errors.model = modelError;

  const enabled = toBool(source.enabled, defaults.enabled);
  const existingKeyConfigured =
    typeof ctx.apiKeyConfigured === "boolean"
      ? ctx.apiKeyConfigured
      : typeof ctx.apiKeySource === "string" && ctx.apiKeySource !== "none";
  const newApiKey = normalizeApiKeyInput(source.apiKey);
  if (newApiKey) {
    if (!isValidApiKey(newApiKey)) errors.apiKey = API_KEY_FORMAT_MESSAGE;
  } else if (enabled && !existingKeyConfigured) {
    errors.apiKey = "已开启 AI 总开关，请填写并保存 API Key，或先关闭总开关";
  }

  const numericValues = {};
  for (const raw of NUMBER_FIELD_SPECS) {
    if (ctx.legacy && BUSINESS_LIMIT_FIELDS.includes(raw.field)) continue;
    const spec = ctx.legacy && raw.field === "timeoutSeconds"
      ? { ...raw, label: "请求超时时间（秒）", ...AI_SETTINGS_LIMITS.legacyTimeoutSeconds }
      : raw;
    const value = toInteger(source[spec.field]);
    numericValues[spec.field] = value;
    if (value === null || value < spec.min || value > spec.max) {
      errors[spec.field] = rangeErrorMessage(spec);
      continue;
    }
    if (spec.featureKey) {
      const feature = FEATURE_BY_KEY[spec.featureKey];
      const featureEnabled = toBool(source[feature.switchField], defaults[feature.switchField]);
      if (enabled && featureEnabled && value === 0) {
        errors[spec.field] = `已开启「${feature.label}」，${feature.budgetLabel}需大于 0`;
      }
    }
    if (spec.leaseOfFeatureKey && value !== null) {
      const field = FEATURE_BY_KEY[spec.leaseOfFeatureKey].timeoutField;
      const timeout = numericValues[ctx.legacy ? "timeoutSeconds" : field];
      const timeoutSpec = AI_SETTINGS_LIMITS[ctx.legacy ? "legacyTimeoutSeconds" : field];
      if (isWithinRange(timeout, timeoutSpec)) {
        const minLease = timeout + AI_LEASE_TIMEOUT_BUFFER_SECONDS;
        if (value < minLease) {
          errors[spec.field] =
            `${spec.label}需不小于请求超时时间 + ${AI_LEASE_TIMEOUT_BUFFER_SECONDS} 秒` +
            `（当前超时时间 ${timeout} 秒，至少 ${minLease} 秒）`;
        }
      }
    }
  }

  const messages = [];
  for (const field of AI_EDITABLE_FORM_FIELDS) {
    if (errors[field]) messages.push(errors[field]);
  }
  // 理论上有错误必落在可编辑字段中；兜底避免遗漏。
  if (messages.length === 0) {
    for (const [field, text] of Object.entries(errors)) {
      if (!AI_FORM_FIELD_KEYS.has(field) && text) messages.push(text);
    }
  }

  return {
    valid: messages.length === 0,
    errors,
    messages,
    message: messages[0] || "",
  };
}

/**
 * 读取 API Key 状态（只使用来源与配置标记，不涉及任何 Key 明文）。
 * @param {*} settings 归一化后的设置或原始响应
 * @returns {{ source: string, label: string, type: string, configured: boolean, description: string }}
 */
export function getApiKeyStatus(settings) {
  const normalized = normalizeAiSettings(settings);
  if (normalized.apiKeySource === "database") {
    return {
      source: "database",
      label: "已加密保存",
      type: "success",
      configured: normalized.apiKeyConfigured,
      description:
        "API Key 已加密保存在数据库，不会在页面或接口中回显；如需更换，请填写新 Key 并保存。",
    };
  }
  if (normalized.apiKeySource === "runtime") {
    return {
      source: "runtime",
      label: "仅由启动环境注入，重启后失效，请填写新 Key 并保存以持久化",
      type: "warning",
      configured: normalized.apiKeyConfigured,
      description:
        "当前 Key 仅由启动环境变量注入，后端重启后将失效；请填写新 Key 并保存，将其加密持久化到数据库。",
    };
  }
  return {
    source: "none",
    label: "未配置",
    type: "danger",
    configured: normalized.apiKeyConfigured,
    description: "尚未配置可用的 API Key；开启 AI 总开关前，请填写并保存 API Key。",
  };
}

/**
 * 配置来源中文标签。
 * @param {string} source "database" | "environment"
 * @returns {string}
 */
export function getSettingsSourceLabel(source) {
  return source === "environment" ? "环境变量初始配置" : "界面配置（数据库）";
}

/**
 * 根据最近一次保存后的 runtime 标记，解释每项功能的就绪情况。
 * 未就绪原因仅由当前配置推导（总开关、功能开关、Key、地址/模型、预算、超时、租约、
 * 后台任务开关），无法推导时给出通用提示；不猜测任何密钥内容。
 * @param {*} settings 归一化后的设置或原始响应
 * @returns {{ features: Array, readyCount: number, total: number, allReady: boolean }}
 */
export function describeAiReadiness(settings) {
  const normalized = normalizeAiSettings(settings);
  const endpointMissing = !normalized.endpoint || !normalized.model;

  const features = AI_FEATURES.map((feature) => {
    const timeout = normalized[feature.timeoutField];
    const timeoutRange = AI_SETTINGS_LIMITS[feature.timeoutField];
    const timeoutValid = isWithinRange(timeout, timeoutRange);
    const enabled = normalized[feature.switchField] === true;
    const ready = normalized.runtime[feature.runtimeField] === true;
    const budget = normalized[feature.budgetField];
    const reasons = [];

    if (!ready) {
      if (!normalized.enabled) reasons.push("AI 总开关未开启");
      if (!enabled) reasons.push("功能开关未开启");
      if (!normalized.apiKeyConfigured) reasons.push("未配置可用 API Key");
      if (endpointMissing) reasons.push("接口地址或模型未配置");
      if (!(typeof budget === "number" && budget > 0)) {
        reasons.push("每日 Token 预算为 0 或无效");
      }
      if (!timeoutValid) reasons.push(`请求超时时间不在 1–${timeoutRange.max} 秒范围内`);
      if (feature.workerEnabledField && normalized[feature.workerEnabledField] !== true) {
        reasons.push(`${feature.workerLabel}未开启`);
      }
      if (feature.leaseField && timeoutValid) {
        const lease = normalized[feature.leaseField];
        const leaseValid = isWithinRange(lease, AI_SETTINGS_LIMITS.leaseSeconds);
        const minLease = timeout + AI_LEASE_TIMEOUT_BUFFER_SECONDS;
        if (!leaseValid || lease < minLease) {
          reasons.push(
            `${feature.workerLabel}的租约时长需不小于超时时间 + ${AI_LEASE_TIMEOUT_BUFFER_SECONDS} 秒且不超过 ${AI_SETTINGS_LIMITS.leaseSeconds.max} 秒`,
          );
        }
      }
      if (reasons.length === 0) {
        reasons.push("后端判定当前配置尚未就绪，请检查接口地址、模型、API Key 与后台任务状态");
      }
    }

    return {
      key: feature.key,
      label: feature.label,
      shortLabel: feature.shortLabel,
      enabled,
      ready,
      reasons: ready ? [] : reasons,
    };
  });

  const readyCount = features.filter((feature) => feature.ready).length;
  return {
    features,
    readyCount,
    total: features.length,
    allReady: readyCount === features.length,
  };
}

function normalizeErrorCode(value) {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^\d{3}$/.test(value.trim())) return Number(value.trim());
  return 0;
}

function extractErrorEntries(rawErrors) {
  const entries = [];
  if (Array.isArray(rawErrors)) {
    for (const item of rawErrors) {
      if (typeof item === "string" && item.trim()) {
        entries.push({ field: null, message: item.trim() });
        continue;
      }
      if (!isPlainObject(item)) continue;
      const field = typeof item.field === "string" ? item.field : null;
      const message = [item.message, item.msg, item.error].find(
        (value) => typeof value === "string" && value.trim(),
      );
      if (message) entries.push({ field, message: message.trim() });
    }
    return entries;
  }
  if (!isPlainObject(rawErrors)) return entries;
  for (const [field, value] of Object.entries(rawErrors)) {
    if (typeof value === "string" && value.trim()) {
      entries.push({ field, message: value.trim() });
    } else if (Array.isArray(value)) {
      const messages = value
        .map((item) => {
          if (typeof item === "string") return item.trim();
          if (isPlainObject(item) && typeof item.message === "string") return item.message.trim();
          return "";
        })
        .filter(Boolean);
      if (messages.length) entries.push({ field, message: messages.join("；") });
    } else if (isPlainObject(value) && typeof value.message === "string" && value.message.trim()) {
      entries.push({ field, message: value.message.trim() });
    }
  }
  return entries;
}

/**
 * 兼容两类失败的报错提取：
 * 1. HTTP 非 2xx（Axios error，消息可能位于 error.response.data.message，字段明细可能位于
 *    error.response.data.data.errors）
 * 2. HTTP 200 但业务 code 非 200（拦截器直接 reject 业务信封 {code,message,data}）
 *
 * @param {*} error
 * @param {string} [fallback] 无法提取服务端消息时使用的兜底中文提示
 * @returns {{ status: number, code: number, message: string, fieldErrors: Object, details: string[] }}
 */
export function extractAiSettingsError(error, fallback = "操作失败，请稍后重试") {
  const responseData = isPlainObject(error?.response?.data) ? error.response.data : null;
  const businessEnvelope =
    !responseData && isPlainObject(error) && !error.config && !error.response && !error.request
      ? error
      : null;
  const payload = responseData || businessEnvelope || null;

  const responseStatus = normalizeErrorCode(error?.response?.status);
  const payloadCode = normalizeErrorCode(payload?.code ?? businessEnvelope?.code);
  let status = responseStatus || payloadCode;
  if (responseStatus === 403 || payloadCode === 403) status = 403;

  const serverMessage = typeof payload?.message === "string" ? payload.message.trim() : "";
  const message = serverMessage || fallback;

  const rawErrors =
    (isPlainObject(payload?.data) ? payload.data.errors : undefined) ??
    payload?.errors ??
    responseData?.errors;
  const entries = extractErrorEntries(rawErrors);
  const fieldErrors = {};
  const details = [];
  for (const entry of entries) {
    if (entry.field && AI_FORM_FIELD_KEYS.has(entry.field)) {
      fieldErrors[entry.field] = entry.message;
    } else {
      details.push(entry.message);
    }
  }

  return {
    status,
    code: normalizeErrorCode(payload?.code ?? error?.code),
    message,
    fieldErrors,
    details,
  };
}

/** 供页面/测试判断给定字段是否为受支持的数值字段。 */
export function isAiNumericField(field) {
  return NUMERIC_FIELD_NAMES.includes(field);
}
