<template>
  <div class="group-scoring-page">
    <section class="page-hero">
      <BaseCard class="hero-main" shadow="always">
        <MyBtn type="link" class="back-link" @click="$router.push(isClassroomTask ? '/home' : '/scoring')">
          <el-icon>
            <ArrowLeft />
          </el-icon>
          {{ isClassroomTask ? '返回首页' : '返回项目列表' }}
        </MyBtn>

        <div class="hero-copy">
          <p class="eyebrow">评分任务流</p>
          <h2>{{ projectName }}</h2>
          <p>按任务卡逐个完成小组评分，未评分任务会优先显示在前面。</p>
        </div>
      </BaseCard>

      <BaseCard root-class="hero-summary" shadow="always">
        <BaseCard shadow="hover">
          <div class="summary-item">
            <span>全部小组</span>
            <strong>{{ groupList.length }}</strong>
          </div>
        </BaseCard>
        <BaseCard shadow="hover">
          <div class="summary-item">
            <span>未评分</span>
            <strong>{{ historyUnavailable ? '—' : pendingCount }}</strong>
          </div>
        </BaseCard>
        <BaseCard shadow="hover">
          <div class="summary-item">
            <span>已评分</span>
            <strong>{{ historyUnavailable ? '—' : scoredCount }}</strong>
          </div>
        </BaseCard>
      </BaseCard>
    </section>

    <BaseCard v-if="isClassroomTask && loadState !== 'ready'">
      <el-empty :description="loadState === 'loading' ? '正在加载互评任务' : accessMessage">
        <MyBtn v-if="loadState === 'failed'" @click="loadProject">重新加载</MyBtn>
      </el-empty>
    </BaseCard>
    <template v-else>
    <BaseCard class="toolbar-panel" shadow="always">
      <div class="toolbar-main">
        <SearchInput ref="searchBarRef" @search="handleSearch" :showAddBtn="false" size="middle" immediate :delay="200">
          <template #operations>
            <MyBtn @click="handleResetSearch">重置</MyBtn>
          </template>
        </SearchInput>
      </div>

      <el-alert v-if="historyUnavailable" type="warning" :closable="false" title="评分历史暂不可用，再次交分可能覆盖原评分。">
        <el-button link type="primary" @click="handleRefresh">重新加载</el-button>
      </el-alert>
      <div v-else class="filter-tabs">
        <button v-for="tab in statusTabs" :key="tab.name" type="button" class="filter-tab"
          :class="{ active: activeName === tab.name }" @click="activeName = tab.name">
          <span>{{ tab.label }}</span>
          <strong>{{ tab.count }}</strong>
        </button>
      </div>
    </BaseCard>

    <BaseCard class="task-section">
      <h3 v-if="historyUnavailable">可评分的小组</h3>
      <div v-else class="section-head">
        <div>
          <h3>{{ currentSectionTitle }}</h3>
          <p>{{ currentSectionDescription }}</p>
        </div>
      </div>

      <el-empty v-if="filteredGroups.length === 0" description="当前筛选下暂无小组数据" />
      <div v-else class="group-card-list">
        <ScoringGroupCard :groups="filteredGroups" :can-score="canScoreProject"
          @score="openScoring" @view-score="viewScore" />
      </div>
    </BaseCard>

    <ScoreProject v-if="selectedGroup" :key="selectedGroup.id" v-model:visible="showScoringFormDialog"
      :project-id="projectId" :project-name="projectName" :group-data="selectedGroup"
      :is-session-current="formAccess" @refresh="handleRefresh" />
    <ScoringDetails v-model:visible="showScoringDetailDialog" :selected-group="selectedGroup"
      :scoring-details="scoringDetails" :scoring-std-details="scoringStdDetails" :total-score="totalScore" />
    </template>
  </div>
</template>

<script setup>
import { normalizeScoringId } from '@/utils/scoringStandard';
import { computed, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ArrowLeft } from '@element-plus/icons-vue';

import ScoreProject from './components/ScoreProject.vue';
import MyBtn from '@/components/common/form/MyBtn.vue';
import ScoringDetails from './components/ScoringDetails.vue';
import BaseCard from '@/components/common/data/BaseCard.vue';
import ScoringGroupCard from './components/ScoringGroupCard.vue';

