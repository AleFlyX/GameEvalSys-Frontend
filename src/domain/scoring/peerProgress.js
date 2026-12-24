import { normalizeScoringId } from '@/utils/scoringStandard';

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
  const records = [];
  let total;
  for (let page = 1; ; page += 1) {
    const data = await readPage(page);
    if (!Array.isArray(data?.list) || (data.page != null && Number(data.page) !== page)) {
      throw new Error('评分记录分页无效，请刷新重试');
    }
    const count = Number(data.total ?? data.list.length);
    if (total == null) total = count;
    if (!Number.isSafeInteger(total) || total < 0 || count !== total ||
        (!data.list.length && records.length < total) || records.length + data.list.length > total) {
      throw new Error('评分记录发生变化，请刷新重试');
    }
    records.push(...data.list);
    if (records.length === total) return records;
  }
}

// 只合并紧邻的同页请求。换页、切换身份或超时后，旧请求只能写入旧 Map。
export function progressCacheForPage(previous, identity, { page, size }, now = Date.now()) {
  if (previous && previous.identity === identity && previous.page === page &&
      previous.size === size && now < previous.expiresAt) return previous;
  return { identity, page, size, values: new Map(), expiresAt: now + 1000 };
}
