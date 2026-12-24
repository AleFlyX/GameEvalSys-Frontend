import { getProjectScoringRecds } from '@/api/scoring';
import { assertSameCacheIdentity } from '@/domain/cache/userCacheScope';
import { collectScoringPages } from '@/domain/scoring/peerProgress';

export function loadScoringRecords(projectId, identity) {
  return collectScoringPages(async (page, size) => {
    const response = await getProjectScoringRecds(projectId, { page, size });
    assertSameCacheIdentity(identity, '会话已变更，忽略过期的评分记录响应');
    return response.data;
  });
}
