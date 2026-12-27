import { describe, expect, it } from "vitest";
import {
  AI_API_KEY_MAX_LENGTH,
  AI_API_KEY_MIN_LENGTH,
  AI_EDITABLE_FORM_FIELDS,
  AI_FEATURES,
  AI_READONLY_FIELDS,
  AI_RECOMMENDED_LIMITS,
  supportsFeatureLimits,
  AI_SETTINGS_DEFAULTS,
  buildAiSettingsPayload,
  createAiSettingsForm,
  describeAiReadiness,
  extractAiSettingsError,
  getApiKeyStatus,
  getSettingsSourceLabel,
  normalizeAiSettings,
  validateAiSettings,
} from "../aiSettings";

// 仅使用占位测试数据，不包含任何真实 Key / 地址。
const TEST_KEY = "sk-test-12345678";

function serverSettings(overrides = {}) {
  return {
    source: "database",
    revision: 3,
    updatedBy: 7,
    updatedByName: "Site Administrator",
    updatedAt: "2026-12-26 01:30:00",
    enabled: true,
    rubricEnabled: true,
    reviewEnabled: true,
    reportEnabled: true,
    submissionEnabled: true,
    provider: "deepseek",
    endpoint: "https://ai.example.test/v1/chat/completions",
    model: "example-model",
    apiKeyConfigured: true,
    apiKeySource: "database",
    dailyTokens: 30000,
    reviewDailyTokens: 20000,
    reportDailyTokens: 50000,
    submissionDailyTokens: 50000,
    requestsPerMinute: 4,
    maxOutputTokens: 2048,
    timeoutSeconds: 25,
    reportMaxOutputTokens: 512,
    reviewMaxOutputTokens: 256,
    submissionMaxOutputTokens: 4096,
    reportTimeoutSeconds: 25,
    reviewTimeoutSeconds: 20,
    submissionTimeoutSeconds: 25,
    rubricBriefMaxChars: 7500,
    submissionMaterialMaxChars: 22000,
    reportWorkerEnabled: true,
    reportWorkers: 1,
    reportLeaseSeconds: 60,
    reportQueueLimit: 100,
    submissionWorkerEnabled: true,
    submissionWorkers: 1,
    submissionLeaseSeconds: 60,
    submissionQueueLimit: 100,
    submissionUploadDir: "/uploads",
    runtime: { rubricDraft: true, review: true, report: true, submission: true },
    ...overrides,
  };
}

function validForm(overrides = {}) {
  return { ...createAiSettingsForm(serverSettings()), ...overrides };
}

const existingKey = { apiKeyConfigured: true };

function validateWith(overrides = {}, context = existingKey) {
  return validateAiSettings(validForm(overrides), context);
}

function allRuntimeFalse() {
  return { rubricDraft: false, review: false, report: false, submission: false };
}

describe("per-feature limits", () => {
  it("previews only the recommended limits without replacing a budget, switch, model or key", () => {
    const before = validForm({ dailyTokens: 12345, reportEnabled: false, apiKey: TEST_KEY });
    const preview = { ...before, ...AI_RECOMMENDED_LIMITS };
    expect(preview).toEqual({
      ...before, maxOutputTokens: 8192, timeoutSeconds: 90, rubricBriefMaxChars: 8000,
      reviewMaxOutputTokens: 256, reviewTimeoutSeconds: 30,
      reportMaxOutputTokens: 512, reportTimeoutSeconds: 30, reportLeaseSeconds: 60,
      submissionMaxOutputTokens: 8192, submissionTimeoutSeconds: 120,
      submissionMaterialMaxChars: 32000, submissionLeaseSeconds: 150,
    });
    expect(validateAiSettings(preview, existingKey).valid).toBe(true);
    expect(buildAiSettingsPayload(preview)).toEqual(preview);
  });

  it("keeps a legacy server on its existing contract and shared lease rules", () => {
    const legacy = serverSettings();
    expect(supportsFeatureLimits(legacy)).toBe(true);
    for (const field of ["reportMaxOutputTokens", "reportTimeoutSeconds", "submissionMaxOutputTokens",
      "submissionTimeoutSeconds", "reviewMaxOutputTokens", "reviewTimeoutSeconds",
      "rubricBriefMaxChars", "submissionMaterialMaxChars"]) delete legacy[field];
    expect(supportsFeatureLimits(legacy)).toBe(false);
    const form = createAiSettingsForm(legacy);
    expect(form).toMatchObject({ reportMaxOutputTokens: 2048, submissionTimeoutSeconds: 25 });
    const oldPayload = buildAiSettingsPayload(form, { legacy: true });
    expect(Object.keys(oldPayload).sort()).toEqual(Object.keys(legacy).filter(
      (field) => !AI_READONLY_FIELDS.includes(field),
    ).sort());
    form.timeoutSeconds = 26;
    expect(validateAiSettings(form, { ...existingKey, legacy: true }).errors.timeoutSeconds).toContain("1–25");
    form.timeoutSeconds = 8;
    form.submissionLeaseSeconds = 13;
    expect(validateAiSettings(form, { ...existingKey, legacy: true }).valid).toBe(true);
  });

  it("uses independently configured timeouts when checking each lease", () => {
    const limits = { timeoutSeconds: 90, reportTimeoutSeconds: 10, submissionTimeoutSeconds: 120,
      reportLeaseSeconds: 15, submissionLeaseSeconds: 125 };
    expect(validateWith(limits).valid).toBe(true);
    const errors = validateWith({ ...limits, reportLeaseSeconds: 14, submissionLeaseSeconds: 124 }).errors;
    expect(errors.reportLeaseSeconds).toContain("至少 15 秒");
    expect(errors.submissionLeaseSeconds).toContain("至少 125 秒");
    const ready = describeAiReadiness(serverSettings({ ...limits, submissionLeaseSeconds: 120, runtime: allRuntimeFalse() }));
    expect(ready.features.find(f => f.key === "report").reasons.join("")).not.toContain("租约");
    expect(ready.features.find(f => f.key === "submission").reasons.join("")).toContain("租约");
  });
});

