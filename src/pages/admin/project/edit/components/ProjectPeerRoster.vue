<template>
  <section class="peer-roster" data-testid="peer-roster" :aria-busy="Boolean(operation)">
    <header class="roster-header">
      <div>
        <h3>学生互评名单</h3>
        <p>
          分组学生每人只属于一个作品组，独立评价除本组外的所有作品组。「仅评审」学生可评价全部作品组。
        </p>
      </div>
      <div class="roster-actions">
        <el-button
          data-testid="peer-roster-refresh"
          :loading="operation === 'load'"
          :disabled="Boolean(operation)"
          @click="requestRefresh"
        >
          刷新名单
        </el-button>
        <el-button
          v-if="roster?.editable"
          type="primary"
          data-testid="peer-roster-save"
          :disabled="!canSave"
          :loading="operation === 'save'"
          @click="pendingAction = 'save'"
        >
          {{ roster.enabled ? "保存互评名单" : "保存并开启互评" }}
        </el-button>
      </div>
    </header>

    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
    <el-skeleton v-if="!roster && operation === 'load'" :rows="4" animated />

    <template v-if="roster">
      <div class="roster-status" role="status">
        <el-tag :type="roster.enabled ? 'success' : 'info'" effect="plain">
          {{ roster.enabled ? "互评已启用" : "互评未启用" }}
        </el-tag>
        <span>共 {{ progress.total }} 人</span>
        <span>已分组 {{ progress.assigned }} 人</span>
        <span>仅评审 {{ progress.reviewOnly }} 人</span>
        <span
          :class="{ 'unassigned-count': progress.unassigned }"
          data-testid="peer-roster-progress"
        >
          待分配 {{ progress.unassigned }} 人
        </span>
        <span>{{ roster.groups.length }} 个作品组</span>
        <span v-if="dirty">有未保存的互评分配</span>
      </div>

      <el-alert
        v-if="blockedReason"
        :title="blockedReason"
        type="warning"
        :closable="false"
        show-icon
      />
      <p v-if="!roster.enabled" class="roster-note">
        请先核对评分人和作品组。开启互评后不能增删评分人或作品组，未开启时沿用普通评分。
      </p>
      <p v-if="roster.editable" class="roster-note">首份评分提交后，互评名单和分组将锁定。</p>

      <template v-if="roster.members.length">
        <div class="roster-filters">
          <el-input
            v-model="query"
            class="roster-search"
            data-testid="peer-roster-search"
            placeholder="输入学生姓名或账号"
            aria-label="搜索学生姓名或账号"
            clearable
          />
          <el-checkbox v-model="onlyUnassigned">仅显示待分配</el-checkbox>
        </div>

        <div v-if="canEdit" class="batch-assignment">
          <div class="batch-selection">
            <el-checkbox
              :model-value="pageSelected"
              :indeterminate="somePageSelected"
              :disabled="!pageMembers.length || Boolean(operation)"
              @change="togglePage"
            >
              全选本页
            </el-checkbox>
            <span aria-live="polite">
              已选 {{ selectedMembers.size }} 人<span v-if="hiddenSelection"
                >（{{ hiddenSelection }} 人在本页以外）</span
              >
            </span>
            <el-button
              v-if="selectedMembers.size"
              link
              type="primary"
              :disabled="Boolean(operation)"
              @click="selectedMembers.clear()"
            >
              清空选择
            </el-button>
          </div>
          <div class="batch-change">
            <el-select
              v-model="batchPlacement"
              class="group-select"
              data-testid="peer-roster-batch-group"
              placeholder="选择作品组或仅评审"
              aria-label="批量分配的作品组或仅评审"
              filterable
              clearable
              :disabled="Boolean(operation)"
            >
              <el-option :label="REVIEW_ONLY_LABEL" :value="PEER_REVIEW_ONLY" />
              <el-option
                v-for="group in roster.groups"
                :key="group.groupId"
                :label="group.name"
                :value="group.groupId"
              />
            </el-select>
            <el-button
              data-testid="peer-roster-apply-batch"
              :disabled="!selectedMembers.size || !batchPlacement || Boolean(operation)"
              @click="assignSelected"
            >
              批量分配
            </el-button>
          </div>
        </div>

        <ul v-if="pageMembers.length" class="member-list" aria-label="互评学生名单">
          <li
            v-for="member in pageMembers"
            :key="member.userId"
            class="member-row"
            data-testid="peer-roster-member"
            :data-user-id="member.userId"
          >
            <el-checkbox
              v-if="canEdit"
              :model-value="selectedMembers.has(member.userId)"
              :aria-label="`选择 ${member.name || member.username}`"
              :disabled="Boolean(operation)"
              @change="toggleMember(member.userId, $event)"
            />
            <div class="member-info">
              <strong>{{ member.name || member.username }}</strong>
              <span v-if="member.name">{{ member.username }}</span>
            </div>
            <el-select
              v-if="canEdit"
              :model-value="assignments.get(member.userId)"
              class="member-group"
              data-testid="peer-roster-member-group"
              :aria-label="`${member.name || member.username}的互评分配`"
              placeholder="待分配"
              filterable
              clearable
              :disabled="Boolean(operation)"
              @update:model-value="assignMember(member.userId, $event)"
            >
              <el-option :label="REVIEW_ONLY_LABEL" :value="PEER_REVIEW_ONLY" />
              <el-option
                v-for="group in roster.groups"
                :key="group.groupId"
                :label="group.name"
                :value="group.groupId"
              />
            </el-select>
            <span v-else class="member-group">{{
              assignmentLabels.get(assignments.get(member.userId)) || "待分配"
            }}</span>
          </li>
        </ul>
        <p v-else class="roster-note">没有符合筛选条件的学生。</p>

        <el-pagination
          v-if="filteredMembers.length > PAGE_SIZE"
          v-model:current-page="page"
          layout="prev, pager, next"
          :pager-count="5"
          :page-size="PAGE_SIZE"
          :total="filteredMembers.length"
        />
      </template>
    </template>

    <el-dialog
      :model-value="Boolean(pendingAction)"
      :title="actionTitle"
      width="min(440px, calc(100% - 32px))"
      append-to-body
      :close-on-click-modal="false"
      @update:model-value="pendingAction = null"
    >
      <p>{{ actionDescription }}</p>
      <template #footer>
        <el-button @click="pendingAction = null">取消</el-button>
        <el-button type="primary" data-testid="peer-roster-confirm" @click="confirmAction">
          {{ actionTitle }}
        </el-button>
      </template>
    </el-dialog>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from "vue";
