import { computed, onScopeDispose, ref, shallowReactive, watch } from "vue";
import { getAiCapabilities } from "@/api/scoring";
import {
  createAiReport,
  exportAiReport,
  getAiReport,
  listAiReports,
  retryAiReport,
} from "@/api/statistic";
import { normalizeStringList } from "@/domain/auth/permission";
import { getSessionEpoch, readSession, subscribeSession } from "@/domain/auth/session";
import { generateRequestId } from "@/utils/requestId";

const pageSize = 10;
const pollInterval = 3000;
const pollLimit = 30;

const reportErrors = {
  NO_VALID_SAMPLES: "当前没有有效评分样本。请先完成有效评分，再生成报告。",
  FLAGS_NOT_READY: "评分异常标记正在更新。请稍后再试。",
  AI_QUOTA_EXCEEDED: "已达 AI 使用额度，请稍后再试。",
  AI_UNAVAILABLE: "AI 报告服务暂不可用，请稍后再试。",
  AI_OUTPUT_TRUNCATED: "AI 报告输出已截断，请联系管理员检查报告输出上限。",
  AI_OUTPUT_INVALID: "报告内容未通过校验。",
};

export function reportErrorText(errorCode, fallback) {
  return Object.hasOwn(reportErrors, errorCode) ? reportErrors[errorCode] : fallback;
}

function failureStatus(error) {
  return error?.response?.status || error?.code;
}

function failureText(error, fallback) {
  return reportErrorText((error?.response?.data ?? error)?.data?.errorCode, fallback);
}

