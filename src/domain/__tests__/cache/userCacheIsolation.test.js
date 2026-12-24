import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const scoringApiMock = vi.hoisted(() => ({
  getScoringStandardsDetails: vi.fn(),
}));
const projectApiMock = vi.hoisted(() => ({
  getProjectDetail: vi.fn(),
}));
const userApiMock = vi.hoisted(() => ({
  login: vi.fn(),
  logout: vi.fn(),
  getMe: vi.fn(),
}));

vi.mock('@/api/scoring', () => ({ ScoringApi: scoringApiMock, default: scoringApiMock }));
vi.mock('@/api/project', () => ({ projectApi: projectApiMock, default: projectApiMock }));
vi.mock('@/api/user.js', () => ({ userApi: userApiMock, default: userApiMock }));

import { useScoreStore } from '@/stores/modules/scoreStore';
import { useProjectStore } from '@/stores/modules/projectStore';
import { useUserStore } from '@/stores/modules/userStore';
import {
  ACCESS_TOKEN_KEY,
  SESSION_SUPERSEDED,
  SID_KEY,
  __resetSessionForTests,
  clearSession,
  getSessionEpoch,
  handleStorageEvent,
  isSessionSupersededError,
  saveSession,
  startSession,
} from '@/domain/auth/session';
import { resetDynamicRouteState } from '@/domain/dynamicRoutes/dynamicRouteState';
import {
  PENDING_USER_CACHE_NAMESPACE,
  GUEST_CACHE_NAMESPACE,
  normalizeCacheUserId,
  resolveCacheIdentity,
} from '@/domain/cache/userCacheScope';

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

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

const scoreStdKey = (userId) => `game-evaluate:score-cache:v1:${userId}:score-standards`;
const recordKey = (userId) => `game-evaluate:score-cache:v1:${userId}:scoring-records`;
const projectKey = (userId) => `game-evaluate:project-cache:v1:${userId}:project-details`;

