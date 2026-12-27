<template>
  <div ref="top" class="grading-page">
    <section v-if="expired" class="list-sheet fallback" role="alert">
      <p>登录会话已变化，请重新加载作业评分。</p>
      <el-button @click="router.go(0)">重新加载</el-button>
    </section>
    <template v-else-if="!activeId">
      <header class="toolbar">
        <h1>作业评分</h1>
        <span class="muted">共 {{ total }} 份作业</span>
        <el-button class="refresh" :icon="Refresh" :loading="loading" @click="loadList()">刷新</el-button>
      </header>
      <section class="list-sheet">
        <nav aria-label="评分状态">
          <button v-for="state in tabs" :key="state.key" type="button" :aria-pressed="filters.status === state.key"
            @click="filterStatus(state.key)">
            {{ state.label }} <span>{{ stats ? stats[state.key || 'total'] : '—' }}</span>
          </button>
        </nav>
        <form class="toolbar" @submit.prevent="search">
          <el-select v-model="filters.projectId" clearable filterable aria-label="按项目筛选" placeholder="全部项目"
            @change="search">
            <el-option v-for="p in projects" :key="p.id" :value="String(p.id)" :label="p.name" />
          </el-select>
          <el-input v-model="keyword" maxlength="100" clearable :prefix-icon="Search" placeholder="搜索提交人或项目"
            aria-label="搜索提交人或项目" @clear="search" />
          <el-button type="primary" native-type="submit">查询</el-button>
          <el-button @click="reset">重置</el-button>
        </form>
        <div v-if="failure" class="fallback" role="alert">
          <p>{{ failure }}</p>
          <el-button @click="loadList()">重新加载</el-button>
        </div>
        <div v-else v-loading="loading" class="results">
          <GradingTable v-if="list.length" :list="list" @view="openDetail" />
          <el-empty v-else-if="!loading" description="没有符合条件的提交" />
        </div>
        <div v-if="total" class="pager">
          <el-pagination :current-page="filters.page" :page-size="filters.size" :page-sizes="[10, 20, 50]" :total="total"
            layout="sizes, prev, pager, next" background @current-change="changePage" @size-change="changeSize" />
        </div>
      </section>
    </template>
    <section v-else-if="failure || !record" class="list-sheet fallback" aria-live="polite">
      <p>{{ failure || '正在读取评分详情…' }}</p>
      <el-button @click="back">返回列表</el-button>
      <el-button v-if="failure" @click="loadDetail()">重新加载</el-button>
    </section>
    <SubmissionGradingDetail v-else :key="record.id" :record="record" :ai-score="aiScore" :saving="saving"
      :ai-loading="aiLoading" :ai-failed="aiFailed" :draft="drafts.get(draftKey(record))"
      @save="save" @back="back" @refresh="loadAi()" />
  </div>
</template>

<script setup>
import { computed, nextTick, onUnmounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Refresh, Search } from '@element-plus/icons-vue';
import { projectApi } from '@/api/project';
import { normalizeSubmissionRecord, normalizeSubmissionScore, normalizeSubmissionStats, submissionApi } from '@/api/submission';
import { isAiScorePending } from '@/domain/submissionAiScore';
import { trackSessionOwner } from '@/domain/auth/session';
import { gradingStatuses, nextProjectPage } from '@/domain/submissionGrading';
import { useMessage } from '@/composables/useMessage';
import GradingTable from './components/GradingTable.vue';
import SubmissionGradingDetail from './components/SubmissionGradingDetail.vue';

defineOptions({ name: 'ScoringSubmissionPage' });