describe("normalizeAiSettings", () => {
  it("preserves a complete server payload", () => {
    expect(normalizeAiSettings(serverSettings())).toEqual(serverSettings());
  });

  it("returns safe defaults for missing or non-object input", () => {
    const expected = {
      ...AI_SETTINGS_DEFAULTS,
      runtime: allRuntimeFalse(),
    };
    expect(normalizeAiSettings(undefined)).toEqual(expected);
    expect(normalizeAiSettings(null)).toEqual(expected);
    expect(normalizeAiSettings("bad")).toEqual(expected);
    expect(normalizeAiSettings([])).toEqual(expected);
  });

  it("never exposes an apiKey even if a response unexpectedly carries one", () => {
    const normalized = normalizeAiSettings(serverSettings({ apiKey: TEST_KEY }));
    expect(normalized).not.toHaveProperty("apiKey");
    expect(JSON.stringify(normalized)).not.toContain(TEST_KEY);
  });

  it("keeps the environment source and falls back to database for unknown sources", () => {
    expect(normalizeAiSettings({ source: "environment" }).source).toBe("environment");
    expect(normalizeAiSettings({ source: "other" }).source).toBe("database");
  });

  it("normalizes api key source and configured flag", () => {
    expect(normalizeAiSettings({ apiKeyConfigured: true })).toMatchObject({
      apiKeyConfigured: true,
      apiKeySource: "database",
    });
    expect(normalizeAiSettings({ apiKeyConfigured: false })).toMatchObject({
      apiKeyConfigured: false,
      apiKeySource: "none",
    });
    expect(normalizeAiSettings({ apiKeySource: "runtime" })).toMatchObject({
      apiKeyConfigured: true,
      apiKeySource: "runtime",
    });
    expect(normalizeAiSettings({ apiKeySource: "bogus", apiKeyConfigured: true })).toMatchObject({
      apiKeyConfigured: true,
      apiKeySource: "database",
    });
    expect(normalizeAiSettings({ apiKeySource: "bogus" })).toMatchObject({
      apiKeyConfigured: false,
      apiKeySource: "none",
    });
  });

  it("sanitizes invalid scalar values and coerces numeric strings", () => {
    const normalized = normalizeAiSettings({
      revision: -2,
      updatedBy: "nobody",
      updatedByName: "  ",
      updatedAt: "",
      enabled: "yes",
      reportEnabled: 1,
      endpoint: "  https://ai.example.test/v1/chat/completions  ",
      model: "  example-model  ",
      dailyTokens: "12345",
      requestsPerMinute: "8",
      maxOutputTokens: "not-a-number",
      reportWorkers: 2.5,
      submissionUploadDir: "  /data/uploads  ",
      runtime: { rubricDraft: true, review: "yes", submission: 1 },
    });
    expect(normalized.revision).toBe(0);
    expect(normalized.updatedBy).toBeNull();
    expect(normalized.updatedByName).toBeNull();
    expect(normalized.updatedAt).toBeNull();
    expect(normalized.enabled).toBe(false);
    expect(normalized.reportEnabled).toBe(false);
    expect(normalized.endpoint).toBe("https://ai.example.test/v1/chat/completions");
    expect(normalized.model).toBe("example-model");
    expect(normalized.dailyTokens).toBe(12345);
    expect(normalized.requestsPerMinute).toBe(8);
    expect(normalized.maxOutputTokens).toBe(AI_SETTINGS_DEFAULTS.maxOutputTokens);
    // 非整数原样保留，交由保存前校验拒绝
    expect(normalized.reportWorkers).toBe(2.5);
    expect(normalized.submissionUploadDir).toBe("/data/uploads");
    expect(normalized.runtime).toEqual({
      rubricDraft: true,
      review: false,
      report: false,
      submission: false,
    });
  });

  it("falls back to deepseek provider and zeroed revision metadata", () => {
    const normalized = normalizeAiSettings({ provider: "  " });
    expect(normalized.provider).toBe("deepseek");
    expect(normalized.revision).toBe(0);
    expect(normalized.updatedBy).toBeNull();
  });
});