export async function decodeReportFile(blob, format) {
  if (!(blob instanceof Blob) || !["pdf", "docx"].includes(format)) {
    throw new Error("Invalid report export");
  }
  const prefix = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  if (blob.type.includes("json") || /^[\s\uFEFF]*[[{]/.test(new TextDecoder().decode(prefix))) {
    const error = JSON.parse(await blob.text());
    throw error;
  }
  const valid =
    format === "pdf"
      ? new TextDecoder().decode(prefix.subarray(0, 5)) === "%PDF-"
      : [80, 75, 3, 4].every((byte, index) => prefix[index] === byte);
  if (!valid) throw new Error("Invalid report export");
  return blob;
}

async function decodeExportError(error, format) {
  if (!(error?.response?.data instanceof Blob)) return error;
  try {
    await decodeReportFile(error.response.data, format);
  } catch (body) {
    return body?.data ? body : error;
  }
  return error;
}

function saveReport(blob, reportId, format) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  const suffix = reportId.length > 4 ? reportId.slice(-4) : "";
  link.download = `统计报告_••••${suffix}.${format}`;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function sessionIdentity({ token, sid, userInfo }, epoch) {
  const roles = normalizeStringList(userInfo?.roles);
  return {
    authenticated: Boolean(token),
    sid,
    userId: userInfo?.id,
    role: userInfo?.role,
    roles: JSON.stringify((roles.length ? roles : normalizeStringList([userInfo?.role])).sort()),
    epoch,
  };
}

export function useAiReport(projectId, isAdmin) {
  const enabled = ref(false);
  const visible = ref(false);
  const items = ref([]);
  const page = ref(1);
  const total = ref(0);
  const report = ref(null);
  const selectedId = ref(null);
  const listLoading = ref(false);
  const detailLoading = ref(false);
  const submitting = ref(false);
  const exporting = ref("");
  const listError = ref("");
  const detailError = ref("");
  const actionError = ref("");
  const pollPaused = ref(false);
  const pendingCreateKey = ref(null);
  const canReplayCreate = computed(() => Boolean(pendingCreateKey.value));

  let scope = new AbortController();
  let drawer = null;
  let detail = null;
  let timer;
  let capabilityRequest;
  let session = sessionIdentity(readSession(), getSessionEpoch());
  const retryKeys = shallowReactive(new Map());
  const canReplayRetry = computed(() => retryKeys.has(selectedId.value));
  const reportUpdates = new Map();
  let reportRevision = 0;

  function stopDetail() {
    clearTimeout(timer);
    detail?.abort();
    detail = null;
    pollPaused.value = false;
    exporting.value = "";
  }

  function close() {
    drawer?.abort();
    drawer = null;
    stopDetail();
    visible.value = false;
    items.value = [];
    reportUpdates.clear();
    report.value = null;
    selectedId.value = null;
    page.value = 1;
    total.value = 0;
    listLoading.value = false;
    detailLoading.value = false;
    submitting.value = false;
    exporting.value = "";
    listError.value = "";
    detailError.value = "";
    actionError.value = "";
  }

  function resetScope() {
    scope.abort();
    scope = new AbortController();
    capabilityRequest = null;
    pendingCreateKey.value = null;
    retryKeys.clear();
    enabled.value = false;
    close();
  }

  function refreshCapability() {
    if (!projectId.value || !isAdmin.value || !session.authenticated) return;
    if (capabilityRequest) return capabilityRequest;
    const current = scope;
    capabilityRequest = getAiCapabilities(current.signal)
      .then(({ data }) => {
        if (current !== scope) return;
        enabled.value = data?.statisticsReport === true;
        if (!enabled.value) close();
      })
      .catch(() => {
        if (current !== scope) return;
        enabled.value = false;
        close();
      })
      .finally(() => {
        if (current === scope) capabilityRequest = null;
      });
    return capabilityRequest;
  }

  const unsubscribe = subscribeSession((event) => {
    const incoming = sessionIdentity(event.session, event.epoch);
    const identityChanged =
      incoming.authenticated !== session.authenticated ||
      incoming.sid !== session.sid ||
      incoming.userId !== session.userId ||
      incoming.role !== session.role ||
      incoming.roles !== session.roles;
    // A stable sid identifies the session during rotation, including with legacy numeric user IDs.
    const sameSessionRotation =
      event.type === "synced" &&
      event.external &&
      event.tokenChanged &&
      incoming.authenticated &&
      incoming.sid &&
      !identityChanged;
    const changed = identityChanged || (incoming.epoch !== session.epoch && !sameSessionRotation);
    session = incoming;
    if (changed) {
      resetScope();
      void refreshCapability();
    }
  });

  watch(
    [projectId, isAdmin],
    () => {
      resetScope();
      void refreshCapability();
    },
    { immediate: true, flush: "sync" },
  );

  const refreshOnFocus = () => {
    void refreshCapability();
  };
  if (typeof window !== "undefined") {
    window.addEventListener("focus", refreshOnFocus);
  }
  onScopeDispose(() => {
    unsubscribe();
    if (typeof window !== "undefined") window.removeEventListener("focus", refreshOnFocus);
    resetScope();
  });

  function revokeOnDenied(error) {
    if (![401, 403].includes(failureStatus(error))) return false;
    resetScope();
    return true;
  }

  async function open() {
    if (!enabled.value || drawer) return;
    const current = new AbortController();
    drawer = current;
    visible.value = true;
    listLoading.value = true;
    await refreshCapability();
    if (current === drawer) await loadPage(1, true);
  }

  async function loadPage(nextPage = page.value, selectFirst = false) {
    const current = drawer;
    if (!current) return;
    listLoading.value = true;
    listError.value = "";
    const revision = reportRevision;
    const observedKeys = new Map(retryKeys);
    try {
      const { data } = await listAiReports(projectId.value, nextPage, pageSize, current.signal);
      if (current !== drawer) return;
      items.value = data.items.map((item) => {
        confirmRetry(item, observedKeys.get(item.reportId));
        const update = reportUpdates.get(item.reportId);
        return update?.revision > revision ? update.data : item;
      });
      total.value = data.total;
      page.value = data.page;
      if (selectFirst && !selectedId.value && items.value.length) void select(items.value[0]);
    } catch (error) {
      if (current === drawer && !revokeOnDenied(error)) {
        listError.value = failureText(error, "无法加载报告历史，请重试。");
      }
    } finally {
      if (current === drawer) listLoading.value = false;
    }
  }

  function confirmRetry(item, observedKey) {
    if (
      observedKey &&
      retryKeys.get(item.reportId) === observedKey &&
      (item.status === "GENERATING" || item.status === "READY")
    ) {
      retryKeys.delete(item.reportId);
    }
  }

  function updateReport(data) {
    reportUpdates.set(data.reportId, { revision: ++reportRevision, data });
    report.value = data;
    items.value = items.value.map((item) => (item.reportId === data.reportId ? data : item));
  }

  function schedulePoll(attempt, read) {
    if (attempt < pollLimit) timer = setTimeout(() => void read(attempt + 1), pollInterval);
    else pollPaused.value = true;
  }

  async function select(item, accepted = false) {
    if (!drawer || !item?.reportId) return;
    stopDetail();
    const current = new AbortController();
    detail = current;
    selectedId.value = item.reportId;
    detailError.value = "";
    actionError.value = "";
    report.value = null;
    if (accepted) updateReport(item);
    detailLoading.value = !accepted;
    const id = projectId.value;

    async function read(attempt) {
      const observedKey = retryKeys.get(item.reportId);
      try {
        const { data } = await getAiReport(id, item.reportId, current.signal);
        if (current !== detail) return;
        confirmRetry(data, observedKey);
        updateReport(data);
        if (data.status === "GENERATING") schedulePoll(attempt, read);
      } catch (error) {
        if (current !== detail || revokeOnDenied(error)) return;
        detailError.value = failureText(error, "无法获取报告状态，请刷新详情后重试。");
      } finally {
        if (current === detail) detailLoading.value = false;
      }
    }

    if (accepted && item.status === "GENERATING") schedulePoll(0, read);
    else await read(0);
  }

  function refreshDetail() {
    return select({ reportId: selectedId.value });
  }

  async function submit(reportId, replay = false) {
    const current = drawer;
    if (!current || submitting.value || listLoading.value) return;
    if (
      reportId &&
      (report.value?.reportId !== reportId ||
        report.value.status !== "FAILED" ||
        !report.value.retryable)
    )
      return;

    const selected = selectedId.value;
    const previousKey = reportId ? retryKeys.get(reportId) : pendingCreateKey.value;
    if (replay && !previousKey) return;
    const key = (reportId || replay ? previousKey : null) || generateRequestId();
    if (reportId) retryKeys.set(reportId, key);
    else pendingCreateKey.value = key;
    const completeAction = () => {
      if (reportId) {
        if (retryKeys.get(reportId) === key) retryKeys.delete(reportId);
      } else if (pendingCreateKey.value === key) {
        pendingCreateKey.value = null;
      }
    };
    submitting.value = true;
    actionError.value = "";

    try {
      const { data } = reportId
        ? await retryAiReport(projectId.value, reportId, key, current.signal)
        : await createAiReport(projectId.value, key, current.signal);
      if (current !== drawer) return;
      completeAction();
      if (selected === selectedId.value) await select(data, true);
      if (current === drawer) await loadPage(reportId ? page.value : 1);
      if (
        current === drawer &&
        reportId &&
        previousKey &&
        data.status === "FAILED" &&
        report.value?.reportId === reportId &&
        report.value.status === "FAILED"
      ) {
        actionError.value = report.value.retryable
          ? "上次重试已受理，报告再次生成失败。可点「重试生成」开始新一轮。"
          : "上次重试已受理，报告再次生成失败。";
      }
    } catch (error) {
      if (current !== drawer || revokeOnDenied(error)) return;
      const payload = error?.response?.data ?? error;
      const retryable = payload?.retryable ?? payload?.data?.retryable;
      const status = payload?.code;
      if (typeof status === "number" && retryable !== true) completeAction();

      if (reportId && status === 409 && retryable !== true) {
        if (selected === selectedId.value) await refreshDetail();
        if (current === drawer) await loadPage();
        if (current === drawer && selected === selectedId.value) {
          actionError.value = "报告状态已变化，请查看最新详情。";
        }
        return;
      }
      if (current === drawer && selected === selectedId.value) {
        actionError.value = failureText(
          error,
          reportId || !canReplayCreate.value
            ? "无法提交报告请求，请重试。"
            : "尚未确认报告是否受理。可查看历史，或重试上次提交。",
        );
      }
    } finally {
      if (current === drawer) submitting.value = false;
    }
  }

  async function download(format) {
    const current = detail;
    const item = report.value;
    if (
      !current ||
      item?.status !== "READY" ||
      exporting.value ||
      !["pdf", "docx"].includes(format)
    )
      return;
    exporting.value = format;
    actionError.value = "";
    try {
      const blob = await exportAiReport(projectId.value, item.reportId, format, current.signal);
      const file = await decodeReportFile(blob, format);
      if (current === detail) saveReport(file, item.reportId, format);
    } catch (error) {
      const body = await decodeExportError(error, format);
      if (current === detail && !revokeOnDenied(error)) {
        actionError.value = failureText(body, "导出失败，请重试。");
      }
    } finally {
      if (current === detail) exporting.value = "";
    }
  }

  return {
    enabled,
    visible,
    items,
    page,
    pageSize,
    total,
    report,
    selectedId,
    listLoading,
    detailLoading,
    submitting,
    exporting,
    listError,
    detailError,
    actionError,
    pollPaused,
    canReplayCreate,
    canReplayRetry,
    open,
    close,
    select,
    loadPage,
    refreshDetail,
    download,
    create: () => submit(),
    replayCreate: () => submit(undefined, true),
    retry: () => (report.value?.reportId ? submit(report.value.reportId) : undefined),
  };
}
