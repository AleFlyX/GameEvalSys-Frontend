import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';

const scoringApiMock = vi.hoisted(() => ({
  getScoringStandardsDetails: vi.fn(),
  getScoringRecord: vi.fn(),
  getProjectScoringRecds: vi.fn(),
  getScoringOverview: vi.fn(),
}));
const projectApiMock = vi.hoisted(() => ({
  getProjectDetail: vi.fn(),
  getAuthorizedProjectList: vi.fn(),
}));
const projectGroupApiMock = vi.hoisted(() => ({
  getProjectGroups: vi.fn(),
}));
const messageMock = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
  showMessage: vi.fn(),
}));

vi.mock('@/api/scoring', () => ({
  ScoringApi: scoringApiMock,
  getProjectScoringRecds: (...args) => scoringApiMock.getProjectScoringRecds(...args),
  getScoringRecord: (...args) => scoringApiMock.getScoringRecord(...args),
  default: scoringApiMock,
}));
vi.mock('@/api/project', () => ({
  projectApi: projectApiMock,
  getAuthorizedProjectList: (...args) => projectApiMock.getAuthorizedProjectList(...args),
  default: projectApiMock,
}));
vi.mock('@/api/project-group', () => ({
  getProjectGroups: (...args) => projectGroupApiMock.getProjectGroups(...args),
  default: projectGroupApiMock,
}));
vi.mock('element-plus', () => ({ ElMessage: messageMock }));

import { useGroupScoringRecords } from '@/pages/normal/scoring/groups/composables/useGroupScoringRecords';
import { useScoringList } from '@/pages/normal/scoring/list/composables/useScoringList';
import { useScoreStore } from '@/stores/modules/scoreStore';
import { useProjectStore } from '@/stores/modules/projectStore';
import {
  __resetSessionForTests,
  clearSession,
  startSession,
  updateSession,
} from '@/domain/auth/session';
import { resetDynamicRouteState } from '@/domain/dynamicRoutes/dynamicRouteState';

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const flushTimers = () => new Promise((resolve) => setTimeout(resolve, 0));

const loginAs = (id, token = `token-${id}`, sid = `sid-${id}`) =>
  startSession({
    token,
    sid,
    expireTime: '2026-01-01 00:00:00',
    userInfo: { id, username: `user-${id}`, role: 'scorer' },
  });

const cacheKeys = () => {
  const keys = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (typeof key === 'string' && key.startsWith('game-evaluate:')) {
      keys.push(key);
    }
  }
  return keys;
};

const recordKey = (userId) => `game-evaluate:score-cache:v1:${userId}:scoring-records`;
const projectKey = (userId) => `game-evaluate:project-cache:v1:${userId}:project-details`;