import { ElMessage } from "element-plus";
import { getPeerRoster, savePeerRoster } from "@/api/peerRoster";
import { getSessionEpoch, subscribeSession } from "@/domain/auth/session";
import {
  PEER_REVIEW_ONLY,
  assignPeerRosterMembers,
  buildPeerRosterPayload,
  createPeerRosterAssignments,
  filterPeerRosterMembers,
  getPeerRosterProgress,
  hasPeerRosterChanges,
} from "@/domain/peerRoster";
import { useUserStore } from "@/stores/modules/userStore";

const PAGE_SIZE = 25;
const REVIEW_ONLY_LABEL = "仅评审（可评全部组）";
const props = defineProps({
  projectId: { type: String, required: true },
  setupPending: { type: Boolean, default: false },
});
const emit = defineEmits(["dirty-change", "saving-change", "saved"]);

const userStore = useUserStore();
const sessionVersion = ref(0);

const roster = shallowRef(null);
const assignments = ref(new Map());
const selectedMembers = reactive(new Set());
const query = ref("");
const onlyUnassigned = ref(false);
const page = ref(1);
const batchPlacement = ref(null);
const operation = ref(null);
const error = ref("");
const needsRefresh = ref(false);
const pendingAction = ref(null);
let scope = null;
let observedEpoch = getSessionEpoch();
const unsubscribe = subscribeSession(({ epoch, session, type }) => {
  if (observedEpoch === epoch) return;
  observedEpoch = epoch;
  if (
    type === "synced" &&
    session?.token &&
    session.sid &&
    scope?.sid === session.sid &&
    scope.userId &&
    scope.userId === session.userInfo?.id
  ) {
    // 同一账号在其他标签页刷新令牌时保留当前草稿和请求。
    scope.epoch = epoch;
    return;
  }
  sessionVersion.value++;
});

const dirty = computed(() => roster.value && hasPeerRosterChanges(roster.value, assignments.value));
watch(dirty, (changed) => emit("dirty-change", Boolean(changed)));
watch(
  () => operation.value === "save",
  (saving) => emit("saving-change", saving),
);