describe('用户缓存作用域与 store 隔离（G05 / Issue #22）', () => {
  beforeEach(() => {
    localStorage.clear();
    __resetSessionForTests();
    resetDynamicRouteState();
    setActivePinia(createPinia());
    scoringApiMock.getScoringStandardsDetails.mockReset();
    projectApiMock.getProjectDetail.mockReset();
    userApiMock.login.mockReset();
    userApiMock.logout.mockReset();
    userApiMock.getMe.mockReset();
  });

  it('不同项目与作品组的缓存不能串分', () => {
    loginAs(1);
    const a = '9007199254740992';
    const b = '9007199254740993';
    const projects = useProjectStore();
    projects.setProjectDetails({ id: a, name: '甲' });
    projects.setProjectDetails({ id: b, name: '乙' });
    expect(projects.getProjectDetails(a)?.name).toBe('甲');
    expect(projects.getProjectDetails(b)?.name).toBe('乙');
    const scores = useScoreStore();
    scores.setScoringRecordsCache(a, a, { totalScore: 0 });
    scores.setScoringRecordsCache(a, b, { totalScore: 97 });
    expect(scores.getScoringRecordsCache(a, a)?.totalScore).toBe(0);
    expect(scores.getScoringRecordsCache(a, b)?.totalScore).toBe(97);
    expect(scores.getScoringRecordsCache(b, b)).toBeNull();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    __resetSessionForTests();
    resetDynamicRouteState();
    localStorage.clear();
  });

  describe('身份解析', () => {
    it('未登录 → guest；已登录有 id → 用户命名空间；已登录无 id → pending 仅内存；epoch 变化使内存身份失效', () => {
      const guest = resolveCacheIdentity();
      expect(guest).toMatchObject({
        namespace: GUEST_CACHE_NAMESPACE,
        isGuest: true,
        persistent: true,
        epoch: getSessionEpoch(),
      });

      loginAs(7);
      const user = resolveCacheIdentity();
      expect(user).toMatchObject({ namespace: '7', isGuest: false, persistent: true });
      expect(user.key).toContain('user:7:');
      expect(user.key).not.toBe(guest.key);

      const beforeEpoch = getSessionEpoch();
      clearSession({ source: 'logout' });
      const afterClear = resolveCacheIdentity();
      expect(afterClear.isGuest).toBe(true);
      expect(afterClear.epoch).toBe(beforeEpoch + 1);
      expect(afterClear.key).not.toBe(guest.key);

      startSession({ token: 'token-pending' });
      const pending = resolveCacheIdentity();
      expect(pending).toMatchObject({
        namespace: PENDING_USER_CACHE_NAMESPACE,
        isGuest: false,
        persistent: false,
      });
    });

    it('normalizeCacheUserId 只接受正整数', () => {
      expect(normalizeCacheUserId(12)).toBe('12');
      expect(normalizeCacheUserId('12')).toBe('12');
      expect(normalizeCacheUserId(0)).toBe('');
      expect(normalizeCacheUserId(-1)).toBe('');
      expect(normalizeCacheUserId('abc')).toBe('');
      expect(normalizeCacheUserId(undefined)).toBe('');
    });
  });

  describe('登出与会话清理', () => {
    it('登出后内存缓存与 localStorage 中的用户缓存全部清空，重新登录 B 不展示 A 数据', () => {
      loginAs(1);
      const scoreStore = useScoreStore();
      const projectStore = useProjectStore();

      scoreStore.setScoreStdCache(10, { id: 10, name: 'A-standard' });
      scoreStore.setScoringRecordsCache(100, 1, { scores: [{ score: 9 }], totalScore: 9 });
      projectStore.setProjectDetails({ id: 100, name: 'A-project' });
      expect(localStorage.getItem(scoreStdKey('1'))).toContain('A-standard');
      expect(localStorage.getItem(recordKey('1'))).toContain('9');
      expect(localStorage.getItem(projectKey('1'))).toContain('A-project');

      clearSession({ source: 'logout' });

      // 立即重置内存与持久化（无需等待下一次访问）
      expect(scoreStore.scoreStdsCache.size).toBe(0);
      expect(scoreStore.scoringRecordsCache.size).toBe(0);
      expect(projectStore.projectDataCache.size).toBe(0);
      expect(cacheKeys()).toEqual([]);

      loginAs(2);
      expect(scoreStore.getScoreStdCache(10)).toBeNull();
      expect(scoreStore.getScoringRecordsCache(100, 1)).toBeNull();
      expect(projectStore.getProjectDetails(100)).toBeNull();

      scoreStore.setScoreStdCache(10, { id: 10, name: 'B-standard' });
      projectStore.setProjectDetails({ id: 100, name: 'B-project' });
      expect(scoreStore.getScoreStdCache(10)).toEqual({ id: 10, name: 'B-standard' });
      expect(projectStore.getProjectDetails(100)).toEqual({ id: 100, name: 'B-project' });
      expect(cacheKeys().every((key) => key.includes(':2:'))).toBe(true);
    });

    it('userStore.clearUserStore 同样重置缓存并清理持久化', () => {
      loginAs(3);
      const scoreStore = useScoreStore();
      const projectStore = useProjectStore();
      scoreStore.setScoreStdCache(11, { id: 11, name: 'user-3-std' });
      projectStore.setProjectDetails({ id: 101, name: 'user-3-project' });
      expect(cacheKeys().length).toBeGreaterThan(0);

      const userStore = useUserStore();
      userStore.clearUserStore();

      expect(scoreStore.scoreStdsCache.size).toBe(0);
      expect(projectStore.projectDataCache.size).toBe(0);
      expect(cacheKeys()).toEqual([]);
    });

    it('直接切换账号（未显式登出）：A → B 不串数据，A 的持久化缓存被清理', () => {
      loginAs(1);
      const scoreStore = useScoreStore();
      const projectStore = useProjectStore();
      scoreStore.setScoreStdCache(10, { id: 10, name: 'A-standard' });
      scoreStore.setScoringRecordsCache(100, 1, { totalScore: 9 });
      projectStore.setProjectDetails({ id: 100, name: 'A-project' });

      loginAs(2);

      expect(scoreStore.getScoreStdCache(10)).toBeNull();
      expect(scoreStore.getScoringRecordsCache(100, 1)).toBeNull();
      expect(projectStore.getProjectDetails(100)).toBeNull();
      expect(cacheKeys().some((key) => key.includes(':1:'))).toBe(false);
      expect(cacheKeys()).toEqual([]);
    });
  });

  describe('多标签外部退出/切换（storage 事件）', () => {
    it('外部退出：storage 事件触发统一清理，缓存与持久化均被重置', () => {
      loginAs(1);
      const scoreStore = useScoreStore();
      const projectStore = useProjectStore();
      scoreStore.setScoreStdCache(10, { id: 10, name: 'A-standard' });
      projectStore.setProjectDetails({ id: 100, name: 'A-project' });

      // 模拟另一标签页清除认证 key 后触发的 storage 事件
      localStorage.removeItem(ACCESS_TOKEN_KEY);
      localStorage.removeItem('token');
      localStorage.removeItem(SID_KEY);
      handleStorageEvent({ key: ACCESS_TOKEN_KEY, newValue: null });

      expect(scoreStore.scoreStdsCache.size).toBe(0);
      expect(projectStore.projectDataCache.size).toBe(0);
      expect(cacheKeys()).toEqual([]);
    });

    it('外部登录/切换账号：token 变化触发命名空间切换并清理旧用户缓存', () => {
      loginAs(1);
      const scoreStore = useScoreStore();
      scoreStore.setScoreStdCache(10, { id: 10, name: 'A-standard' });
      expect(cacheKeys().some((key) => key.includes(':1:'))).toBe(true);

      // 模拟另一标签页写入用户 B 的会话
      localStorage.setItem(ACCESS_TOKEN_KEY, 'token-2');
      localStorage.setItem('token', 'token-2');
      localStorage.setItem('sid', 'sid-2');
      localStorage.setItem(
        'userInfo',
        JSON.stringify({ id: 2, username: 'user-2', role: 'scorer' }),
      );
      handleStorageEvent({ key: ACCESS_TOKEN_KEY, newValue: 'token-2' });

      expect(scoreStore.scoreStdsCache.size).toBe(0);
      expect(scoreStore.getScoreStdCache(10)).toBeNull();
      expect(cacheKeys().some((key) => key.includes(':1:'))).toBe(false);
      expect(cacheKeys()).toEqual([]);
    });
  });

  describe('旧代际响应丢弃（与 sessionEpoch 联动）', () => {
    it('退出/切换后晚到的打分标准与项目详情响应被丢弃，不写入新用户缓存', async () => {
      loginAs(1);
      const scoreStore = useScoreStore();
      const projectStore = useProjectStore();

      const stdGate = deferred();
      const projectGate = deferred();
      scoringApiMock.getScoringStandardsDetails.mockReturnValueOnce(stdGate.promise);
      projectApiMock.getProjectDetail.mockReturnValueOnce(projectGate.promise);

      const stdPromise = scoreStore.fetchScoreStandard(10);
      const projectPromise = projectStore.fetchProjectDetails(100);
      expect(scoringApiMock.getScoringStandardsDetails).toHaveBeenCalledTimes(1);
      expect(projectApiMock.getProjectDetail).toHaveBeenCalledTimes(1);

      // 请求在途时切换账号
      loginAs(2);

      stdGate.resolve({ code: 200, data: { id: 10, name: 'A-standard' } });
      projectGate.resolve({ code: 200, data: { id: 100, name: 'A-project' } });

      const [stdResult, projectResult] = await Promise.allSettled([stdPromise, projectPromise]);
      expect(stdResult.status).toBe('rejected');
      expect(projectResult.status).toBe('rejected');
      expect(isSessionSupersededError(stdResult.reason)).toBe(true);
      expect(isSessionSupersededError(projectResult.reason)).toBe(true);
      expect(stdResult.reason.code).toBe(SESSION_SUPERSEDED);
      expect(projectResult.reason.code).toBe(SESSION_SUPERSEDED);

      // B 的缓存与持久化均不应出现 A 的数据
      expect(scoreStore.getScoreStdCache(10)).toBeNull();
      expect(projectStore.getProjectDetails(100)).toBeNull();
      expect(cacheKeys()).toEqual([]);
    });

    it('旧代际请求失败也按会话变更丢弃；新用户重新请求可正常写入', async () => {
      loginAs(1);
      const scoreStore = useScoreStore();
      const gate = deferred();
      scoringApiMock.getScoringStandardsDetails.mockReturnValueOnce(gate.promise);
      const oldPromise = scoreStore.fetchScoreStandard(12);

      loginAs(2);
      gate.reject(new Error('network down'));
      const oldResult = await oldPromise.catch((error) => error);
      expect(isSessionSupersededError(oldResult)).toBe(true);

      scoringApiMock.getScoringStandardsDetails.mockResolvedValueOnce({
        code: 200,
        data: { id: 12, name: 'B-standard' },
      });
      await expect(scoreStore.fetchScoreStandard(12)).resolves.toEqual({
        id: 12,
        name: 'B-standard',
      });
      expect(scoreStore.getScoreStdCache(12)).toEqual({ id: 12, name: 'B-standard' });
      expect(localStorage.getItem(scoreStdKey('2'))).toContain('B-standard');
    });
  });

  describe('TTL、失败不缓存与重试', () => {
    it('评分标准缓存兼容历史数字键，精准失效相邻的 64 位字符串 ID', () => {
      loginAs(1);
      const legacy = { id: 10, name: '旧评分标准' };
      localStorage.setItem(scoreStdKey('1'), JSON.stringify([[10, {
        data: legacy, fetchedAt: Date.now(), expiredAt: Date.now() + 3600000,
      }]]));
      const scoreStore = useScoreStore();
      expect(scoreStore.getScoreStdCache('10')).toEqual(legacy);

      const first = { id: '9007199254740992', name: '第一个新评分标准' };
      const second = { id: '9007199254740993', name: '第二个新评分标准' };
      scoreStore.setScoreStdCache(first.id, first);
      scoreStore.setScoreStdCache(second.id, second);
      expect(scoreStore.getScoreStdCache(first.id)).toEqual(first);
      expect(scoreStore.getScoreStdCache(second.id)).toEqual(second);
      scoreStore.clearScoreStdCache(second.id);
      expect(scoreStore.getScoreStdCache(first.id)).toEqual(first);
      expect(scoreStore.getScoreStdCache(second.id)).toBeNull();
      expect(JSON.parse(localStorage.getItem(scoreStdKey('1'))).map(([id]) => id)).toEqual(['10', first.id]);
    });

    it('主动失效：按 key 清理并回写 L2；按项目清理评分记录；全量清理后 L2 key 移除', () => {
      loginAs(1);
      const scoreStore = useScoreStore();
      const projectStore = useProjectStore();

      scoreStore.setScoreStdCache(10, { id: 10, name: 'std-10' });
      scoreStore.setScoreStdCache(11, { id: 11, name: 'std-11' });
      scoreStore.setScoringRecordsCache(100, 1, { totalScore: 1 });
      scoreStore.setScoringRecordsCache(100, 2, { totalScore: 2 });
      scoreStore.setScoringRecordsCache(200, 1, { totalScore: 3 });
      projectStore.setProjectDetails({ id: 100, name: 'project-100' });
      projectStore.setProjectDetails({ id: 200, name: 'project-200' });

      // 标准修改后：仅失效目标标准，其他标准缓存保留
      scoreStore.clearScoreStdCache(10);
      expect(scoreStore.getScoreStdCache(10)).toBeNull();
      expect(scoreStore.getScoreStdCache(11)).toEqual({ id: 11, name: 'std-11' });
      expect(localStorage.getItem(scoreStdKey('1'))).not.toContain('std-10');
      expect(localStorage.getItem(scoreStdKey('1'))).toContain('std-11');

      // 提交评分后：仅失效当前小组记录，同项目其他小组/其他项目保留
      scoreStore.clearScoringRecordsCache(100, 1);
      expect(scoreStore.getScoringRecordsCache(100, 1)).toBeNull();
      expect(scoreStore.getScoringRecordsCache(100, 2)).toEqual({ totalScore: 2 });
      expect(scoreStore.getScoringRecordsCache(200, 1)).toEqual({ totalScore: 3 });

      // 按项目清理：该项目下全部小组记录失效
      scoreStore.clearScoringRecordsCache(100);
      expect(scoreStore.getScoringRecordsCache(100, 2)).toBeNull();
      expect(scoreStore.getScoringRecordsCache(200, 1)).toEqual({ totalScore: 3 });

      // 项目编辑/启停后：仅失效目标项目详情
      projectStore.clearProjectCache(100);
      expect(projectStore.getProjectDetails(100)).toBeNull();
      expect(projectStore.getProjectDetails(200)).toEqual({ id: 200, name: 'project-200' });
      expect(localStorage.getItem(projectKey('1'))).not.toContain('project-100');
      expect(localStorage.getItem(projectKey('1'))).toContain('project-200');

      // 全量清理：L2 key 直接移除
      scoreStore.clearScoreStdCache();
      expect(scoreStore.getScoreStdCache(11)).toBeNull();
      expect(localStorage.getItem(scoreStdKey('1'))).toBeNull();
      scoreStore.clearScoringRecordsCache();
      expect(localStorage.getItem(recordKey('1'))).toBeNull();
      projectStore.clearProjectCache();
      expect(localStorage.getItem(projectKey('1'))).toBeNull();
    });

    it('TTL 过期后读取返回 null 并清理持久化条目；allowExpired 可读取过期数据', () => {
      let now = 1_000_000;
      vi.spyOn(Date, 'now').mockImplementation(() => now);
      loginAs(1);
      const scoreStore = useScoreStore();
      const projectStore = useProjectStore();

      scoreStore.setScoreStdCache(20, { id: 20, name: 'std' }, 1000);
      scoreStore.setScoringRecordsCache(200, 1, { totalScore: 5 }, 1000);
      projectStore.setProjectDetails({ id: 200, name: 'project' }, 1000);

      expect(scoreStore.getScoreStdCache(20)).toEqual({ id: 20, name: 'std' });
      expect(scoreStore.getScoringRecordsCache(200, 1)).toEqual({ totalScore: 5 });
      expect(projectStore.getProjectDetails(200)).toEqual({ id: 200, name: 'project' });

      now += 1001;

      expect(scoreStore.getScoreStdCache(20, { allowExpired: true })).toEqual({
        id: 20,
        name: 'std',
      });
      expect(projectStore.getProjectDetails(200, { allowExpired: true })).toEqual({
        id: 200,
        name: 'project',
      });
      expect(scoreStore.getScoringRecordsCache(200, 1, { allowExpired: true })).toEqual({
        totalScore: 5,
      });

      expect(scoreStore.getScoreStdCache(20)).toBeNull();
      expect(scoreStore.getScoringRecordsCache(200, 1)).toBeNull();
      expect(projectStore.getProjectDetails(200)).toBeNull();
      expect(localStorage.getItem(scoreStdKey('1'))).toBeNull();
      expect(localStorage.getItem(recordKey('1'))).toBeNull();
      expect(localStorage.getItem(projectKey('1'))).toBeNull();
    });

    it('打分标准请求失败不写入坏缓存，重试成功后恢复；并发同 key 只发一次请求', async () => {
      loginAs(1);
      const scoreStore = useScoreStore();

      scoringApiMock.getScoringStandardsDetails.mockRejectedValueOnce(new Error('network down'));
      await expect(scoreStore.fetchScoreStandard(30)).rejects.toThrow('network down');
      expect(scoreStore.getScoreStdCache(30)).toBeNull();
      expect(localStorage.getItem(scoreStdKey('1'))).toBeNull();
      expect(scoringApiMock.getScoringStandardsDetails).toHaveBeenCalledTimes(1);

      // 重试成功
      scoringApiMock.getScoringStandardsDetails.mockResolvedValueOnce({
        code: 200,
        data: { id: 30, name: 'retry-ok' },
      });
      await expect(scoreStore.fetchScoreStandard(30)).resolves.toEqual({
        id: 30,
        name: 'retry-ok',
      });
      expect(scoreStore.getScoreStdCache(30)).toEqual({ id: 30, name: 'retry-ok' });
      expect(localStorage.getItem(scoreStdKey('1'))).toContain('retry-ok');

      // 并发去重：同一 key 只发一次请求
      scoreStore.clearScoreStdCache(31);
      const gate = deferred();
      scoringApiMock.getScoringStandardsDetails.mockReturnValueOnce(gate.promise);
      const p1 = scoreStore.fetchScoreStandard(31);
      const p2 = scoreStore.fetchScoreStandard(31);
      expect(scoringApiMock.getScoringStandardsDetails).toHaveBeenCalledTimes(3);
      gate.resolve({ code: 200, data: { id: 31, name: 'dedup' } });
      await expect(Promise.all([p1, p2])).resolves.toEqual([
        { id: 31, name: 'dedup' },
        { id: 31, name: 'dedup' },
      ]);
      expect(scoringApiMock.getScoringStandardsDetails).toHaveBeenCalledTimes(3);
    });

    it('项目详情请求失败不写入坏缓存，重试成功；强制刷新失败保留旧的有效缓存', async () => {
      loginAs(1);
      const projectStore = useProjectStore();

      projectApiMock.getProjectDetail.mockRejectedValueOnce(new Error('project down'));
      await expect(projectStore.fetchProjectDetails(40)).rejects.toThrow('project down');
      expect(projectStore.getProjectDetails(40)).toBeNull();
      expect(localStorage.getItem(projectKey('1'))).toBeNull();

      projectApiMock.getProjectDetail.mockResolvedValueOnce({
        code: 200,
        data: { id: 40, name: 'project-ok' },
      });
      await expect(projectStore.fetchProjectDetails(40)).resolves.toEqual({
        id: 40,
        name: 'project-ok',
      });
      expect(projectStore.getProjectDetails(40)).toEqual({ id: 40, name: 'project-ok' });

      // 强制刷新失败：不覆盖已有有效缓存
      projectApiMock.getProjectDetail.mockRejectedValueOnce(new Error('refresh down'));
      await expect(projectStore.fetchProjectDetails(40, { forceRefresh: true })).rejects.toThrow(
        'refresh down',
      );
      expect(projectStore.getProjectDetails(40)).toEqual({ id: 40, name: 'project-ok' });
    });

    it('响应业务码非 200 视为失败且不缓存', async () => {
      loginAs(1);
      const scoreStore = useScoreStore();
      scoringApiMock.getScoringStandardsDetails.mockResolvedValueOnce({
        code: 500,
        message: '服务异常',
        data: { id: 50, name: 'bad' },
      });
      await expect(scoreStore.fetchScoreStandard(50)).rejects.toThrow('服务异常');
      expect(scoreStore.getScoreStdCache(50)).toBeNull();
      expect(localStorage.getItem(scoreStdKey('1'))).toBeNull();
    });
  });

  describe('guest 隔离', () => {
    it('guest 缓存不会混入已登录用户；未水合用户仅内存且不读取 guest 持久化', () => {
      // 未登录：guest 命名空间
      const guestStore = useScoreStore();
      guestStore.setScoreStdCache(1, { id: 1, name: 'guest-data' });
      expect(localStorage.getItem(scoreStdKey('guest'))).toContain('guest-data');
      expect(guestStore.getScoreStdCache(1)).toEqual({ id: 1, name: 'guest-data' });

      // 登录但 userInfo.id 尚未水合：pending 仅内存，不读取 guest
      startSession({ token: 'token-pending', sid: 'sid-pending', userInfo: null });
      expect(guestStore.getScoreStdCache(1)).toBeNull();
      expect(localStorage.getItem(scoreStdKey('guest'))).toBeNull();

      // 即使人为写入 guest key，pending 身份也不得读取
      localStorage.setItem(
        scoreStdKey('guest'),
        JSON.stringify([['1', { data: { id: 1, name: 'stale-guest' }, expiredAt: Date.now() + 60000 }]]),
      );
      guestStore.setScoreStdCache(1, { id: 1, name: 'pending-data' });
      expect(guestStore.getScoreStdCache(1)).toEqual({ id: 1, name: 'pending-data' });
      // pending 不新增任何 localStorage key（仅保留上面人为写入的 guest key）
      expect(cacheKeys()).toEqual([scoreStdKey('guest')]);

      // profile 水合后身份切换为真实用户：内存重置，不继承 pending/guest 数据
      saveSession({ userInfo: { id: 3, username: 'user-3', role: 'scorer' } }, { source: 'profile' });
      expect(guestStore.getScoreStdCache(1)).toBeNull();
      guestStore.setScoreStdCache(1, { id: 1, name: 'user-3-data' });
      expect(guestStore.getScoreStdCache(1)).toEqual({ id: 1, name: 'user-3-data' });
      expect(localStorage.getItem(scoreStdKey('3'))).toContain('user-3-data');
      expect(localStorage.getItem(scoreStdKey('guest'))).not.toContain('user-3-data');
    });

    it('登出后 guest 不能读取上一用户缓存', () => {
      loginAs(1);
      const scoreStore = useScoreStore();
      scoreStore.setScoreStdCache(1, { id: 1, name: 'user-data' });
      expect(scoreStore.getScoreStdCache(1)).toEqual({ id: 1, name: 'user-data' });

      clearSession({ source: 'logout' });
      expect(scoreStore.getScoreStdCache(1)).toBeNull();
      expect(localStorage.getItem(scoreStdKey('1'))).toBeNull();
    });
  });
});
