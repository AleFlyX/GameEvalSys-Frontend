import { expect, it } from 'vitest';
import { useGroupScoringProject } from '@/pages/normal/scoring/groups/composables/useGroupScoringProject';

const a = '9007199254740992';
const b = '9007199254740993';


it('评分路由保留项目和目标组的相邻 64 位 ID，拒绝不精确的数字', () => {
  const route = { params: { projectId: b }, query: { groupId: a } };
  const project = useGroupScoringProject(route);
  expect(project.projectId.value).toBe(b);
  expect(project.groupId.value).toBe(a);
  expect(useGroupScoringProject({ params: { projectId: Number(b) }, query: {} })
    .projectId.value).toBeNull();
});

it('仅统计当前任务集合，去重并保留真实零分，过时的自评不占完成数', async () => {
  const { scoringProgress } = await import('@/domain/scoring/peerProgress');
  const rows = [{ groupId: a, totalScore: 0 }, { groupId: a }, { groupId: '55' }];
  const result = scoringProgress([{ id: a }, { id: b }, { id: 77 }], rows);
  expect([...result.scored]).toEqual([a]);
  expect(result.pending).toBe(2);
  expect(result.percent).toBe('33%');
  expect(scoringProgress([], rows).percent).toBe('0%');
  expect(scoringProgress([{ id: '77' }], [{ groupId: 77 }]).percent).toBe('100%');
});

it('101 个目标组评完一个仍为 1%，最后一个未评不能进位成全部完成', async () => {
  const { scoringProgress } = await import('@/domain/scoring/peerProgress');
  const groups = Array.from({ length: 201 }, (_, i) => ({ id: String(i + 1) }));
  const rows = groups.map(({ id }) => ({ groupId: id }));
  expect(scoringProgress(groups.slice(0, 101), rows.slice(0, 1)).percent).toBe('1%');
  expect(scoringProgress(groups, rows.slice(1)).percent).toBe('99%');
  expect(scoringProgress(groups, rows).percent).toBe('100%');
});

it('多页记录按分页总数读取，空页提前报错，避免返回不完整的进度', async () => {
  const { collectScoringPages } = await import('@/domain/scoring/peerProgress');
  const rows = Array.from({ length: 101 }, (_, i) => ({ groupId: String(i + 1) }));
  const pages = [rows.slice(0, 100), rows.slice(100)];
  const results = await collectScoringPages((page) => ({ list: pages[page - 1], total: 101, page, size: 100 }));
  expect(results).toEqual(rows);
  await expect(collectScoringPages(() => ({ list: [], total: 101, page: 1, size: 100 }))).rejects.toThrow();
});

it('列表进度只在同一身份同一页的短时间重复请求中复用', async () => {
  const { progressCacheForPage } = await import('@/domain/scoring/peerProgress');
  const original = progressCacheForPage(null, 'A', { page: 1, size: 10 }, 1000);
  original.values.set(b, '50%');
  const same = progressCacheForPage(original, 'A', { page: 1, size: 10 }, 1010);
  expect(same.values.get(b)).toBe('50%');
  expect(progressCacheForPage(same, 'A', { page: 1, size: 10 }, 71000).values.has(b)).toBe(false);
  expect(progressCacheForPage(same, 'B', { page: 1, size: 10 }, 1010).values.has(b)).toBe(false);
  const next = progressCacheForPage(same, 'A', { page: 2, size: 10 }, 1020);
  expect(progressCacheForPage(next, 'A', { page: 1, size: 10 }, 1030).values.has(b)).toBe(false);
});

it('101 组已完成，重交第 101 条导致重复跨页时丢弃整批并从首页重读', async () => {
  const { collectScoringPages, scoringProgress } = await import('@/domain/scoring/peerProgress');
  const rows = Array.from({ length: 101 }, (_, i) => ({ groupId: String(i + 1), totalScore: 0 }));
  const updated = [{ groupId: '101', totalScore: 9 }, ...rows.slice(0, 100)];
  const requests = [];
  const records = await collectScoringPages((page, size = 100) => {
    const ordered = requests.length === 0 ? rows : updated;
    requests.push([page, size]);
    return { list: ordered.slice((page - 1) * size, page * size), page, size, total: 101 };
  });
  expect(records).toEqual(updated);
  expect(requests).toEqual([[1, 100], [2, 100], [1, 101]]);
  expect(scoringProgress(rows.map(row => ({ id: row.groupId })), records).percent).toBe('100%');
});

it('两次都读到重复组时拒绝错误结果，网络或身份错误不自动重试', async () => {
  const { collectScoringPages } = await import('@/domain/scoring/peerProgress');
  let calls = 0;
  await expect(collectScoringPages(() => {
    calls++;
    return { list: [{ groupId: 7 }, { groupId: '7' }], page: 1, total: 2 };
  })).rejects.toThrow('评分记录发生变化');
  expect(calls).toBe(2);
  let failed = 0;
  await expect(collectScoringPages(() => {
    failed++;
    throw new Error('会话已变更');
  })).rejects.toThrow('会话已变更');
  expect(failed).toBe(1);
});