const progress = computed(() => getPeerRosterProgress(roster.value, assignments.value));
const assignmentLabels = computed(
  () =>
    new Map([
      ...roster.value.groups.map(({ groupId, name }) => [groupId, name]),
      [PEER_REVIEW_ONLY, REVIEW_ONLY_LABEL],
    ]),
);
const filteredMembers = computed(() =>
  roster.value
    ? filterPeerRosterMembers(roster.value, assignments.value, query.value, onlyUnassigned.value)
    : [],
);
const pageMembers = computed(() =>
  filteredMembers.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE),
);
const pageSelected = computed(
  () =>
    pageMembers.value.length > 0 &&
    pageMembers.value.every(({ userId }) => selectedMembers.has(userId)),
);
const somePageSelected = computed(
  () => !pageSelected.value && pageMembers.value.some(({ userId }) => selectedMembers.has(userId)),
);
const hiddenSelection = computed(
  () =>
    selectedMembers.size -
    pageMembers.value.filter(({ userId }) => selectedMembers.has(userId)).length,
);

watch([query, onlyUnassigned], () => {
  page.value = 1;
});
watch(
  () => filteredMembers.value.length,
  (count) => {
    page.value = Math.min(page.value, Math.max(1, Math.ceil(count / PAGE_SIZE)));
  },
);

const blockedReason = computed(() => {
  if (!roster.value) return "";
  if (roster.value.groups.length < 2) return "请在「项目内受评分的小组」配置并保存至少两个作品组。";
  if (roster.value.members.length === 0) return "请在「评审团配置」添加并保存参加互评的学生。";
  if (roster.value.members.some((member) => member.available === false))
    return roster.value.enabled
      ? "名单内存在已删除或停用的评分人，请核查账号状态。"
      : "存在已删除或停用的评分人，请在「评审团配置」中移除或更换后再开启互评。";
  if (!roster.value.editable) return "项目已有评分，互评名单已锁定。";
  if (props.setupPending)
    return "项目的评审成员或作品组有未保存的更改。请先保存项目配置，再编辑互评名单。";
  return "";
});
const canEdit = computed(() =>
  Boolean(roster.value?.editable && !blockedReason.value && !needsRefresh.value),
);
const payload = computed(() =>
  canEdit.value ? buildPeerRosterPayload(roster.value, assignments.value) : null,
);
const canSave = computed(() =>
  Boolean(payload.value && !operation.value && (!roster.value.enabled || dirty.value)),
);
const actionTitle = computed(() => {
  if (pendingAction.value === "refresh") return "刷新名单";
  return roster.value?.enabled ? "保存互评名单" : "开启学生互评";
});
const actionDescription = computed(() => {
  if (pendingAction.value === "refresh")
    return "加载成功后将用服务器上的名单替换当前未保存的分配。";
  return roster.value?.enabled
    ? "确认保存本项目的互评分组？首份评分提交后，名单和分组将锁定。"
    : "开启后不能增删评分人或作品组。组内成员独立评价除本组外的所有作品组，仅评审成员可评价全部组。首份评分提交前仍可调整组别和仅评审身份。";
});

function isCurrent(request) {
  return (
    scope === request &&
    !request.controller.signal.aborted &&
    request.projectId === props.projectId &&
    request.userId === userStore.userInfo?.id &&
    request.sid === userStore.sid &&
    request.epoch === getSessionEpoch()
  );
}

watch(
  () => [
    props.projectId,
    userStore.isLogin,
    userStore.userInfo?.id,
    userStore.sid,
    sessionVersion.value,
  ],
  ([projectId, isLogin, userId, sid]) => {
    scope?.controller.abort();
    scope = null;
    roster.value = null;
    assignments.value = new Map();
    selectedMembers.clear();
    query.value = "";
    onlyUnassigned.value = false;
    page.value = 1;
    batchPlacement.value = null;
    operation.value = null;
    error.value = "";
    needsRefresh.value = false;
    pendingAction.value = null;
    if (!projectId || !isLogin) return;
    scope = { projectId, userId, sid, epoch: getSessionEpoch(), controller: new AbortController() };
    void loadRoster(scope);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  unsubscribe();
  scope?.controller.abort();
  scope = null;
  emit("dirty-change", false);
  emit("saving-change", false);
});

function applyRoster(data, projectId) {
  if (
    data?.projectId !== projectId ||
    typeof data.revision !== "string" ||
    !Array.isArray(data.groups) ||
    !Array.isArray(data.members)
  ) {
    throw new Error("互评名单响应格式无效");
  }
  assignments.value = createPeerRosterAssignments(data);
  roster.value = data;
  selectedMembers.clear();
  batchPlacement.value = null;
  needsRefresh.value = false;
}

