import { normalizeScoringId } from '@/utils/scoringStandard';
import { loadScoringRecords } from '@/pages/normal/scoring/loadScoringRecords';
import { scoringProgress } from '@/domain/scoring/peerProgress';
import { ref } from 'vue';
import { ElMessage } from 'element-plus';

import { getProjectGroups } from '@/api/project-group';
import { ScoringApi } from '@/api/scoring';
import { isSessionSupersededError } from '@/domain/auth/session';
import {
  isSameCacheIdentity,
  resolveCacheIdentity,
} from '@/domain/cache/userCacheScope';

/**
 * 页面数据流：小组列表、评分记录缓存、详情弹窗和刷新行为。
 * @param {Object} options
 * @param {import('vue').ComputedRef<number|null>} options.projectId
 * @param {ReturnType<typeof import('@/stores/modules/projectStore').useProjectStore>} options.projectStore
 * @param {ReturnType<typeof import('@/stores/modules/scoreStore').useScoreStore>} options.scoreStore
 */
export const useGroupScoringRecords = ({ projectId, projectStore, scoreStore, isSessionCurrent }) => {
  const groupList = ref([]);
  const selectedGroup = ref(null);
  const showScoringFormDialog = ref(false);
  const showScoringDetailDialog = ref(false);
  const scoringDetails = ref([]);
  const scoringStdDetails = ref({});
  const totalScore = ref(0);

  const groupIds = ref(new Set());
  const scoredGroups = ref([]);
  let requestVersion = 0;
  let detailVersion = 0;

  const resetScoreDetails = () => {
    scoringDetails.value = [];
    scoringStdDetails.value = {};
    totalScore.value = 0;
  };

  const resetGroups = () => {
    requestVersion++;
    detailVersion++;
    groupList.value = [];
    groupIds.value = new Set();
    scoredGroups.value = [];
    selectedGroup.value = null;
    showScoringFormDialog.value = false;
    showScoringDetailDialog.value = false;
    resetScoreDetails();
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

  const fetchScoringRecords = async (groups, targetProjectId, requestIdentity, isCurrent) => {
    try {
      const recordList = isSessionCurrent
        ? await loadScoringRecords(targetProjectId, requestIdentity, isCurrent)
        : await loadScoringRecords(targetProjectId, requestIdentity);
      if (!isCurrent()) return;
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
      if (!isCurrent()) return;
      // 小组来自已通过服务端鉴权的列表。历史读取失败时保留入口，但不推断完成状态。
      groupList.value = groups.map(group => ({ ...group, scoreStatus: 'unknown' }));
      ElMessage.error(`获取评分记录失败: ${error.message || error}`);
    }
  };

  const fetchGroups = async () => {
    const targetProjectId = projectId.value;
    if (!targetProjectId || (isSessionCurrent && !isSessionCurrent())) return false;

    const version = ++requestVersion;
    const requestIdentity = resolveCacheIdentity();
    const isCurrent = (token) => version === requestVersion && targetProjectId === projectId.value &&
      (isSessionCurrent ? isSessionCurrent(token) : isSameCacheIdentity(requestIdentity, resolveCacheIdentity()));
    try {
      const response = isSessionCurrent
        ? await getProjectGroups(targetProjectId, { isSessionCurrent: isCurrent })
        : await getProjectGroups(targetProjectId);
      if (!isCurrent() || response.code !== 200 || !Array.isArray(response.data)) return false;

      await fetchScoringRecords(response.data, targetProjectId, requestIdentity, isCurrent);
      return isCurrent();
    } catch (error) {
      if (!isSessionSupersededError(error) && isCurrent()) {
        ElMessage.error(`获取小组列表失败: ${error.message || error}`);
      }
      return false;
    }
  };

  const handleScoring = (row) => {
    detailVersion++;
    selectedGroup.value = row;
    showScoringFormDialog.value = true;
  };

  const handleViewScore = async (row) => {
    const version = ++detailVersion;
    selectedGroup.value = row;
    resetScoreDetails();

    const currentProjectId = projectId.value;
    const currentGroupId = normalizeScoringId(row.id);
    // 捕获发起查看请求时的缓存身份（含 session epoch）；晚到的旧会话响应不得回写缓存
    const requestIdentity = resolveCacheIdentity();
    const isCurrent = (token) => version === detailVersion && currentProjectId === projectId.value &&
      (isSessionCurrent ? isSessionCurrent(token) : isSameCacheIdentity(requestIdentity, resolveCacheIdentity()));

    try {
      const [cachedRecord, projectDetail] = await Promise.all([
        Promise.resolve(scoreStore.getScoringRecordsCache(currentProjectId, currentGroupId)),
        projectStore.fetchProjectDetails(currentProjectId),
      ]);
      if (!isCurrent()) return;

      const stdId = projectDetail?.standardId;
      const standardDetail = stdId ? await scoreStore.fetchScoreStandard(stdId) : {};
      if (!isCurrent()) return;
      scoringStdDetails.value = standardDetail;

      if (cachedRecord) {
        applyRecordDetails(cachedRecord);
        showScoringDetailDialog.value = true;
        return;
      }

      const response = isSessionCurrent
        ? await ScoringApi.getScoringRecord(currentGroupId, currentProjectId, isCurrent)
        : await ScoringApi.getScoringRecord(currentGroupId, currentProjectId);
      if (!isCurrent()) return;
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
      if (!isCurrent()) return;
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
    resetGroups,
    fetchGroups,
    handleScoring,
    handleViewScore,
    handleRefresh,
  };
};
