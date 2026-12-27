import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { getAiSettings, updateAiSettings } from "@/api/aiSettings";
import { useMessage } from "@/composables/useMessage";
import {
  AI_LEASE_TIMEOUT_BUFFER_SECONDS,
  AI_RECOMMENDED_LIMITS,
  AI_SETTINGS_LIMITS,
  buildAiSettingsPayload,
  createAiSettingsForm,
  describeAiReadiness,
  extractAiSettingsError,
  getApiKeyStatus,
  getSettingsSourceLabel,
  normalizeAiSettings,
  supportsFeatureLimits,
  validateAiSettings,
} from "@/domain/aiSettings";

function isSettingsPayload(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * AI 配置页编排：加载、保存、表单校验错误与只读状态派生。
 * 该 composable 不记录任何请求体或 API Key；保存失败时保留用户输入以便修正。
 */
export function useAiSettings() {
  const message = useMessage();

  const loading = ref(true);
  const saving = ref(false);
  const forbidden = ref(false);
  const loadError = ref("");
  /** 最近一次由服务端确认的只读配置（不含 apiKey）。 */
  const saved = ref(null);
  /** 可编辑表单；apiKey 永远从空字符串开始，只在本次保存时提交。 */
  const form = reactive(createAiSettingsForm());
  const fieldErrors = ref({});
  const validationMessages = ref([]);
  const actionError = ref("");

  let controller = null;
  let loadVersion = 0;

  const sourceLabel = computed(() =>
    saved.value ? getSettingsSourceLabel(saved.value.source) : "",
  );
  const apiKeyStatus = computed(() => (saved.value ? getApiKeyStatus(saved.value) : null));
  const readiness = computed(() => (saved.value ? describeAiReadiness(saved.value) : null));
  const apiKeyPlaceholder = computed(() =>
    saved.value?.apiKeyConfigured ? "留空保持当前 Key 不变" : "请输入 API Key",
  );
  const legacy = ref(false);
  const previewingLimits = ref(false);

  function leaseMinSeconds(feature) {
    const timeout = Number(form[legacy.value ? "timeoutSeconds" : feature + "TimeoutSeconds"]);
    const base = Number.isFinite(timeout) ? Math.ceil(timeout) : 0;
    return Math.max(AI_SETTINGS_LIMITS.leaseSeconds.min, base + AI_LEASE_TIMEOUT_BUFFER_SECONDS);
  }

  function applyRecommendedLimits() {
    if (legacy.value || loading.value || saving.value || !saved.value) return;
    Object.assign(form, AI_RECOMMENDED_LIMITS);
    previewingLimits.value = true;
  }

  function clearFeedback() {
    fieldErrors.value = {};
    validationMessages.value = [];
    actionError.value = "";
  }

  function applySettings(data) {
    const normalized = normalizeAiSettings(data);
    legacy.value = !supportsFeatureLimits(data);
    previewingLimits.value = false;
    saved.value = normalized;
    // 重新加载/保存成功后以服务端结果回填表单；apiKey 输入被清空（服务端不会回显）。
    Object.assign(form, createAiSettingsForm(normalized));
    return normalized;
  }

  // 用户一旦修改表单，旧的校验/服务端错误提示即失效，避免显示过期错误。
  watch(
    form,
    () => {
      if (actionError.value) actionError.value = "";
      if (validationMessages.value.length > 0) validationMessages.value = [];
      if (Object.keys(fieldErrors.value).length > 0) fieldErrors.value = {};
    },
    { deep: true },
  );

  /**
   * 加载/重新加载配置。403 单独处理；重新加载失败时保留当前已展示的配置。
   * @returns {Promise<boolean>}
   */
  async function loadSettings() {
    if (saving.value) return false;
    const version = ++loadVersion;
    if (controller) controller.abort();
    const current = new AbortController();
    controller = current;
    loading.value = true;
    forbidden.value = false;
    loadError.value = "";
    try {
      const response = await getAiSettings(current.signal);
      if (version !== loadVersion || current.signal.aborted) return false;
      if (!isSettingsPayload(response?.data)) {
        if (saved.value) {
          actionError.value = "重新加载失败：AI 配置响应格式无效，当前已展示的配置保持不变。";
        } else {
          loadError.value = "AI 配置响应格式无效，请稍后重试。";
        }
        return false;
      }
      applySettings(response.data);
      clearFeedback();
      return true;
    } catch (error) {
      if (version !== loadVersion || current.signal.aborted) return false;
      const extracted = extractAiSettingsError(error, "加载 AI 配置失败，请稍后重试");
      if (extracted.status === 403) {
        forbidden.value = true;
        saved.value = null;
        // 仅保留服务端明确返回的说明；通用加载失败文案不作为权限说明展示。
        loadError.value =
          extracted.message === "加载 AI 配置失败，请稍后重试" ? "" : extracted.message;
        clearFeedback();
        return false;
      }
      if (saved.value) {
        actionError.value = `重新加载失败：${extracted.message}，当前已展示的配置保持不变。`;
      } else {
        loadError.value = extracted.message;
      }
      return false;
    } finally {
      if (version === loadVersion) loading.value = false;
    }
  }

  /**
   * 校验并保存配置。校验失败时只更新错误提示，不发送请求；服务端失败时保留表单输入。
   * @returns {Promise<boolean>}
   */
  async function saveSettings() {
    if (saving.value || loading.value || !saved.value) return false;
    const validation = validateAiSettings(form, {
      apiKeyConfigured: saved.value.apiKeyConfigured === true,
      legacy: legacy.value,
    });
    fieldErrors.value = validation.errors;
    validationMessages.value = validation.messages;
    actionError.value = "";
    if (!validation.valid) return false;

    const payload = buildAiSettingsPayload(form, { legacy: legacy.value });
    saving.value = true;
    try {
      const response = await updateAiSettings(payload);
      let data = response?.data;
      if (!isSettingsPayload(data)) {
        // 契约要求 PUT 返回与 GET 相同的数据；缺失时回读一次以刷新界面。
        try {
          const reloaded = await getAiSettings();
          data = reloaded?.data;
        } catch {
          data = null;
        }
      }
      if (!isSettingsPayload(data)) {
        message.success(response?.message || "AI 配置已保存");
        actionError.value = "配置已保存，但最新状态刷新失败，请点击「重新加载」确认最新配置。";
        return true;
      }
      applySettings(data);
      clearFeedback();
      message.success(response?.message || "AI 配置已保存");
      return true;
    } catch (error) {
      const extracted = extractAiSettingsError(error, "保存 AI 配置失败，请稍后重试");
      if (Object.keys(extracted.fieldErrors).length > 0) {
        fieldErrors.value = extracted.fieldErrors;
      }
      if (extracted.status === 403) {
        actionError.value = "仅超级管理员可访问，无法保存 AI 配置。";
      } else if (extracted.status === 401) {
        actionError.value = "登录状态已过期，请重新登录后再保存。";
      } else {
        actionError.value = extracted.details.length
          ? `${extracted.message}：${extracted.details.join("；")}`
          : extracted.message;
      }
      message.error(actionError.value);
      return false;
    } finally {
      saving.value = false;
    }
  }

  onBeforeUnmount(() => {
    loadVersion++;
    if (controller) {
      controller.abort();
      controller = null;
    }
  });

  return {
    loading,
    saving,
    forbidden,
    loadError,
    saved,
    form,
    fieldErrors,
    validationMessages,
    actionError,
    sourceLabel,
    apiKeyStatus,
    readiness,
    apiKeyPlaceholder,
    legacy,
    previewingLimits,
    applyRecommendedLimits,
    leaseMinSeconds,
    loadSettings,
    saveSettings,
  };
}
