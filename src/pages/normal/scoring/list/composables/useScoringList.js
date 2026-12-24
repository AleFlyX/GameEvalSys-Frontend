import { loadScoringRecords } from '@/pages/normal/scoring/loadScoringRecords';
import { progressCacheForPage, scoringProgress } from '@/domain/scoring/peerProgress';
import { normalizeScoringId } from '@/utils/scoringStandard';
import { ref, onMounted } from 'vue';
import { projectApi } from '@/api/project';
import { ScoringApi } from '@/api/scoring';
import { getProjectGroups } from '@/api/project-group';
import { useProjectStore } from '@/stores/modules/projectStore';
import { useLoading } from '@/composables/useLoading';
import { useMessage } from '@/composables/useMessage';
import { useElPagination } from '@/composables/useElPagination';
import { isSessionSupersededError } from '@/domain/auth/session';
import {
  assertSameCacheIdentity,
  isSameCacheIdentity,
  resolveCacheIdentity,
} from '@/domain/cache/userCacheScope';

const SUPERSEDED_PROJECT_LIST_MESSAGE = '会话已变更，忽略过期的项目列表响应';
const SUPERSEDED_SCORING_OVERVIEW_MESSAGE = '会话已变更，忽略过期的打分概览响应';

/**
 * 获取数据、分页操作
 * @return {Object} 暴露给入口页的方法和变量
 */