const route = useRoute();
const router = useRouter();
const message = useMessage();
const top = ref(null);
const tabs = [{ key: '', label: '全部' }, ...gradingStatuses];
const activeId = computed(() => String(route.query.submissionId || ''));
const filters = reactive({ projectId: String(route.query.projectId || ''), keyword: '', status: '', page: 1, size: 10 });
const keyword = ref('');
const projects = ref([]);
const stats = ref(null);
const list = ref([]);
const total = ref(0);
const record = ref(null);
const aiScore = ref(null);
const loading = ref(false);
const aiLoading = ref(false);
const aiFailed = ref(false);
const failure = ref('');
const saving = ref('');
const drafts = new Map();
const draftKey = item => item.id + '/' + item.submitCount;
let generation = 0;
let timer;
const expired = ref(false);
function clearReview() {
  invalidate();
  drafts.clear();
  projects.value = [];
  stats.value = record.value = aiScore.value = null;
  list.value = [];
  expired.value = true;
}
const session = trackSessionOwner(clearReview);
function current(version) {
  return version === generation && session.isCurrent();
}
function invalidate() {
  clearTimeout(timer);
  return ++generation;
}
function poll(callback) {
  timer = setTimeout(callback, 4000);
}
async function loadList(background = false) {
  if (activeId.value || !session.isCurrent()) return;
  const version = invalidate();
  if (!background) {
    loading.value = true;
    failure.value = '';
    const projectId = filters.projectId || undefined;
    submissionApi.getGradingStats({ projectId }).then(({ data }) => {
      if (current(version)) stats.value = normalizeSubmissionStats(data || {});
    }).catch(() => { if (current(version)) stats.value = null; });
  }
  try {
    const { data } = await submissionApi.getGradingSubmissionList({
      ...filters,
      projectId: filters.projectId || undefined, keyword: filters.keyword || undefined, status: filters.status || undefined,
    });
    if (!current(version)) return;
    list.value = (data?.list || data?.records || []).map(normalizeSubmissionRecord);
    total.value = Number(data?.total) || list.value.length;
    if (!list.value.length && filters.page > 1) {
      filters.page = Math.max(1, Math.ceil(total.value / filters.size));
      return loadList();
    }
    if (list.value.some(row => isAiScorePending(row.aiSummary))) poll(() => loadList(true));
  } catch {
    if (!current(version)) return;
    failure.value = '未能加载作业列表，请稍后重试。';
    list.value = [];
    total.value = 0;
  } finally {
    if (current(version)) loading.value = false;
  }
}

async function loadAi() {
  const id = activeId.value;
  if (!id || !record.value || !session.isCurrent()) return;
  const version = invalidate();
  aiLoading.value = !aiScore.value;
  aiFailed.value = false;
  try {
    const { data } = await submissionApi.getSubmissionAiScore(id);
    if (!current(version)) return;
    aiScore.value = data ? normalizeSubmissionScore(data) : null;
    if (isAiScorePending(aiScore.value)) poll(loadAi);
  } catch {
    if (!current(version)) return;
    aiScore.value = null;
    aiFailed.value = true;
  } finally {
    if (current(version)) aiLoading.value = false;
  }
}

async function loadDetail() {
  if (!session.isCurrent()) return;
  const version = invalidate();
  failure.value = '';
  loading.value = false;
  aiScore.value = null;
  record.value = null;
  if (!/^[1-9]\d*$/.test(activeId.value)) {
    failure.value = '无效的作业编号';
    return;
  }
  try {
    const { data } = await submissionApi.getSubmissionDetail(activeId.value);
    if (!current(version)) return;
    if (!data || String(data.id) !== activeId.value) {
      failure.value = '未找到该提交。';
      return;
    }
    record.value = normalizeSubmissionRecord(data);
    await loadAi();
  } catch {
    if (current(version)) failure.value = '作业不存在或暂时无法查看，请检查访问权限。';
  }
}

function search() {
  filters.keyword = keyword.value.trim();
  filters.page = 1;
  loadList();
}
function reset() {
  keyword.value = filters.status = filters.projectId = '';
  search();
}
function filterStatus(key) {
  filters.status = key;
  search();
}
function changePage(page) {
  if (page === filters.page) return;
  filters.page = page;
  loadList();
}
function changeSize(size) {
  filters.size = size;
  search();
}
function openDetail(row) {
  router.push({ path: route.path, query: { ...route.query, submissionId: String(row.id) } });
}
function back() {
  const query = { ...route.query };
  delete query.submissionId;
  router.replace({ path: route.path, query });
}

