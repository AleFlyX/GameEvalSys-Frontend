import { normalizeScoringId } from '@/utils/scoringStandard';
import { loadScoringRecords } from '@/pages/normal/scoring/loadScoringRecords';
import { scoringProgress } from '@/domain/scoring/peerProgress';
import { ref } from 'vue';
import { ElMessage } from 'element-plus';

import { getProjectGroups } from '@/api/project-group';
import { ScoringApi } from '@/api/scoring';
import { isSessionSupersededError } from '@/domain/auth/session';
import {
  assertSameCacheIdentity,
  isSameCacheIdentity,
  resolveCacheIdentity,
} from '@/domain/cache/userCacheScope';

const SUPERSEDED_RECORD_MESSAGE = '会话已变更，忽略过期的评分记录响应';
const SUPERSEDED_GROUP_MESSAGE = '会话已变更，忽略过期的小组列表响应';
const SUPERSEDED_DETAIL_MESSAGE = '会话已变更，忽略过期的评分详情响应';

/**
 * 页面数据流：小组列表、评分记录缓存、详情弹窗和刷新行为。
 * @param {Object} options
 * @param {import('vue').ComputedRef<number|null>} options.projectId
 * @param {ReturnType<typeof import('@/stores/modules/projectStore').useProjectStore>} options.projectStore
 * @param {ReturnType<typeof import('@/stores/modules/scoreStore').useScoreStore>} options.scoreStore
 */