describe("createAiSettingsForm", () => {
  it("contains exactly the editable fields and never prefills the API key", () => {
    const form = createAiSettingsForm(serverSettings({ apiKey: TEST_KEY }));
    expect(Object.keys(form).sort()).toEqual([...AI_EDITABLE_FORM_FIELDS].sort());
    expect(form.apiKey).toBe("");
    for (const field of AI_READONLY_FIELDS) {
      expect(form).not.toHaveProperty(field);
    }
    expect(JSON.stringify(form)).not.toContain(TEST_KEY);
  });

  it("copies normalized editable values", () => {
    const form = createAiSettingsForm(
      serverSettings({
        enabled: false,
        dailyTokens: 12000,
        reportWorkers: 3,
        endpoint: "  https://ai.example.test/v1/chat/completions  ",
      }),
    );
    expect(form).toMatchObject({
      enabled: false,
      dailyTokens: 12000,
      reportWorkers: 3,
      endpoint: "https://ai.example.test/v1/chat/completions",
      model: "example-model",
      apiKey: "",
    });
  });
});

describe("buildAiSettingsPayload", () => {
  it("builds the complete writable payload and omits an empty apiKey", () => {
    const payload = buildAiSettingsPayload(validForm());
    expect(payload).toEqual({
      enabled: true,
      rubricEnabled: true,
      reviewEnabled: true,
      reportEnabled: true,
      submissionEnabled: true,
      endpoint: "https://ai.example.test/v1/chat/completions",
      model: "example-model",
      dailyTokens: 30000,
      reviewDailyTokens: 20000,
      reportDailyTokens: 50000,
      submissionDailyTokens: 50000,
      requestsPerMinute: 4,
      maxOutputTokens: 2048,
      timeoutSeconds: 25,
      reportMaxOutputTokens: 512,
      reviewMaxOutputTokens: 256,
      submissionMaxOutputTokens: 4096,
      reportTimeoutSeconds: 25,
      reviewTimeoutSeconds: 20,
      submissionTimeoutSeconds: 25,
      rubricBriefMaxChars: 7500,
      submissionMaterialMaxChars: 22000,
      reportWorkerEnabled: true,
      reportWorkers: 1,
      reportLeaseSeconds: 60,
      reportQueueLimit: 100,
      submissionWorkerEnabled: true,
      submissionWorkers: 1,
      submissionLeaseSeconds: 60,
      submissionQueueLimit: 100,
    });
    expect("apiKey" in payload).toBe(false);
  });

  it("includes a trimmed apiKey when one is entered", () => {
    const payload = buildAiSettingsPayload(validForm({ apiKey: `  ${TEST_KEY}  ` }));
    expect(payload.apiKey).toBe(TEST_KEY);
  });

  it("omits whitespace-only apiKey input", () => {
    const payload = buildAiSettingsPayload(validForm({ apiKey: "   \t  " }));
    expect("apiKey" in payload).toBe(false);
  });

  it("never sends read-only or unknown fields", () => {
    const payload = buildAiSettingsPayload({
      ...validForm(),
      ...serverSettings({ revision: 9, updatedBy: 1, runtime: undefined }),
      runtime: { rubricDraft: true, review: true, report: true, submission: true },
      rogueField: "should-not-be-sent",
    });
    for (const field of [...AI_READONLY_FIELDS, "rogueField"]) {
      expect(payload).not.toHaveProperty(field);
    }
    expect(Object.keys(payload).sort()).toEqual(
      [
        "enabled",
        "rubricEnabled",
        "reviewEnabled",
        "reportEnabled",
        "submissionEnabled",
        "endpoint",
        "model",
        "dailyTokens",
        "reviewDailyTokens",
        "reportDailyTokens",
        "submissionDailyTokens",
        "requestsPerMinute",
        "maxOutputTokens",
        "timeoutSeconds",
        "reportMaxOutputTokens",
        "reviewMaxOutputTokens",
        "submissionMaxOutputTokens",
        "reportTimeoutSeconds",
        "reviewTimeoutSeconds",
        "submissionTimeoutSeconds",
        "rubricBriefMaxChars",
        "submissionMaterialMaxChars",
        "reportWorkerEnabled",
        "reportWorkers",
        "reportLeaseSeconds",
        "reportQueueLimit",
        "submissionWorkerEnabled",
        "submissionWorkers",
        "submissionLeaseSeconds",
        "submissionQueueLimit",
      ].sort(),
    );
  });

  it("trims text fields and coerces numeric strings while preserving explicit false", () => {
    const payload = buildAiSettingsPayload(
      validForm({
        enabled: false,
        reportWorkerEnabled: false,
        endpoint: "  https://ai.example.test/v1/chat/completions  ",
        model: "  example-model  ",
        dailyTokens: "45000",
        requestsPerMinute: "9",
        timeoutSeconds: "12",
      }),
    );
    expect(payload).toMatchObject({
      enabled: false,
      reportWorkerEnabled: false,
      endpoint: "https://ai.example.test/v1/chat/completions",
      model: "example-model",
      dailyTokens: 45000,
      requestsPerMinute: 9,
      timeoutSeconds: 12,
    });
  });
});