async function loadRoster(request) {
  if (!request || !isCurrent(request) || operation.value) return;
  operation.value = "load";
  error.value = "";
  try {
    const { data } = await getPeerRoster(request.projectId, request.controller.signal);
    if (isCurrent(request)) applyRoster(data, request.projectId);
  } catch {
    if (isCurrent(request)) {
      error.value = needsRefresh.value
        ? "刷新失败，当前分配仍保留。请刷新名单后再保存。"
        : "加载互评名单失败，请重试刷新名单。";
    }
  } finally {
    if (isCurrent(request)) operation.value = null;
  }
}

function requestRefresh() {
  if (dirty.value) pendingAction.value = "refresh";
  else void loadRoster(scope);
}

function confirmAction() {
  const action = pendingAction.value;
  pendingAction.value = null;
  if (action === "refresh") void loadRoster(scope);
  if (action === "save") void submitRoster();
}

function toggleMember(userId, selected) {
  if (selected) selectedMembers.add(userId);
  else selectedMembers.delete(userId);
}

function togglePage(selected) {
  pageMembers.value.forEach(({ userId }) => toggleMember(userId, selected));
}

function assignMember(userId, placement) {
  if (!canEdit.value || operation.value) return;
  assignPeerRosterMembers(roster.value, assignments.value, [userId], placement || null);
  selectedMembers.delete(userId);
}

function assignSelected() {
  if (!canEdit.value || !batchPlacement.value || operation.value) return;
  assignPeerRosterMembers(roster.value, assignments.value, selectedMembers, batchPlacement.value);
  selectedMembers.clear();
  batchPlacement.value = null;
}

async function submitRoster() {
  const request = scope;
  if (!canSave.value || !request || !isCurrent(request)) return;
  const firstSave = !roster.value.enabled;
  const body = payload.value;
  operation.value = "save";
  error.value = "";
  try {
    const { data } = await savePeerRoster(request.projectId, body, request.controller.signal);
    if (!isCurrent(request)) return;
    applyRoster(data, request.projectId);
    emit("saved", request.projectId);
    ElMessage.success(firstSave ? "学生互评已开启" : "互评名单已保存");
  } catch (failure) {
    if (!isCurrent(request)) return;
    const responseCode = failure?.response?.data?.code ?? failure?.code;
    if (Number(responseCode) === 409 || failure?.response?.status === 409) {
      needsRefresh.value = true;
      error.value = "服务器名单已变更或项目已有评分。当前分配仍保留，请刷新名单后再继续。";
    } else {
      error.value =
        "保存互评名单失败，当前分配仍保留。请重试。如果项目的成员或作品组有变更，请先刷新名单。";
    }
  } finally {
    if (isCurrent(request)) operation.value = null;
  }
}
</script>

<style scoped>
.peer-roster {
  display: grid;
  gap: 14px;
  min-width: 0;
  padding: 20px 0;
}

.roster-header,
.roster-actions,
.roster-status,
.roster-filters,
.batch-assignment,
.batch-selection,
.batch-change {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.roster-header,
.batch-assignment {
  justify-content: space-between;
}

.roster-header h3,
.roster-header p,
.roster-note {
  margin: 0;
}

.roster-header h3 {
  margin-bottom: 6px;
  color: var(--text);
}

.roster-header p,
.roster-note,
.roster-status,
.batch-selection {
  color: var(--text-secondary);
  font-size: 14px;
}

.unassigned-count {
  color: var(--el-color-warning-dark-2);
  font-weight: 600;
}

.roster-search,
.group-select {
  width: min(100%, 248px);
}

.batch-assignment {
  padding: 12px;
  border-radius: 8px;
  background-color: var(--bg-secondary);
  border: 1px solid var(--border);
}

.member-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.member-row {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 10px 2px;
  border-bottom: 1px solid var(--border);
}

.member-info {
  display: grid;
  flex: 1 1 120px;
  gap: 3px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.member-info span {
  color: var(--text-secondary);
  font-size: 13px;
}

.member-group {
  flex: 0 1 248px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.roster-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

@media (max-width: 560px) {
  .batch-change {
    width: 100%;
  }

  .batch-change .group-select {
    flex: 1 1 140px;
    min-width: 0;
  }

  .member-group {
    flex: 1 1 120px;
  }
}
</style>
