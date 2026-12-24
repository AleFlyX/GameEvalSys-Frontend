import { computed, onScopeDispose, ref, watch } from "vue";
import { getAiCapabilities } from "@/api/scoring";
import { generateScoreReview, getScoreReviewBasis, listScoreReviewGroups } from "@/api/statistic";
import { getSessionEpoch, readSession, subscribeSession } from "@/domain/auth/session";
import { normalizeStringList } from "@/domain/auth/permission";
import { generateRequestId } from "@/utils/requestId";
import {
  createReviewRequests,
  hasCurrentReviewBasis,
  revalidatedReview,
  reviewGroups,
} from "./submissionReviewState";

const recheckInterval = 5000;
const basisChanged = "已提交评分发生变化。请重新查询样本范围。";
const unavailable = "复核暂不可用。";
const capabilityDisabled = new Error(unavailable);
const statusOf = (error) => Number(error?.response?.status ?? error?.code);

function reviewIdentity({ token, sid, userInfo }, epoch) {
  return JSON.stringify([
    Boolean(token),
    sid,
    userInfo?.id,
    userInfo?.role,
    normalizeStringList(userInfo?.roles).sort(),
    normalizeStringList(userInfo?.permissions ?? userInfo?.permissionCodes).sort(),
    epoch,
  ]);
}