describe("validateAiSettings", () => {
  it("accepts a valid form with an existing configured key and an empty key input", () => {
    expect(validateAiSettings(validForm(), existingKey)).toEqual({
      valid: true,
      errors: {},
      messages: [],
      message: "",
    });
  });

  it("accepts a valid form when a new key is entered", () => {
    const result = validateWith({ apiKey: TEST_KEY }, { apiKeyConfigured: false });
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual({});
  });

  it("requires endpoint and model even when the master switch is off", () => {
    const result = validateWith({ endpoint: "", model: "" });
    expect(result.errors.endpoint).toBe("请输入接口地址");
    expect(result.errors.model).toBe("请输入模型名称");
  });

  it.each([
    ["whitespace-only", "   ", "请输入接口地址"],
    ["missing scheme", "ai.example.test/v1/chat/completions", "格式不正确"],
    ["unsupported scheme", "ftp://ai.example.test/v1/chat/completions", "http:// 或 https://"],
    ["credentials", "https://user:pass@ai.example.test/v1/chat/completions", "用户名或密码"],
    ["query string", "https://ai.example.test/v1/chat/completions?api-version=1", "查询参数"],
    ["fragment", "https://ai.example.test/v1/chat/completions#frag", "片段"],
    ["inner whitespace", "https://ai.example.test/v1/chat completions", "空白"],
  ])("rejects endpoint with %s", (_name, endpoint, expectedText) => {
    const result = validateWith({ endpoint });
    expect(result.valid).toBe(false);
    expect(result.errors.endpoint).toContain(expectedText);
  });

  it.each([
    "https://ai.example.test/v1/chat/completions",
    "http://127.0.0.1:3425/v1/chat/completions",
    "https://ai.example.test/chat/completions",
  ])("accepts valid endpoint %s", (endpoint) => {
    expect(validateWith({ endpoint }).errors.endpoint).toBeUndefined();
  });

  it("rejects endpoint exceeding the length limit", () => {
    const endpoint = `https://ai.example.test/${"a".repeat(2100)}`;
    expect(validateWith({ endpoint }).errors.endpoint).toContain("不能超过 512");
  });

  it.each([
    ["missing", "", "请输入模型名称"],
    ["whitespace-only", "   ", "请输入模型名称"],
    ["inner space", "deepseek flash", "不能包含空白"],
    ["tab", "deepseek\tflash", "不能包含空白"],
    ["control character", "deepseek\u0000flash", "不能包含空白"],
    ["too long", "m".repeat(129), "不能超过 128"],
  ])("rejects model with %s", (_name, model, expectedText) => {
    const result = validateWith({ model });
    expect(result.valid).toBe(false);
    expect(result.errors.model).toContain(expectedText);
  });

  it.each([
    "deepseek-flash",
    "deepseek-v4-pro",
    "opencode-go/deepseek-v4.1-flash",
    "custom_model.v2",
  ])("accepts valid model %s", (model) => {
    expect(validateWith({ model }).errors.model).toBeUndefined();
  });

  it("validates apiKey format when a new key is entered", () => {
    const noKey = { apiKeyConfigured: false };
    expect(validateWith({ apiKey: "short" }, noKey).errors.apiKey).toContain(
      `${AI_API_KEY_MIN_LENGTH}–${AI_API_KEY_MAX_LENGTH}`,
    );
    expect(validateWith({ apiKey: "a".repeat(AI_API_KEY_MIN_LENGTH - 1) }, noKey).errors.apiKey).toContain(
      "8–512",
    );
    expect(validateWith({ apiKey: "a".repeat(AI_API_KEY_MAX_LENGTH + 1) }, noKey).errors.apiKey).toContain(
      "8–512",
    );
    expect(validateWith({ apiKey: "with space 12345" }, noKey).errors.apiKey).toContain(
      "不能包含空格",
    );
    expect(validateWith({ apiKey: "密钥密钥密钥密钥" }, noKey).errors.apiKey).toContain(
      "可打印 ASCII",
    );
    expect(validateWith({ apiKey: "tab\tkey-12345678" }, noKey).errors.apiKey).toContain(
      "可打印 ASCII",
    );
    expect(validateWith({ apiKey: "a".repeat(AI_API_KEY_MIN_LENGTH) }, noKey).valid).toBe(true);
    expect(validateWith({ apiKey: "a".repeat(AI_API_KEY_MAX_LENGTH) }, noKey).valid).toBe(true);
  });

  it("trims outer whitespace from a new key before validating and accepts it", () => {
    const result = validateWith({ apiKey: `  ${TEST_KEY}  ` }, { apiKeyConfigured: false });
    expect(result.valid).toBe(true);
    expect(result.errors.apiKey).toBeUndefined();
  });

  it("requires an effective key when the master switch is enabled", () => {
    const noKey = { apiKeyConfigured: false };
    const empty = validateWith({ apiKey: "" }, noKey);
    expect(empty.errors.apiKey).toBe("已开启 AI 总开关，请填写并保存 API Key，或先关闭总开关");
    const whitespace = validateWith({ apiKey: "   " }, noKey);
    expect(whitespace.errors.apiKey).toBe("已开启 AI 总开关，请填写并保存 API Key，或先关闭总开关");
    // 已有 Key 时留空保持当前 Key
    expect(validateWith({ apiKey: "" }, { apiKeyConfigured: true }).valid).toBe(true);
    // 关闭总开关时不要求 Key
    expect(
      validateAiSettings(validForm({ enabled: false }), { apiKeyConfigured: false }).valid,
    ).toBe(true);
    // 支持用 apiKeySource 推断已有 Key
    expect(validateWith({ apiKey: "" }, { apiKeySource: "runtime" }).valid).toBe(true);
    expect(validateWith({ apiKey: "" }, { apiKeySource: "none" }).errors.apiKey).toContain(
      "请填写并保存 API Key",
    );
  });

  it("flags the effective-key problem instead of the format problem when a valid new key is supplied", () => {
    const result = validateWith({ apiKey: TEST_KEY }, { apiKeyConfigured: false });
    expect(result.errors.apiKey).toBeUndefined();
  });

  it.each([
    ["打分标准 AI 草稿与调整", "rubricEnabled", "dailyTokens", "标准草稿/调整每日 Token 预算"],
    ["评审 AI 复核", "reviewEnabled", "reviewDailyTokens", "评审复核每日 Token 预算"],
    ["AI 统计报告", "reportEnabled", "reportDailyTokens", "统计报告每日 Token 预算"],
    ["作业 AI 参考评分", "submissionEnabled", "submissionDailyTokens", "作业评分每日 Token 预算"],
  ])("requires a positive budget for enabled feature %s", (label, switchField, budgetField, budgetLabel) => {
    const result = validateWith({ [budgetField]: 0 });
    expect(result.valid).toBe(false);
    expect(result.errors[budgetField]).toBe(
      `已开启「${label}」，${budgetLabel}需大于 0`,
    );
    // 关闭总开关后，预算为 0 允许保存
    expect(validateWith({ [budgetField]: 0, enabled: false }).valid).toBe(true);
    // 关闭该功能后，预算为 0 允许保存
    expect(validateWith({ [budgetField]: 0, [switchField]: false }).valid).toBe(true);
  });

  it("reports the budget range rather than the zero-budget message for invalid budget values", () => {
    for (const invalid of [-1, 2_000_000_001, 100.5, null, undefined, "abc"]) {
      const result = validateWith({ dailyTokens: invalid });
      expect(result.errors.dailyTokens).toContain("0–2,000,000,000");
      expect(result.errors.dailyTokens).not.toContain("已开启");
    }
    expect(validateWith({ dailyTokens: 0, rubricEnabled: false }).valid).toBe(true);
    expect(validateWith({ dailyTokens: 2_000_000_000 }).valid).toBe(true);
  });

  const numericRangeCases = [
    { field: "requestsPerMinute", label: "每分钟请求上限", range: "1–1,000", min: 1, max: 1000 },
    { field: "maxOutputTokens", label: "标准草稿/调整单次最大输出 Token", range: "1–32,768", min: 1, max: 32768 },
    { field: "timeoutSeconds", label: "标准草稿/调整请求超时时间（秒）", range: "1–100", min: 1, max: 100 },
    { field: "reportTimeoutSeconds", label: "统计报告请求超时时间（秒）", range: "1–300", min: 1, max: 300 },
    { field: "reviewTimeoutSeconds", label: "评审复核请求超时时间（秒）", range: "1–30", min: 1, max: 30 },
    { field: "submissionTimeoutSeconds", label: "作业参考评分请求超时时间（秒）", range: "1–300", min: 1, max: 300 },
    { field: "reportMaxOutputTokens", label: "统计报告单次最大输出 Token", range: "1–32,768", min: 1, max: 32768 },
    { field: "reviewMaxOutputTokens", label: "评审复核单次最大输出 Token", range: "1–32,768", min: 1, max: 32768 },
    { field: "submissionMaxOutputTokens", label: "作业参考评分单次最大输出 Token", range: "1–32,768", min: 1, max: 32768 },
    { field: "rubricBriefMaxChars", label: "课程简述字数上限", range: "20–8,000", min: 20, max: 8000 },
    { field: "submissionMaterialMaxChars", label: "作业材料字符上限", range: "2,000–64,000", min: 2000, max: 64000 },
    { field: "reportWorkers", label: "报告任务 Worker 数量", range: "1–16", min: 1, max: 16 },
    { field: "submissionWorkers", label: "作业评分任务 Worker 数量", range: "1–16", min: 1, max: 16 },
    { field: "reportQueueLimit", label: "报告任务队列上限", range: "1–10,000", min: 1, max: 10000 },
    {
      field: "submissionQueueLimit",
      label: "作业评分任务队列上限",
      range: "1–10,000",
      min: 1,
      max: 10000,
    },
    { field: "reportLeaseSeconds", label: "报告任务租约时长（秒）", range: "6–600", min: 6, max: 600 },
    {
      field: "submissionLeaseSeconds",
      label: "作业评分任务租约时长（秒）",
      range: "6–600",
      min: 6,
      max: 600,
    },
  ];

  it.each(numericRangeCases)(
    "validates $field within [$min, $max]",
    ({ field, label, range, min, max }) => {
      // 租约字段用最小超时时间 1 秒，使租约下限恰为 6 秒。
      const base = field.endsWith("LeaseSeconds") ? { reportTimeoutSeconds: 1, submissionTimeoutSeconds: 1 } : {};
      expect(validateWith({ ...base, [field]: min }).errors[field]).toBeUndefined();
      expect(validateWith({ ...base, [field]: max }).errors[field]).toBeUndefined();
      expect(validateWith({ ...base, [field]: min - 1 }).errors[field]).toBe(
        `${label}需为 ${range} 之间的整数`,
      );
      expect(validateWith({ ...base, [field]: max + 1 }).errors[field]).toBe(
        `${label}需为 ${range} 之间的整数`,
      );
    },
  );

  it("rejects non-integer, empty and non-numeric values for numeric fields", () => {
    for (const bad of [1.5, null, undefined, "", "abc", true]) {
      expect(validateWith({ requestsPerMinute: bad }).errors.requestsPerMinute).toContain(
        "需为 1–1,000 之间的整数",
      );
      expect(validateWith({ submissionWorkers: bad }).errors.submissionWorkers).toContain(
        "需为 1–16 之间的整数",
      );
    }
    // 接受数字字符串（便于表单/回填场景）
    expect(validateWith({ requestsPerMinute: "8" }).errors.requestsPerMinute).toBeUndefined();
  });

  it("requires the report lease to be at least timeout + 5 seconds", () => {
    const tooShort = validateWith({ reportTimeoutSeconds: 25, reportLeaseSeconds: 29 });
    expect(tooShort.errors.reportLeaseSeconds).toBe(
      "报告任务租约时长（秒）需不小于请求超时时间 + 5 秒（当前超时时间 25 秒，至少 30 秒）",
    );
    expect(validateWith({ reportTimeoutSeconds: 25, reportLeaseSeconds: 30 }).valid).toBe(true);
    expect(validateWith({ reportTimeoutSeconds: 25, reportLeaseSeconds: 60 }).valid).toBe(true);
    expect(validateWith({ reportTimeoutSeconds: 10, reportLeaseSeconds: 14 }).errors.reportLeaseSeconds).toBe(
      "报告任务租约时长（秒）需不小于请求超时时间 + 5 秒（当前超时时间 10 秒，至少 15 秒）",
    );
    expect(validateWith({ reportTimeoutSeconds: 10, reportLeaseSeconds: 15 }).valid).toBe(true);
  });

  it("requires the submission lease to be at least timeout + 5 seconds", () => {
    const tooShort = validateWith({ submissionTimeoutSeconds: 25, submissionLeaseSeconds: 29 });
    expect(tooShort.errors.submissionLeaseSeconds).toBe(
      "作业评分任务租约时长（秒）需不小于请求超时时间 + 5 秒（当前超时时间 25 秒，至少 30 秒）",
    );
    expect(validateWith({ submissionTimeoutSeconds: 25, submissionLeaseSeconds: 30 }).valid).toBe(true);
  });

  it("skips the lease cross-field check when timeout itself is invalid", () => {
    const result = validateWith({ reportTimeoutSeconds: 301, reportLeaseSeconds: 60 });
    expect(result.errors.reportTimeoutSeconds).toContain("1–300");
    expect(result.errors.reportLeaseSeconds).toBeUndefined();
  });

  it("does not report the lease message for a lease outside its base range", () => {
    const result = validateWith({ reportTimeoutSeconds: 25, reportLeaseSeconds: 5 });
    expect(result.errors.reportLeaseSeconds).toBe("报告任务租约时长（秒）需为 6–600 之间的整数");
  });

  it("orders messages by form field order and exposes the first as message", () => {
    const result = validateAiSettings(
      validForm({
        endpoint: "",
        model: "",
        apiKey: "",
        dailyTokens: 0,
        requestsPerMinute: 0,
        reportLeaseSeconds: 29,
      }),
      { apiKeyConfigured: false },
    );
    expect(result.valid).toBe(false);
    expect(result.messages).toEqual([
      "请输入接口地址",
      "请输入模型名称",
      "已开启 AI 总开关，请填写并保存 API Key，或先关闭总开关",
      "已开启「打分标准 AI 草稿与调整」，标准草稿/调整每日 Token 预算需大于 0",
      "每分钟请求上限需为 1–1,000 之间的整数",
      "报告任务租约时长（秒）需不小于请求超时时间 + 5 秒（当前超时时间 25 秒，至少 30 秒）",
    ]);
    expect(result.message).toBe(result.messages[0]);
    expect(Object.keys(result.errors)).toEqual([
      "endpoint",
      "model",
      "apiKey",
      "dailyTokens",
      "requestsPerMinute",
      "reportLeaseSeconds",
    ]);
  });

  it("reports the apiKey format error instead of the missing-key error for a malformed new key", () => {
    const result = validateWith({ apiKey: "short" }, { apiKeyConfigured: false });
    expect(result.errors.apiKey).toContain("8–512");
    expect(result.errors.apiKey).not.toContain("已开启 AI 总开关");
  });
});