export const useGroupScoringRecords = ({ projectId, projectStore, scoreStore }) => {
  const groupList = ref([]);
  const selectedGroup = ref(null);
  const showScoringFormDialog = ref(false);
  const showScoringDetailDialog = ref(false);
  const scoringDetails = ref([]);
  const scoringStdDetails = ref({});
  const totalScore = ref(0);

  const groupIds = ref(new Set());
  const scoredGroups = ref([]);

  const resetScoreDetails = () => {
    scoringDetails.value = [];
    scoringStdDetails.value = {};
    totalScore.value = 0;
  };

  const applyRecordDetails = (recordData) => {
    const scoreItems = Array.isArray(recordData)
      ? recordData
      : (Array.isArray(recordData?.scores) ? recordData.scores : []);

    scoringDetails.value = scoreItems;

    const totalScoreFromRecord = Number(recordData?.totalScore);
    if (Number.isFinite(totalScoreFromRecord)) {
      totalScore.value = totalScoreFromRecord;
      return;
    }

    totalScore.value = scoreItems.reduce((sum, item) => sum + (Number(item?.score) || 0), 0);
  };

  const syncGroupScoreStatus = () => {
    const scoredGroupIds = scoringProgress(groupList.value, scoredGroups.value).scored;
    groupList.value = groupList.value.map((group) => ({
      ...group,
      scoreStatus: scoredGroupIds.has(normalizeScoringId(group.id)) ? 'scored' : 'not_scored',
    }));
  };

  const warmupScoringRecordsCache = () => {
    scoredGroups.value.forEach((item) => {
      const scoreItems = Array.isArray(item.scores) ? item.scores : [];
      const calcTotalScore = scoreItems.reduce((sum, scoreItem) => sum + (Number(scoreItem?.score) || 0), 0);

      scoreStore.setScoringRecordsCache(item.projectId, item.groupId, {
        scores: scoreItems,
        totalScore: Number(item.totalScore) || calcTotalScore,
      });
    });
  };

  const fetchScoringRecords = async (groups) => {
    if (!projectId.value) return;

    // 捕获请求发起时的缓存身份（含 session epoch）；晚到的旧会话响应不得写入当前缓存
    const requestIdentity = resolveCacheIdentity();
    try {
      const recordList = await loadScoringRecords(projectId.value, requestIdentity);
      assertSameCacheIdentity(requestIdentity, SUPERSEDED_RECORD_MESSAGE);
      groupList.value = groups.map((group) => ({
        ...group,
        scoreStatus: 'not_scored',
        lastScore: null,
      }));
      groupIds.value = new Set(groups.map((group) => normalizeScoringId(group.id)).filter(Boolean));

      scoredGroups.value = recordList.filter((item) => groupIds.value.has(normalizeScoringId(item.groupId)));

      syncGroupScoreStatus();
      warmupScoringRecordsCache();
    } catch (error) {
      if (isSessionSupersededError(error)) return;
      // 请求发起后已切换账号/登出：旧身份的失败不提示给当前用户
      if (!isSameCacheIdentity(requestIdentity, resolveCacheIdentity())) return;
      // 小组来自已通过服务端鉴权的列表。历史读取失败时保留入口，但不推断完成状态。
      groupList.value = groups.map(group => ({ ...group, scoreStatus: 'unknown' }));
      ElMessage.error(`获取评分记录失败: ${error.message || error}`);
    }
  };

  const fetchGroups = async () => {
    if (!projectId.value) return;

    // 捕获请求发起时的缓存身份（含 session epoch）；旧会话响应不得覆盖当前页面数据
    const requestIdentity = resolveCacheIdentity();
    try {
      const response = await getProjectGroups(projectId.value);
      assertSameCacheIdentity(requestIdentity, SUPERSEDED_GROUP_MESSAGE);
      if (response.code !== 200 || !response.data) return;

      await fetchScoringRecords(response.data);
    } catch (error) {
      if (isSessionSupersededError(error)) return;
      // 请求发起后已切换账号/登出：旧身份的失败不提示给当前用户
      if (!isSameCacheIdentity(requestIdentity, resolveCacheIdentity())) return;
      ElMessage.error(`获取小组列表失败: ${error.message || error}`);
      console.error('Error fetching groups:', error);
    }
  };

  const handleScoring = (row) => {
    selectedGroup.value = row;
    showScoringFormDialog.value = true;
  };

  const handleViewScore = async (row) => {
    selectedGroup.value = row;
    resetScoreDetails();

    const currentProjectId = normalizeScoringId(row.projectId || projectId.value);
    const currentGroupId = normalizeScoringId(row.id);
    // 捕获发起查看请求时的缓存身份（含 session epoch）；晚到的旧会话响应不得回写缓存
    const requestIdentity = resolveCacheIdentity();

    try {
      const [cachedRecord, projectDetail] = await Promise.all([
        Promise.resolve(scoreStore.getScoringRecordsCache(currentProjectId, currentGroupId)),
        projectStore.fetchProjectDetails(currentProjectId),
      ]);
      assertSameCacheIdentity(requestIdentity, SUPERSEDED_DETAIL_MESSAGE);

      const stdId = projectDetail?.standardId;
      const standardDetail = stdId ? await scoreStore.fetchScoreStandard(stdId) : {};
      assertSameCacheIdentity(requestIdentity, SUPERSEDED_DETAIL_MESSAGE);
      scoringStdDetails.value = standardDetail;

      if (cachedRecord) {
        applyRecordDetails(cachedRecord);
        showScoringDetailDialog.value = true;
        return;
      }

      const response = await ScoringApi.getScoringRecord(currentGroupId, currentProjectId);
      assertSameCacheIdentity(requestIdentity, SUPERSEDED_DETAIL_MESSAGE);
      const recordData = response?.data || {};
      applyRecordDetails(recordData);

      scoreStore.setScoringRecordsCache(currentProjectId, currentGroupId, {
        scores: scoringDetails.value,
        totalScore: totalScore.value,
      });
    } catch (error) {
      // 旧会话响应直接丢弃：不提示、不写缓存、不打开详情弹窗
      if (isSessionSupersededError(error)) return;
      // 请求发起后已切换账号/登出：旧身份的失败不提示，也不打开详情弹窗
      if (!isSameCacheIdentity(requestIdentity, resolveCacheIdentity())) return;
      resetScoreDetails();
      ElMessage.error(`获取评分详情失败: ${error.message || error}`);
      console.error('Error fetching scoring details:', error);
    }

    showScoringDetailDialog.value = true;
  };

  const handleRefresh = async () => {
    scoreStore.clearScoringRecordsCache(projectId.value);
    await fetchGroups();
  };

  return {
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
  };
};