export function useSubmissionReview(projectId, canManage) {
  const groups = ref([]);
  const visible = ref(false);
  const groupId = ref("");
  const basis = ref(null);
  const result = ref(null);
  const pending = ref("");
  const message = ref("");
  const enabled = computed(() => groups.value.length > 0);
  const currentResult = computed(() => (pending.value === "checking" ? null : result.value));
  let identity = reviewIdentity(readSession(), getSessionEpoch());
  let discovery;
  const requests = createReviewRequests();
  let timer;
  let retry;

  function clearSelection() {
    clearTimeout(timer);
    requests.invalidate();
    basis.value = null;
    result.value = null;
    pending.value = "";
    message.value = "";
  }

  function close() {
    visible.value = false;
    groupId.value = "";
    retry = null;
    clearSelection();
  }

  function resetScope() {
    discovery?.abort();
    discovery = null;
    groups.value = [];
    close();
  }

  async function discover() {
    const id = projectId.value;
    if (discovery || typeof id !== "string" || !id || !canManage.value || !readSession().token)
      return;
    const current = new AbortController();
    discovery = current;
    try {
      const { data: capabilities } = await getAiCapabilities(current.signal);
      if (current !== discovery) return;
      if (capabilities?.submissionReview !== true) {
        resetScope();
        return;
      }
      const { data } = await listScoreReviewGroups(id, current.signal);
      if (current !== discovery) return;
      groups.value = reviewGroups(capabilities, data);
      if (!groups.value.length) close();
      if (groupId.value && !groups.value.some((group) => group.groupId === groupId.value)) {
        groupId.value = "";
        retry = null;
        clearSelection();
      }
    } catch {
      if (current === discovery) resetScope();
    } finally {
      if (current === discovery) discovery = null;
    }
  }

  function open() {
    if (!enabled.value) return;
    visible.value = true;
    void discover();
  }

  function scheduleCheck() {
    clearTimeout(timer);
    timer = setTimeout(() => void checkResult(false), recheckInterval);
  }

  async function readBasis(id, group, signal) {
    const { data: capabilities } = await getAiCapabilities(signal);
    if (capabilities?.submissionReview !== true) throw capabilityDisabled;
    const { data } = await getScoreReviewBasis(id, group, signal);
    if (data?.projectId !== id || data?.groupId !== group) throw new Error(unavailable);
    return data;
  }

  function reportFailure(error, current, fallback) {
    if (!requests.isCurrent(current)) return;
    const status = statusOf(error);
    clearSelection();
    if (error === capabilityDisabled || [401, 403, 404].includes(status)) {
      discovery?.abort();
      discovery = null;
      groups.value = [];
      retry = null;
      message.value = unavailable;
      return;
    }
    message.value = status === 409 ? basisChanged : fallback;
    if (status === 409) retry = null;
  }

  async function refreshBasis() {
    clearSelection();
    if (!visible.value || !groups.value.some((group) => group.groupId === groupId.value)) return;
    const current = requests.start();
    pending.value = "loading";
    try {
      const data = await readBasis(projectId.value, groupId.value, current.signal);
      if (!requests.isCurrent(current)) return;
      basis.value = data;
      if (retry?.version !== data.version) retry = null;
    } catch (error) {
      reportFailure(error, current, "暂时无法查询样本范围。请重试。");
    } finally {
      if (requests.isCurrent(current)) {
        requests.finish(current);
        pending.value = "";
      }
    }
  }

  function select(group) {
    groupId.value = group;
    retry = null;
    void refreshBasis();
  }

  async function checkResult(onFocus) {
    if (!result.value) return;
    if (pending.value) {
      if (onFocus && pending.value === "refreshing") pending.value = "checking";
      return;
    }
    clearTimeout(timer);
    const current = requests.start();
    pending.value = onFocus ? "checking" : "refreshing";
    try {
      const data = await readBasis(projectId.value, groupId.value, current.signal);
      if (!requests.isCurrent(current)) return;
      result.value = revalidatedReview(data, result.value);
      if (!result.value) {
        clearSelection();
        retry = null;
        message.value = basisChanged;
        return;
      }
      basis.value = data;
      scheduleCheck();
    } catch (error) {
      reportFailure(error, current, "无法确认样本是否仍然有效。请重新查询。");
    } finally {
      if (requests.isCurrent(current)) {
        requests.finish(current);
        pending.value = "";
      }
    }
  }

  async function generate() {
    if (
      !enabled.value ||
      !visible.value ||
      pending.value ||
      !hasCurrentReviewBasis(basis.value, basis.value)
    )
      return;
    const id = projectId.value;
    const group = groupId.value;
    const { version } = basis.value;
    const key = retry?.version === version ? retry.key : generateRequestId();
    retry = { version, key };
    clearTimeout(timer);
    const current = requests.start();
    result.value = null;
    pending.value = "generating";
    message.value = "";
    try {
      const { data: generated } = await generateScoreReview(
        id,
        group,
        version,
        key,
        current.signal,
      );
      if (!requests.isCurrent(current)) return;
      const data = await readBasis(id, group, current.signal);
      if (!requests.isCurrent(current)) return;
      if (!hasCurrentReviewBasis(data, generated)) {
        clearSelection();
        retry = null;
        message.value = basisChanged;
        return;
      }
      if (
        !Array.isArray(generated.points) ||
        !generated.points.every(
          (point) => typeof point?.key === "string" && typeof point.text === "string",
        )
      )
        throw new Error(unavailable);
      basis.value = data;
      result.value = generated;
      retry = null;
      scheduleCheck();
    } catch (error) {
      reportFailure(error, current, "复核生成失败或超时。请重新查询后重试。");
    } finally {
      if (requests.isCurrent(current)) {
        requests.finish(current);
        pending.value = "";
      }
    }
  }

  function cancel() {
    clearSelection();
    message.value = "已取消本次查看。请重新查询样本范围。";
  }

  function focus() {
    if (result.value) void checkResult(true);
    else void discover();
  }

  const unsubscribe = subscribeSession(({ session, epoch }) => {
    const incoming = reviewIdentity(session, epoch);
    if (incoming === identity) return;
    identity = incoming;
    resetScope();
    void discover();
  });
  watch(
    [projectId, canManage],
    () => {
      resetScope();
      void discover();
    },
    { immediate: true, flush: "sync" },
  );
  window.addEventListener("focus", focus);
  onScopeDispose(() => {
    unsubscribe();
    window.removeEventListener("focus", focus);
    resetScope();
  });

  return {
    groups,
    visible,
    groupId,
    basis,
    currentResult,
    pending,
    message,
    enabled,
    open,
    close,
    select,
    refreshBasis,
    generate,
    cancel,
  };
}