export const useScoringList = () => {

  // 这里直接接入项目缓存：列表请求成功后预热详情数据
  const projectStore = useProjectStore();
  const message = useMessage();
  const scoringList = ref([]);
  let progressPage = null;
  const scoringOverview = ref({
    totalProjects: '0',
    ongoingProjects: '0',
    completedProjects: '0',
    pendingProjects: '0'
  });

  const {
    currentPage,
    pageSize,
    total,
    disabled,
    defaultPageSizes,
    handleSizeChange,
    handleCurrentChange,

  } = useElPagination({
    initialPage: 1,
    initialPageSize: 10,
    defaultPageSizes: [10, 20, 30],
    maxPageSize: 100,
    debounceTime: 200,
    onPageChange: async (page, size) => {
      await fetchScoringProjects({ page, size });
    }
  });
  const { isLoading: initLoading, start: StartInit, end: EndInit } = useLoading('scoringList:init');

  // 将后端可能返回的 0~1 或 0~100 统一归一为百分比字符串
  const normalizePercent = (value) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return null;

    const percent = parsed > 0 && parsed <= 1 ? parsed * 100 : parsed;
    const rounded = Math.round(percent);
    const clamped = Math.min(100, Math.max(0, rounded));
    return `${clamped}%`;
  };

  // 优先使用列表已有字段计算完成度，减少额外接口调用
  const getCompletionRateFromProject = (projectItem) => {
    const directCompletion = projectItem?.completionRate;
    if (typeof directCompletion === 'string' && directCompletion.includes('%')) {
      return directCompletion;
    }

    const normalizedDirect = normalizePercent(directCompletion);
    if (normalizedDirect !== null) {
      return normalizedDirect;
    }

    const totalGroups = Number(
      projectItem?.groupTotal
      ?? projectItem?.groupCount
      ?? projectItem?.totalGroups
      ?? projectItem?.groupsTotal
    );
    const scoredGroups = Number(
      projectItem?.scoredGroupCount
      ?? projectItem?.scoredGroups
      ?? projectItem?.completedGroups
      ?? projectItem?.finishedGroupCount
    );

    if (Number.isFinite(totalGroups) && totalGroups >= 0 && Number.isFinite(scoredGroups) && scoredGroups >= 0) {
      if (totalGroups === 0) return '0%';
      return normalizePercent((scoredGroups / totalGroups) * 100) || '0%';
    }

    return null;
  };

  // 当列表缺少完成度字段时，按“已评分小组数 / 项目总小组数”兜底计算
  const fetchCompletionRateByProjectId = async (projectId, requestIdentity, completionRateCache) => {
    const targetId = normalizeScoringId(projectId);
    if (!targetId) return '0%';
    // 请求发起身份已不是当前身份：不读取、不回写上一身份的完成度缓存
    if (!isSameCacheIdentity(requestIdentity, resolveCacheIdentity())) return '0%';

    const cacheKey = targetId;
    // 命中缓存则直接返回，避免重复并发请求
    if (completionRateCache.has(cacheKey)) {
      return completionRateCache.get(cacheKey);
    }

    try {
      const [groupsResponse, records] = await Promise.all([
        getProjectGroups(targetId),
        loadScoringRecords(targetId, requestIdentity),
      ]);

      const groups = Array.isArray(groupsResponse?.data) ? groupsResponse.data : [];
      const computedRate = scoringProgress(groups, records).percent;
      // 在途期间切换账号/登出：结果不回写页面完成度缓存（调用方身份校验会丢弃整次响应）
      if (isSameCacheIdentity(requestIdentity, resolveCacheIdentity())) {
        completionRateCache.set(cacheKey, computedRate);
      }
      return computedRate;
    } catch (error) {
      console.warn(`Fetch completion rate failed for project ${projectId}:`, error);
      return '暂不可用';
    }
  };

  // 给当前页项目补齐 completionRate，保证表格列始终可展示
  const enrichCompletionRates = async (projects, requestIdentity, completionRateCache) => {
    const mappedProjects = await Promise.all((projects || []).map(async (projectItem) => {
      const cachedRate = getCompletionRateFromProject(projectItem);
      if (cachedRate !== null) {
        return {
          ...projectItem,
          completionRate: cachedRate,
        };
      }

      const completionRate = await fetchCompletionRateByProjectId(projectItem?.id, requestIdentity, completionRateCache);
      return {
        ...projectItem,
        completionRate,
      };
    }));

    return mappedProjects;
  };

  // 获取打分概览统计数据
  const fetchScoringOverview = async () => {
    // 捕获请求发起时的缓存身份（含 session epoch）；旧身份的概览响应不得覆盖当前身份概览
    const requestIdentity = resolveCacheIdentity();
    try {
      const response = await ScoringApi.getScoringOverview();
      // 在途期间切换账号/登出：先校验发起身份，再决定是否写回当前页面的概览
      assertSameCacheIdentity(requestIdentity, SUPERSEDED_SCORING_OVERVIEW_MESSAGE);
      if (response.data) {
        scoringOverview.value = {
          totalProjects: String(response.data.totalProjects || 0),
          ongoingProjects: String(response.data.ongoingProjects || 0),
          completedProjects: String(response.data.completedProjects || 0),
          pendingProjects: String(response.data.pendingProjects || 0)
        };
      }
    } catch (error) {
      // 旧会话响应直接丢弃：不提示、不覆盖当前身份概览
      if (isSessionSupersededError(error)) return;
      // 请求发起后已切换账号/登出：旧身份的失败不提示给当前用户
      if (!isSameCacheIdentity(requestIdentity, resolveCacheIdentity())) return;
      message.error('获取打分概览失败: ' + error);
      console.error('Error fetching scoring overview:', error);
    }
  };

  // 获取打分项目列表
  const fetchScoringProjects = async (params = { page: 1, size: 10 }) => {
    StartInit();
    // 捕获请求发起时的缓存身份（含 session epoch）；晚到的旧会话响应不得预热当前用户缓存
    const requestIdentity = resolveCacheIdentity();
    const page = progressCacheForPage(progressPage, requestIdentity.key, params);
    progressPage = page;
    try {
      disabled.value = true;

      const response = await projectApi.getAuthorizedProjectList(params)
      assertSameCacheIdentity(requestIdentity, SUPERSEDED_PROJECT_LIST_MESSAGE);
      if (page !== progressPage) return;
      const projectList = response.data.list || [];
      const enrichedProjects = await enrichCompletionRates(projectList, requestIdentity, page.values);
      if (page !== progressPage) return;
      assertSameCacheIdentity(requestIdentity, SUPERSEDED_PROJECT_LIST_MESSAGE);
      scoringList.value = enrichedProjects;
      total.value = response.data.total || 0;

      // 仅在关键字段完整时预热缓存，避免把缺失字段的数据写进详情缓存
      scoringList.value.forEach((projectItem) => {
        const hasProjectId = normalizeScoringId(projectItem?.id) !== null;
        const hasStandardId = normalizeScoringId(projectItem?.standardId) !== null;
        if (hasProjectId && hasStandardId) {
          projectStore.setProjectDetails(projectItem);
        }
      });

    } catch (error) {
      // 旧会话响应直接丢弃：不提示、不写缓存、不更新当前列表
      if (isSessionSupersededError(error)) return;
      // 请求发起后已切换账号/登出：旧身份的失败不提示给当前用户
      if (!isSameCacheIdentity(requestIdentity, resolveCacheIdentity())) return;
      message.error('获取项目列表失败: ' + error);
      console.error('Error fetching projects:', error);
    } finally {
      EndInit();
      disabled.value = false;
    }
  };
  // 初始化
  onMounted(() => {
    fetchScoringProjects();
    fetchScoringOverview();
  });
  // 刷新列表
  const handleRefresh = () => {
    fetchScoringProjects();
    fetchScoringOverview();
  };

  return {
    //El Pagination
    currentPage,
    pageSize,
    total,
    disabled,
    defaultPageSizes,
    handleSizeChange,
    handleCurrentChange,

    //Elmessage
    message,

    //data table
    initLoading,
    scoringList,
    scoringOverview,
    handleRefresh
  };
}