describe('页面直连 API 写入缓存前的身份校验（G05 / Issue #22）', () => {
  beforeEach(() => {
    localStorage.clear();
    __resetSessionForTests();
    resetDynamicRouteState();
    setActivePinia(createPinia());
    scoringApiMock.getScoringStandardsDetails.mockReset();
    scoringApiMock.getScoringRecord.mockReset();
    scoringApiMock.getProjectScoringRecds.mockReset();
    scoringApiMock.getScoringOverview.mockReset();
    projectApiMock.getProjectDetail.mockReset();
    projectApiMock.getAuthorizedProjectList.mockReset();
    projectGroupApiMock.getProjectGroups.mockReset();
    messageMock.error.mockReset();
    messageMock.success.mockReset();
    messageMock.warning.mockReset();
    messageMock.info.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    __resetSessionForTests();
    resetDynamicRouteState();
    localStorage.clear();
  });

  describe('useGroupScoringRecords', () => {
    it('warmup 在途时切换账号：A 的评分记录不写入 B 的缓存与 localStorage', async () => {
      loginAs(1);
      const scoreStore = useScoreStore();
      const projectStore = useProjectStore();
      const projectId = ref(100);
      const { fetchGroups } = useGroupScoringRecords({ projectId, projectStore, scoreStore });

      projectGroupApiMock.getProjectGroups.mockResolvedValueOnce({
        code: 200,
        data: [{ id: 1, name: 'A组' }],
      });
      const recordsStarted = deferred();
      const recordsGate = deferred();
      scoringApiMock.getProjectScoringRecds.mockImplementationOnce(() => {
        recordsStarted.resolve();
        return recordsGate.promise;
      });

      const pending = fetchGroups();
      await recordsStarted.promise;

      loginAs(2);
      recordsGate.resolve({
        code: 200,
        data: {
          list: [
            {
              projectId: 100,
              groupId: 1,
              scores: [{ indicatorId: 1, score: 9 }],
              totalScore: 9,
            },
          ],
        },
      });
      await pending;

      expect(scoreStore.getScoringRecordsCache(100, 1)).toBeNull();
      expect(scoreStore.scoringRecordsCache.size).toBe(0);
      expect(localStorage.getItem(recordKey('2'))).toBeNull();
      expect(localStorage.getItem(recordKey('1'))).toBeNull();
      expect(cacheKeys()).toEqual([]);
      expect(messageMock.error).not.toHaveBeenCalled();
    });

    it('warmup 在途时登出为 guest：A 的评分记录不写入 guest 缓存', async () => {
      loginAs(1);
      const scoreStore = useScoreStore();
      const projectStore = useProjectStore();
      const projectId = ref(100);
      const { fetchGroups } = useGroupScoringRecords({ projectId, projectStore, scoreStore });

      projectGroupApiMock.getProjectGroups.mockResolvedValueOnce({
        code: 200,
        data: [{ id: 1, name: 'A组' }],
      });
      const recordsStarted = deferred();
      const recordsGate = deferred();
      scoringApiMock.getProjectScoringRecds.mockImplementationOnce(() => {
        recordsStarted.resolve();
        return recordsGate.promise;
      });

      const pending = fetchGroups();
      await recordsStarted.promise;

      clearSession({ source: 'logout' });
      recordsGate.resolve({
        code: 200,
        data: {
          list: [
            {
              projectId: 100,
              groupId: 1,
              scores: [{ indicatorId: 1, score: 9 }],
              totalScore: 9,
            },
          ],
        },
      });
      await pending;

      expect(scoreStore.getScoringRecordsCache(100, 1)).toBeNull();
      expect(scoreStore.scoringRecordsCache.size).toBe(0);
      expect(localStorage.getItem(recordKey('guest'))).toBeNull();
      expect(cacheKeys()).toEqual([]);
      expect(messageMock.error).not.toHaveBeenCalled();
    });

    it('warmup 正常同会话（含同会话 token 刷新）仍写入当前用户缓存', async () => {
      loginAs(1);
      const scoreStore = useScoreStore();
      const projectStore = useProjectStore();
      const projectId = ref(100);
      const { fetchGroups } = useGroupScoringRecords({ projectId, projectStore, scoreStore });

      projectGroupApiMock.getProjectGroups.mockResolvedValueOnce({
        code: 200,
        data: [{ id: 1, name: 'A组' }],
      });
      const recordsStarted = deferred();
      const recordsGate = deferred();
      scoringApiMock.getProjectScoringRecds.mockImplementationOnce(() => {
        recordsStarted.resolve();
        return recordsGate.promise;
      });

      const pending = fetchGroups();
      await recordsStarted.promise;

      // 同会话 token 刷新不改变 epoch，不应被误判为会话变更
      updateSession({ token: 'token-1-refreshed' }, 'refresh');
      recordsGate.resolve({
        code: 200,
        data: {
          list: [
            {
              projectId: 100,
              groupId: 1,
              scores: [{ indicatorId: 1, score: 8 }],
              totalScore: 8,
            },
          ],
        },
      });
      await pending;

      expect(scoreStore.getScoringRecordsCache(100, 1)).toEqual({
        scores: [{ indicatorId: 1, score: 8 }],
        totalScore: 8,
      });
      expect(localStorage.getItem(recordKey('1'))).toContain('8');
      expect(cacheKeys()).toEqual([recordKey('1')]);
      expect(messageMock.error).not.toHaveBeenCalled();
    });

    it('详情直连在途时切换账号：A 的评分详情不写入 B 缓存，也不打开详情', async () => {
      loginAs(1);
      const scoreStore = useScoreStore();
      const projectStore = useProjectStore();
      const projectId = ref(100);
      projectStore.setProjectDetails({ id: 100, name: 'A项目', standardId: 10 });
      scoreStore.setScoreStdCache(10, { id: 10, name: 'A标准' });
      const { handleViewScore, showScoringDetailDialog, scoringDetails } =
        useGroupScoringRecords({ projectId, projectStore, scoreStore });

      const started = deferred();
      const gate = deferred();
      scoringApiMock.getScoringRecord.mockImplementationOnce(() => {
        started.resolve();
        return gate.promise;
      });

      const pending = handleViewScore({ id: 1, projectId: 100 });
      await started.promise;

      loginAs(2);
      gate.resolve({
        code: 200,
        data: { scores: [{ indicatorId: 1, score: 9 }], totalScore: 9 },
      });
      await pending;

      expect(scoreStore.getScoringRecordsCache(100, 1)).toBeNull();
      expect(scoreStore.scoringRecordsCache.size).toBe(0);
      expect(localStorage.getItem(recordKey('2'))).toBeNull();
      expect(cacheKeys()).toEqual([]);
      expect(showScoringDetailDialog.value).toBe(false);
      expect(scoringDetails.value).toEqual([]);
      expect(messageMock.error).not.toHaveBeenCalled();
    });

    it('详情正常同会话：直连响应回写记录缓存；已有记录缓存命中时不再请求详情', async () => {
      loginAs(1);
      const scoreStore = useScoreStore();
      const projectStore = useProjectStore();
      const projectId = ref(100);
      projectStore.setProjectDetails({ id: 100, name: 'A项目', standardId: 10 });
      scoreStore.setScoreStdCache(10, { id: 10, name: 'A标准' });
      const { handleViewScore, showScoringDetailDialog, scoringDetails } =
        useGroupScoringRecords({ projectId, projectStore, scoreStore });

      scoringApiMock.getScoringRecord.mockResolvedValueOnce({
        code: 200,
        data: { scores: [{ indicatorId: 1, score: 7 }], totalScore: 7 },
      });

      await handleViewScore({ id: 1, projectId: 100 });

      expect(scoringApiMock.getScoringRecord).toHaveBeenCalledTimes(1);
      expect(scoreStore.getScoringRecordsCache(100, 1)).toEqual({
        scores: [{ indicatorId: 1, score: 7 }],
        totalScore: 7,
      });
      expect(localStorage.getItem(recordKey('1'))).toContain('7');
      expect(showScoringDetailDialog.value).toBe(true);
      expect(scoringDetails.value).toEqual([{ indicatorId: 1, score: 7 }]);

      // 再次查看同组：命中上面回写的记录缓存，不再请求详情接口
      scoringApiMock.getScoringRecord.mockClear();
      await handleViewScore({ id: 1, projectId: 100 });
      expect(scoringApiMock.getScoringRecord).not.toHaveBeenCalled();
      expect(scoringDetails.value).toEqual([{ indicatorId: 1, score: 7 }]);
      expect(showScoringDetailDialog.value).toBe(true);
      expect(messageMock.error).not.toHaveBeenCalled();
    });
  });

  describe('useScoringList', () => {
    it('列表预热在途时切换账号：A 的项目详情不写入 B 的缓存与 localStorage', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      loginAs(1);
      const projectStore = useProjectStore();
      const { handleRefresh, scoringList } = useScoringList();

      const started = deferred();
      const gate = deferred();
      projectApiMock.getAuthorizedProjectList.mockImplementationOnce(() => {
        started.resolve();
        return gate.promise;
      });
      scoringApiMock.getScoringOverview.mockResolvedValue({ data: null });

      handleRefresh();
      await started.promise;

      loginAs(2);
      gate.resolve({
        data: {
          list: [{ id: 200, name: 'A项目', standardId: 10, completionRate: '50%' }],
          total: 1,
        },
      });
      await flushTimers();

      expect(projectStore.getProjectDetails(200)).toBeNull();
      expect(projectStore.projectDataCache.size).toBe(0);
      expect(localStorage.getItem(projectKey('2'))).toBeNull();
      expect(cacheKeys()).toEqual([]);
      expect(scoringList.value).toEqual([]);
      expect(messageMock.error).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('列表预热在途时登出为 guest：A 的项目详情不写入 guest 缓存', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      loginAs(1);
      const projectStore = useProjectStore();
      const { handleRefresh, scoringList } = useScoringList();

      const started = deferred();
      const gate = deferred();
      projectApiMock.getAuthorizedProjectList.mockImplementationOnce(() => {
        started.resolve();
        return gate.promise;
      });
      scoringApiMock.getScoringOverview.mockResolvedValue({ data: null });

      handleRefresh();
      await started.promise;

      clearSession({ source: 'logout' });
      gate.resolve({
        data: {
          list: [{ id: 200, name: 'A项目', standardId: 10, completionRate: '50%' }],
          total: 1,
        },
      });
      await flushTimers();

      expect(projectStore.getProjectDetails(200)).toBeNull();
      expect(projectStore.projectDataCache.size).toBe(0);
      expect(localStorage.getItem(projectKey('guest'))).toBeNull();
      expect(cacheKeys()).toEqual([]);
      expect(scoringList.value).toEqual([]);
      expect(messageMock.error).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('列表缺少完成度字段且在途切换账号：补齐完成度的响应也不预热 B 缓存', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      loginAs(1);
      const projectStore = useProjectStore();
      const { handleRefresh, scoringList } = useScoringList();

      projectApiMock.getAuthorizedProjectList.mockResolvedValueOnce({
        data: {
          list: [{ id: 200, name: 'A项目', standardId: 10 }],
          total: 1,
        },
      });
      const enrichStarted = deferred();
      const enrichGate = deferred();
      projectGroupApiMock.getProjectGroups.mockImplementationOnce(() => {
        enrichStarted.resolve();
        return enrichGate.promise;
      });
      scoringApiMock.getProjectScoringRecds.mockResolvedValueOnce({ data: { list: [] } });
      scoringApiMock.getScoringOverview.mockResolvedValue({ data: null });

      handleRefresh();
      await enrichStarted.promise;

      loginAs(2);
      enrichGate.resolve({ data: [{ id: 1 }, { id: 2 }] });
      await flushTimers();

      expect(projectStore.getProjectDetails(200)).toBeNull();
      expect(projectStore.projectDataCache.size).toBe(0);
      expect(localStorage.getItem(projectKey('2'))).toBeNull();
      expect(cacheKeys()).toEqual([]);
      expect(scoringList.value).toEqual([]);
      expect(messageMock.error).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('列表正常同会话：响应后预热当前用户项目详情缓存并更新列表', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      loginAs(1);
      const projectStore = useProjectStore();
      const { handleRefresh, scoringList } = useScoringList();

      projectApiMock.getAuthorizedProjectList.mockResolvedValueOnce({
        data: {
          list: [{ id: 200, name: 'A项目', standardId: 10, completionRate: '50%' }],
          total: 1,
        },
      });
      scoringApiMock.getScoringOverview.mockResolvedValue({
        data: {
          totalProjects: 1,
          ongoingProjects: 1,
          completedProjects: 0,
          pendingProjects: 0,
        },
      });

      handleRefresh();
      await flushTimers();

      expect(projectStore.getProjectDetails(200)).toEqual({
        id: 200,
        name: 'A项目',
        standardId: 10,
        completionRate: '50%',
      });
      expect(localStorage.getItem(projectKey('1'))).toContain('A项目');
      expect(cacheKeys()).toEqual([projectKey('1')]);
      expect(scoringList.value).toEqual([
        { id: 200, name: 'A项目', standardId: 10, completionRate: '50%' },
      ]);
      expect(messageMock.error).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });
});
