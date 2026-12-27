<template>
  <div class="group-scoring-page">
    <section class="page-hero">
      <BaseCard class="hero-main" shadow="always">
        <MyBtn type="link" class="back-link" @click="$router.push('/scoring')">
          <el-icon>
            <ArrowLeft />
          </el-icon>
          返回项目列表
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
        <ScoringGroupCard :groups="filteredGroups" @score="handleScoring" @view-score="handleViewScore" />
      </div>
    </BaseCard>

    <ScoreProject v-model:visible="showScoringFormDialog" :project-id="projectId" :project-name="projectName"
      :group-data="selectedGroup" @refresh="handleRefresh" />
    <ScoringDetails v-model:visible="showScoringDetailDialog" :selected-group="selectedGroup"
      :scoring-details="scoringDetails" :scoring-std-details="scoringStdDetails" :total-score="totalScore" />
  </div>
</template>

<script setup>
import { normalizeScoringId } from '@/utils/scoringStandard';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ArrowLeft } from '@element-plus/icons-vue';

import ScoreProject from './components/ScoreProject.vue';
import MyBtn from '@/components/common/form/MyBtn.vue';
import ScoringDetails from './components/ScoringDetails.vue';
import BaseCard from '@/components/common/data/BaseCard.vue';
import ScoringGroupCard from './components/ScoringGroupCard.vue';

import { useProjectStore } from '@/stores/modules/projectStore';
import { useScoreStore } from '@/stores/modules/scoreStore';
import { useGroupScoringProject } from './composables/useGroupScoringProject';
import { useGroupScoringFilters } from './composables/useGroupScoringFilters';
import { useGroupScoringRecords } from './composables/useGroupScoringRecords';

defineOptions({
  name: 'GroupScoringPage'
});

const projectStore = useProjectStore();
const scoreStore = useScoreStore();
const route = useRoute();
const { groupId, openModalFromRoute, projectId, projectName, warmupProjectDetails } = useGroupScoringProject(route, projectStore);
const {
  groupList,
  selectedGroup,
  showScoringFormDialog,
  showScoringDetailDialog,
  scoringDetails,
  scoringStdDetails,
  totalScore,
  fetchGroups,
  handleScoring,
  handleViewScore,
  handleRefresh,
} = useGroupScoringRecords({
  projectId,
  projectStore,
  scoreStore,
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
    ? '这里展示已经提交过评分的小组，可继续查看详情或再次评分。'
    : '优先完成这些尚未提交评分的小组，任务会随着提交自动刷新。'
));

const openRouteModalIfNeeded = () => {
  if (hasOpenedRouteModal.value || !openModalFromRoute.value || !groupId.value) return;

  const targetGroup = groupList.value.find((group) => normalizeScoringId(group.id) === groupId.value);
  if (!targetGroup) return;

  hasOpenedRouteModal.value = true;
  handleScoring(targetGroup);
};

watch([groupList, openModalFromRoute, groupId], openRouteModalIfNeeded, { immediate: true });

onMounted(() => {
  warmupProjectDetails();
  fetchGroups();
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
