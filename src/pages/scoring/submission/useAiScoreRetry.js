import { reactive } from 'vue';
import { submissionApi } from '@/api/submission';
import { canRetryAiScore, isQueuedRetry } from '@/domain/submissionAiScore';

// 同一份作业在列表和详情之间切换时仍共享请求锁，直至页面完成状态同步。
export function useAiScoreRetry(isSessionCurrent) {
  const retrying = reactive(new Set());

  async function retry(id, score, syncStatus) {
    if (!isSessionCurrent() || !canRetryAiScore(score, id) || retrying.has(id)) return;
    retrying.add(id);
    try {
      let queued = null;
      let conflict = false;
      try {
        const { data } = await submissionApi.retrySubmissionAiScore(id, score.runId, isSessionCurrent);
        if (isQueuedRetry(data, id, score.runId)) queued = data;
      } catch (error) {
        conflict = Number(error?.response?.status ?? error?.code) === 409;
      }
      if (isSessionCurrent()) await syncStatus(queued, conflict);
    } finally {
      retrying.delete(id);
    }
  }

  return { retry, retrying };
}