import { useProjectStore } from '@/stores/modules/projectStore';
import { useScoreStore } from '@/stores/modules/scoreStore';
import { projectApi } from '@/api/project';
import { trackSessionOwner } from '@/domain/auth/session';
import { isOpenForScoring } from '@/domain/scoring/peerProgress';
import { useGroupScoringProject } from './composables/useGroupScoringProject';
import { useGroupScoringFilters } from './composables/useGroupScoringFilters';
import { useGroupScoringRecords } from './composables/useGroupScoringRecords';

defineOptions({
  name: 'GroupScoringPage'
});

const projectStore = useProjectStore();
const scoreStore = useScoreStore();
const route = useRoute();
const { groupId, openModalFromRoute, projectId, projectName: legacyProjectName, warmupProjectDetails } =
  useGroupScoringProject(route, projectStore);
const isClassroomTask = computed(() => route.name === 'classroomPeerScoring');
const classroomProject = ref(null);
const projectName = computed(() => isClassroomTask.value ? classroomProject.value?.name || '互评项目' : legacyProjectName.value);
const loadState = ref('loading');
const accessMessage = ref('互评任务加载失败');
const formAccess = ref(null);
const canScoreProject = computed(() => !isClassroomTask.value ||
  (loadState.value === 'ready' && isOpenForScoring(classroomProject.value)));
let loadVersion = 0;
const pageOwner = trackSessionOwner(() => {
  loadVersion++;
  resetGroups();
  classroomProject.value = null;
  accessMessage.value = '登录状态已变化，请返回首页重新选择任务。';
  loadState.value = 'denied';
});
const {
  groupList,
  selectedGroup,
  showScoringFormDialog,
  showScoringDetailDialog,
  scoringDetails,
  scoringStdDetails,
  totalScore,
  resetGroups,
  fetchGroups,
  handleScoring,
  handleViewScore,
  handleRefresh,
} = useGroupScoringRecords({
  projectId,
  projectStore,
  scoreStore,
  isSessionCurrent: pageOwner.isCurrent,
});
const hasOpenedRouteModal = ref(false);
const {
  activeName,
  searchBarRef,
  filteredGroups,
  handleSearch,
  handleResetSearch,
} = useGroupScoringFilters(groupList);

const historyUnavailable = computed(() => groupList.value.some(group => group.scoreStatus === 'unknown'));
const pendingCount = computed(() => groupList.value.filter((group) => group.scoreStatus !== 'scored').length);
const scoredCount = computed(() => groupList.value.filter((group) => group.scoreStatus === 'scored').length);

const statusTabs = computed(() => [
  { name: 'not_scored', label: '未评分', count: pendingCount.value },
  { name: 'scored', label: '已评分', count: scoredCount.value },
]);

const currentSectionTitle = computed(() => (activeName.value === 'scored' ? '已完成的小组' : '待处理的小组'));
const currentSectionDescription = computed(() => (
  activeName.value === 'scored'
    ? '这里展示已经提交过评分的小组。'
    : canScoreProject.value
      ? '优先完成这些尚未提交评分的小组，任务会随着提交自动刷新。'
      : '当前评分时段未开放。'
));

const findAllowedGroup = (id) => {
  const groupId = normalizeScoringId(id);
  return groupId ? groupList.value.find(group => normalizeScoringId(group.id) === groupId) : null;
};
const openScoring = (group) => {
  if (!pageOwner.isCurrent() || !canScoreProject.value) return;
  const allowedGroup = findAllowedGroup(group.id);
  if (!allowedGroup) return;
  const target = projectId.value;
  const version = loadVersion;
  formAccess.value = token => target === projectId.value && version === loadVersion && pageOwner.isCurrent(token);
  handleScoring(allowedGroup);
};
const viewScore = (group) => {
  if (!pageOwner.isCurrent()) return;
  const allowedGroup = findAllowedGroup(group.id);
  if (allowedGroup) handleViewScore(allowedGroup);
};

const openRouteModalIfNeeded = () => {
  if (hasOpenedRouteModal.value || !canScoreProject.value || !openModalFromRoute.value || !groupId.value) return;

  const targetGroup = findAllowedGroup(groupId.value);
  if (!targetGroup) return;

  hasOpenedRouteModal.value = true;
  openScoring(targetGroup);
};

watch([groupList, openModalFromRoute, groupId, canScoreProject], openRouteModalIfNeeded, { immediate: true });

