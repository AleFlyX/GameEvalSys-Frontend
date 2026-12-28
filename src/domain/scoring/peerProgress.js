import { normalizeScoringId } from '@/utils/scoringStandard';

export function isOpenForScoring(project) {
  return project?.status === 'ongoing' && project.isEnabled !== false;
}

// /groups 已按当前项目和评分人过滤。成员与仅评审者使用同一套计算。
export function scoringProgress(groups, records) {
  const targets = new Set(groups.map(group => normalizeScoringId(group.id)).filter(Boolean));
  const scored = new Set();
  for (const record of records) {
    const id = normalizeScoringId(record.groupId);
    if (targets.has(id)) scored.add(id);
  }
  const pending = targets.size - scored.size;
  const rounded = targets.size ? Math.round(scored.size * 100 / targets.size) : 0;
  return { scored, pending, percent: (pending ? Math.min(rounded, 99) : rounded) + '%' };
}

export async function collectScoringPages(readPage) {
  // 每人每组只有一条记录。跨页重交可能改变更新时间排序，但不改变 total。
  let size = 100;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const records = [];
    const seen = new Set();
    let total;
    for (let page = 1; ; page += 1) {
      const data = await readPage(page, size);
      if (!Array.isArray(data?.list) || (data.page != null && Number(data.page) !== page)) {
        throw new Error('评分记录分页无效，请刷新重试');
      }
      const count = Number(data.total ?? data.list.length);
      if (!Number.isSafeInteger(count) || count < 0) throw new Error('评分记录总数无效');
      total ??= count;
      if (count !== total || (!data.list.length && records.length < total) ||
          records.length + data.list.length > total) break;
      for (const record of data.list) {
        const id = normalizeScoringId(record?.groupId);
        if (!id) throw new Error('评分记录小组无效');
        seen.add(id);
        records.push(record);
      }
      if (seen.size !== records.length) break;
      if (records.length === total) return records;
    }
    // 丢弃整批后从第一页重取一次。限制重读页大小，避免异常总数导致无界请求。
    size = Math.min(500, Math.max(100, total));
  }
  throw new Error('评分记录发生变化，请刷新重试');
}

// 只合并紧邻的同页请求。换页、切换身份或超时后，旧请求只能写入旧 Map。
export function progressCacheForPage(previous, identity, { page, size }, now = Date.now()) {
  if (previous && previous.identity === identity && previous.page === page &&
      previous.size === size && now < previous.expiresAt) return previous;
  return { identity, page, size, values: new Map(), expiresAt: now + 1000 };
}