describe("describeAiReadiness", () => {
  it("reports all four features ready when runtime flags are true", () => {
    const readiness = describeAiReadiness(serverSettings());
    expect(readiness).toMatchObject({ readyCount: 4, total: 4, allReady: true });
    expect(readiness.features.map((item) => item.key)).toEqual(
      AI_FEATURES.map((item) => item.key),
    );
    for (const feature of readiness.features) {
      expect(feature).toMatchObject({ enabled: true, ready: true, reasons: [] });
      expect(feature.label).toBeTruthy();
      expect(feature.shortLabel).toBeTruthy();
    }
  });

  it("trusts runtime flags even when the master switch is off", () => {
    const readiness = describeAiReadiness(serverSettings({ enabled: false }));
    expect(readiness.allReady).toBe(true);
    expect(readiness.features.every((feature) => feature.ready && feature.reasons.length === 0)).toBe(
      true,
    );
  });

  it("explains not-ready features when the master switch is off", () => {
    const readiness = describeAiReadiness(
      serverSettings({ enabled: false, runtime: allRuntimeFalse() }),
    );
    expect(readiness.allReady).toBe(false);
    expect(readiness.readyCount).toBe(0);
    for (const feature of readiness.features) {
      expect(feature.ready).toBe(false);
      expect(feature.reasons).toEqual(["AI 总开关未开启"]);
    }
  });

  it("lists budget, key, endpoint/model and feature-switch reasons for enabled features", () => {
    const readiness = describeAiReadiness(
      serverSettings({
        endpoint: "",
        model: "",
        apiKeyConfigured: false,
        apiKeySource: "none",
        enabled: true,
        runtime: allRuntimeFalse(),
        reportEnabled: false,
        reportWorkerEnabled: false,
        dailyTokens: 0,
        reviewDailyTokens: 0,
        reportDailyTokens: 0,
        submissionDailyTokens: 0,
      }),
    );
    const byKey = Object.fromEntries(readiness.features.map((feature) => [feature.key, feature]));
    expect(byKey.report.enabled).toBe(false);
    expect(byKey.report.reasons).toEqual(
      expect.arrayContaining(["功能开关未开启", "未配置可用 API Key", "接口地址或模型未配置"]),
    );
    expect(byKey.rubric.reasons).toEqual(
      expect.arrayContaining(["未配置可用 API Key", "接口地址或模型未配置", "每日 Token 预算为 0 或无效"]),
    );
    expect(byKey.rubric.enabled).toBe(true);
  });

  it("explains worker and lease problems for report and submission features", () => {
    const readiness = describeAiReadiness(
      serverSettings({
        timeoutSeconds: 25,
        runtime: allRuntimeFalse(),
        reportWorkerEnabled: false,
        submissionWorkerEnabled: false,
        submissionLeaseSeconds: 29,
      }),
    );
    const byKey = Object.fromEntries(readiness.features.map((feature) => [feature.key, feature]));
    expect(byKey.rubric.reasons).toEqual([
      "后端判定当前配置尚未就绪，请检查接口地址、模型、API Key 与后台任务状态",
    ]);
    expect(byKey.report.reasons).toContain("报告后台任务未开启");
    expect(byKey.submission.reasons).toContain("作业评分后台任务未开启");
    expect(byKey.submission.reasons.join("；")).toContain(
      "租约时长需不小于超时时间 + 5 秒且不超过 600 秒",
    );
  });

  it("explains an invalid timeout and does not derive lease reasons from it", () => {
    const readiness = describeAiReadiness(
      serverSettings({ timeoutSeconds: 101, reportTimeoutSeconds: 301, runtime: allRuntimeFalse() }),
    );
    const byKey = Object.fromEntries(readiness.features.map((feature) => [feature.key, feature]));
    expect(byKey.rubric.reasons).toContain("请求超时时间不在 1–100 秒范围内");
    expect(byKey.report.reasons).toContain("请求超时时间不在 1–300 秒范围内");
    expect(byKey.report.reasons.join("；")).not.toContain("租约时长");
    expect(byKey.submission.reasons.join("；")).not.toContain("租约时长");
  });

  it("falls back to a generic reason when no derived reason applies", () => {
    const readiness = describeAiReadiness(
      serverSettings({ runtime: allRuntimeFalse() }),
    );
    for (const feature of readiness.features) {
      expect(feature.reasons).toEqual([
        "后端判定当前配置尚未就绪，请检查接口地址、模型、API Key 与后台任务状态",
      ]);
    }
  });
});