async function save(action, payload) {
  if (saving.value || !record.value || !session.isCurrent()) return;
  const target = record.value;
  saving.value = action;
  try {
    const { data } = await submissionApi.getSubmissionDetail(target.id);
    if (!session.isCurrent() || record.value !== target) return;
    if (data?.submitCount !== target.submitCount) {
      message.warning('学生已重新提交，请重新审阅本次作业。');
      await loadDetail();
      return;
    }
    const draft = action === 'draft';
    const send = draft ? submissionApi.submitSubmissionScore : submissionApi.finalizeSubmissionScore;
    await send(target.id, payload, session.isCurrent);
    if (!session.isCurrent()) return;
    if (draft) drafts.set(draftKey(target), payload);
    else drafts.delete(draftKey(target));
    if (record.value !== target) return;
    message.success(draft ? '评分草稿已保存' : '评分已提交');
    if (draft) target.status = 'scoring';
    else back();
  } catch {
    // 请求层展示服务器返回的错误，保留输入以便重试。
  } finally {
    saving.value = '';
  }
}

watch(activeId, async id => {
  if (id) loadDetail();
  else {
    record.value = null;
    loadList();
  }
  await nextTick();
  top.value?.scrollIntoView({ block: 'start' });
}, { immediate: true });
async function loadProjects() {
  let query = nextProjectPage(0, Infinity);
  try {
    while (query && session.isCurrent()) {
      const { data } = await projectApi.getAuthorizedProjectList(query);
      if (!session.isCurrent()) return;
      const rows = data?.list || [];
      projects.value.push(...rows);
      if (rows.length < query.size) break;
      query = nextProjectPage(projects.value.length, Number(data.total) || 0);
    }
  } catch {
    if (session.isCurrent()) message.warning('部分项目未能加载，请刷新后重试。');
  }
}
loadProjects();
onUnmounted(() => {
  session.dispose();
  clearReview();
});
</script>

<style scoped>
.grading-page { width: min(1392px, calc(100% - 48px)); margin: 0 auto; padding: 26px 0 36px; color: var(--text);
  font-size: 14px; container-type: inline-size; font-variant-numeric: tabular-nums; }
.toolbar, nav, .pager { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; }
.toolbar { margin-bottom: 20px; }
h1 { margin: 0; font-size: 24px; }
.muted { color: var(--text-secondary); }
.refresh { margin-left: auto; }
.list-sheet { border: 1px solid var(--border); background: var(--card-bg); padding: 0 22px; border-radius: 14px; }
nav { gap: 20px; margin-bottom: 20px; border-bottom: 1px solid var(--border); }
nav button { display: inline-flex; align-items: center; gap: 8px; padding: 17px 2px; border: none; background: none;
  font: inherit; color: var(--text-secondary); cursor: pointer; border-bottom: 3px solid transparent; }
nav button span { font-size: 13px; padding: 2px 8px; border-radius: 6px; background: var(--el-fill-color-light); }
nav button[aria-pressed=true], nav button:hover { color: var(--el-color-primary); }
nav button[aria-pressed=true] { font-weight: 600; border-bottom-color: currentColor; }
nav button[aria-pressed=true] span { background: var(--el-color-primary-light-9); }
.toolbar :is(.el-input, .el-select) { width: min(260px, 100%); }
.toolbar :deep(.el-button + .el-button) { margin: 0; }
.fallback { padding: 54px 18px; text-align: center; }
.results { min-height: 160px; }
.pager { justify-content: flex-end; overflow-x: auto; padding: 20px 0; }
@media (max-width: 760px) {
  .grading-page { width: calc(100% - 20px); padding-top: 16px; }
  .list-sheet { padding: 0 12px; }
  nav { gap: 8px; }
  nav button { padding: 12px 0; }
  .pager { justify-content: flex-start; }
}
</style>
