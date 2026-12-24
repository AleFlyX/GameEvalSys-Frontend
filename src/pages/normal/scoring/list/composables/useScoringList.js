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
  // 项目维度的完成度缓存：按缓存身份（namespace + epoch）隔离，避免同组件切换账号后复用上一身份结果
  // key: `<identity.key>:<projectId>`；身份切换时整体清空旧身份条目
  const completionRateCache = new Map();
  let completionRateCacheIdentityKey = null;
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

  const getCompletionRateCacheKey = (identity, projectId) => `${identity.key}:${projectId}`;

  // 身份变化（切换账号/登出/重新登录）时清空页面局部完成度缓存，避免 B 复用 A 的计算结果
  const syncCompletionRateCacheIdentity = (identity) => {
    if (completionRateCacheIdentityKey !== identity.key) {
      completionRateCache.clear();
      completionRateCacheIdentityKey = identity.key;
    }
  };

  // 当列表缺少完成度字段时，按“已评分小组数 / 项目总小组数”兜底计算
  const fetchCompletionRateByProjectId = async (projectId, requestIdentity) => {
    const numericProjectId = Number(projectId);
    if (!Number.isFinite(numericProjectId)) return '0%';
    // 请求发起身份已不是当前身份：不读取、不回写上一身份的完成度缓存
    if (!isSameCacheIdentity(requestIdentity, resolveCacheIdentity())) return '0%';

    const cacheKey = getCompletionRateCacheKey(requestIdentity, numericProjectId);
    // 命中缓存则直接返回，避免重复并发请求
    if (completionRateCache.has(cacheKey)) {
      return completionRateCache.get(cacheKey);
    }

    try {
      const [groupsResponse, recordsResponse] = await Promise.all([
        getProjectGroups(numericProjectId),
        ScoringApi.getProjectScoringRecds(numericProjectId, { page: 1, size: 100 }),
      ]);

      const groups = Array.isArray(groupsResponse?.data) ? groupsResponse.data : [];
      const totalGroups = groups.length;
      if (totalGroups === 0) {
        // 在途期间切换账号/登出：结果不回写页面完成度缓存
        if (isSameCacheIdentity(requestIdentity, resolveCacheIdentity())) {
          completionRateCache.set(cacheKey, '0%');
        }
        return '0%';
      }

      // 评分记录按 groupId 去重，确保一个小组重复打分只计一次完成
      const recordList = Array.isArray(recordsResponse?.data?.list) ? recordsResponse.data.list : [];
      const scoredGroupIds = new Set(recordList.map((item) => item?.groupId).filter((groupId) => Number.isFinite(Number(groupId))));
      const completionPercent = (scoredGroupIds.size / totalGroups) * 100;
      const computedRate = normalizePercent(completionPercent) || '0%';
      // 在途期间切换账号/登出：结果不回写页面完成度缓存（调用方身份校验会丢弃整次响应）
      if (isSameCacheIdentity(requestIdentity, resolveCacheIdentity())) {
        completionRateCache.set(cacheKey, computedRate);
      }
      return computedRate;
    } catch (error) {
      console.warn(`Fetch completion rate failed for project ${projectId}:`, error);
      return '0%';
    }
  };

  // 给当前页项目补齐 completionRate，保证表格列始终可展示
  const enrichCompletionRates = async (projects = [], requestIdentity = resolveCacheIdentity()) => {
    const mappedProjects = await Promise.all((projects || []).map(async (projectItem) => {
      const cachedRate = getCompletionRateFromProject(projectItem);
      if (cachedRate !== null) {
        return {
          ...projectItem,
          completionRate: cachedRate,
        };
      }

      const completionRate = await fetchCompletionRateByProjectId(projectItem?.id, requestIdentity);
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
    syncCompletionRateCacheIdentity(requestIdentity);
    try {
      disabled.value = true;

      const response = await projectApi.getAuthorizedProjectList(params)
      assertSameCacheIdentity(requestIdentity, SUPERSEDED_PROJECT_LIST_MESSAGE);
      console.log('use ScoringList', response.data)
      const projectList = response.data.list || [];
      const enrichedProjects = await enrichCompletionRates(projectList, requestIdentity);
      assertSameCacheIdentity(requestIdentity, SUPERSEDED_PROJECT_LIST_MESSAGE);
      scoringList.value = enrichedProjects;
      total.value = response.data.total || 0;

      // 仅在关键字段完整时预热缓存，避免把缺失字段的数据写进详情缓存
      scoringList.value.forEach((projectItem) => {
        const hasProjectId = Number.isFinite(Number(projectItem?.id));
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