describe("getApiKeyStatus and getSettingsSourceLabel", () => {
  it("labels a database-stored key", () => {
    const status = getApiKeyStatus(
      serverSettings({ apiKeySource: "database", apiKeyConfigured: true }),
    );
    expect(status).toMatchObject({
      source: "database",
      label: "已加密保存",
      type: "success",
      configured: true,
    });
    expect(status.description).toContain("不会");
  });

  it("labels a runtime-injected key with a persistence warning", () => {
    const status = getApiKeyStatus(
      serverSettings({ apiKeySource: "runtime", apiKeyConfigured: true }),
    );
    expect(status).toMatchObject({
      source: "runtime",
      label: "仅由启动环境注入，重启后失效，请填写新 Key 并保存以持久化",
      type: "warning",
      configured: true,
    });
    expect(status.description).toContain("重启");
  });

  it("labels a missing key", () => {
    const status = getApiKeyStatus(
      serverSettings({ apiKeySource: "none", apiKeyConfigured: false }),
    );
    expect(status).toMatchObject({
      source: "none",
      label: "未配置",
      type: "danger",
      configured: false,
    });
  });

  it("derives status from raw apiKeyConfigured when apiKeySource is absent", () => {
    expect(getApiKeyStatus({ apiKeyConfigured: true })).toMatchObject({
      source: "database",
      configured: true,
    });
    expect(getApiKeyStatus({ apiKeyConfigured: false })).toMatchObject({
      source: "none",
      configured: false,
    });
  });

  it("maps settings source labels", () => {
    expect(getSettingsSourceLabel("database")).toBe("界面配置（数据库）");
    expect(getSettingsSourceLabel("environment")).toBe("环境变量初始配置");
    expect(getSettingsSourceLabel(undefined)).toBe("界面配置（数据库）");
  });
});