async function loadProject() {
  const target = projectId.value;
  const version = ++loadVersion;
  const isCurrent = token => version === loadVersion && target === projectId.value && pageOwner.isCurrent(token);
  resetGroups();
  hasOpenedRouteModal.value = false;
  if (!pageOwner.isCurrent()) return;
  if (!isClassroomTask.value) {
    warmupProjectDetails();
    await fetchGroups();
    return;
  }

  classroomProject.value = null;
  loadState.value = target ? 'loading' : 'denied';
  accessMessage.value = '该项目没有分配互评任务给你。';
  if (!target) return;

  try {
    const response = await projectApi.getProjectDetail(target, isCurrent);
    if (!isCurrent()) return;
    if (response.code !== 200 || normalizeScoringId(response.data?.id) !== target) {
      loadState.value = 'denied';
      return;
    }
    classroomProject.value = response.data;
    projectStore.setProjectDetails(response.data);
    const loaded = await fetchGroups();
    if (!isCurrent()) return;
    loadState.value = loaded ? 'ready' : 'failed';
    accessMessage.value = '无法读取互评小组，请重试。';
  } catch (error) {
    if (!isCurrent()) return;
    const code = error?.response?.status ?? error?.code;
    if (code === 403 || code === 404) {
      loadState.value = 'denied';
    } else {
      loadState.value = 'failed';
      accessMessage.value = '互评任务加载失败，请稍后重试。';
    }
  }
}

watch([projectId, isClassroomTask], loadProject, { immediate: true });
onUnmounted(() => {
  pageOwner.dispose();
  resetGroups();
});
</script>

<style scoped>
.group-scoring-page {
  min-height: 100vh;
  padding: 32px;
  box-sizing: border-box;
}

.page-hero {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) minmax(280px, 0.8fr);
  gap: 20px;
  margin-bottom: 24px;
}

.hero-main,
.hero-summary,
.toolbar-panel,
.task-section {
  border: 1px solid var(--border);
  backdrop-filter: blur(8px);
}

.hero-main {
  border-radius: 28px;
  padding: 24px 28px;
}

.back-link {
  display: inline-flex;
  align-self: flex-start;
  align-items: center;
  gap: 6px;
  margin-bottom: 18px;
  color: var(--link-primary);
}

.hero-copy {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.eyebrow {
  margin: 0;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.12em;
  color: var(--link-primary);
}

.hero-copy h2 {
  margin: 0;
  font-size: 30px;
  line-height: 1.25;
  color: var(--text);
}

.hero-copy p:last-child {
  margin: 0;
  line-height: 1.7;
  color: var(--text-secondary);
}

.hero-summary {
  display: grid;
  gap: 14px;
  border-radius: 28px;
  padding: 22px;
}

.summary-item {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}

.summary-item span {
  color: var(--text-secondary);
}

.summary-item strong {
  font-size: 28px;
  color: var(--text);
}

.toolbar-panel,
.task-section {
  border-radius: 28px;
}

.toolbar-panel {
  display: flex;
  flex-direction: column;
  gap: 18px;
  margin-bottom: 24px;
  padding: 24px 28px;
}

.toolbar-main {
  max-width: 700px;
}

.filter-tabs {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}

.filter-tab {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 10px 16px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--bg-secondary);
  color: var(--text-secondary);
  cursor: pointer;
  transition: all 0.2s ease;
}

.filter-tab strong {
  min-width: 22px;
  font-size: 14px;
}

.filter-tab.active {
  border-color: transparent;
  background: var(--accent-gradient);
  color: var(--on-accent);
  box-shadow: var(--btn-shadow);
}

.task-section {
  padding: 28px;
}

.section-head {
  margin-bottom: 20px;
}

.section-head h3 {
  margin: 0;
  font-size: 22px;
  color: var(--text);
}

.section-head p {
  margin: 8px 0 0;
  color: var(--text-secondary);
  line-height: 1.7;
}

.group-card-list {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

@media (max-width: 960px) {
  .group-scoring-page {
    padding: 20px;
  }

  .page-hero {
    grid-template-columns: 1fr;
  }

  .group-card {
    flex-direction: column;
    align-items: stretch;
  }
}

@media (max-width: 640px) {

  .hero-main,
  .hero-summary,
  .toolbar-panel,
  .task-section {
    padding-left: 18px;
    padding-right: 18px;
  }

  .hero-copy h2 {
    font-size: 24px;
  }
}
</style>