describe("extractAiSettingsError", () => {
  it("extracts message and field errors from an HTTP 400 axios error", () => {
    const error = {
      message: "请求失败",
      config: { method: "put", handleErrorLocally: true },
      response: {
        status: 400,
        data: {
          code: 400,
          message: "保存失败：请求参数校验未通过",
          data: {
            errors: {
              endpoint: "接口地址不合法",
              reportLeaseSeconds: ["租约时长过短", "需不小于超时时间 + 5 秒"],
              unknownField: "额外信息",
            },
          },
        },
      },
    };
    const result = extractAiSettingsError(error, "fallback");
    expect(result.status).toBe(400);
    expect(result.code).toBe(400);
    expect(result.message).toBe("保存失败：请求参数校验未通过");
    expect(result.fieldErrors).toEqual({
      endpoint: "接口地址不合法",
      reportLeaseSeconds: "租约时长过短；需不小于超时时间 + 5 秒",
    });
    expect(result.details).toEqual(["额外信息"]);
  });

  it("extracts a rejected HTTP 200 business envelope with code 400", () => {
    const rejected = {
      code: 400,
      message: "预算配置不合法",
      data: { errors: { dailyTokens: "每日 Token 预算需大于 0", apiKey: "API Key 长度不合法" } },
      requestId: "req-test-1",
    };
    const result = extractAiSettingsError(rejected, "fallback");
    expect(result.status).toBe(400);
    expect(result.code).toBe(400);
    expect(result.message).toBe("预算配置不合法");
    expect(result.fieldErrors).toEqual({
      dailyTokens: "每日 Token 预算需大于 0",
      apiKey: "API Key 长度不合法",
    });
    expect(result.details).toEqual([]);
  });

  it("recognizes a 403 in both HTTP error and business envelope forms", () => {
    const http403 = {
      config: {},
      response: { status: 403, data: { code: 403, message: "没有权限" } },
    };
    expect(extractAiSettingsError(http403, "fallback")).toMatchObject({
      status: 403,
      message: "没有权限",
    });
    expect(extractAiSettingsError({ code: 403, message: "禁止访问" }, "fallback")).toMatchObject({
      status: 403,
      message: "禁止访问",
    });
    expect(extractAiSettingsError({ code: "403", message: "无权限" }, "fallback").status).toBe(403);
  });

  it("maps array-shaped field errors and keeps unknown items as details", () => {
    const error = {
      config: {},
      response: {
        status: 400,
        data: {
          code: 400,
          message: "参数错误",
          data: {
            errors: [
              { field: "model", message: "模型名称不能包含空白" },
              { field: "unrelated", msg: "其他问题" },
              "数组形式的消息",
            ],
          },
        },
      },
    };
    const result = extractAiSettingsError(error, "fallback");
    expect(result.fieldErrors).toEqual({ model: "模型名称不能包含空白" });
    expect(result.details).toEqual(["其他问题", "数组形式的消息"]);
  });

  it("falls back to the provided message for network errors and HTTP errors without a body message", () => {
    const network = {
      message: "Network Error",
      code: "ERR_NETWORK",
      config: {},
      request: {},
    };
    expect(extractAiSettingsError(network, "保存 AI 配置失败，请稍后重试")).toMatchObject({
      status: 0,
      code: 0,
      message: "保存 AI 配置失败，请稍后重试",
      fieldErrors: {},
      details: [],
    });
    const http500 = {
      config: {},
      response: { status: 500, data: "<html>error</html>" },
    };
    expect(extractAiSettingsError(http500, "加载 AI 配置失败，请稍后重试")).toMatchObject({
      status: 500,
      message: "加载 AI 配置失败，请稍后重试",
    });
  });

  it("ignores errors payloads that are not arrays or objects", () => {
    const result = extractAiSettingsError(
      { code: 400, message: "参数错误", data: { errors: "bad-shape" } },
      "fallback",
    );
    expect(result.fieldErrors).toEqual({});
    expect(result.details).toEqual([]);
  });
});
