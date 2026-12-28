import { describe, expect, it } from 'vitest';
import { normalizeSubmissionScore, submissionApi } from '@/api/submission';
import service from '@/utils/request';

import {
  aiScoreErrorMessage,
  aiScoreStatusTag,
  canRetryAiScore,
  hasPendingAiScore,
  isAiScorePending,
  isQueuedRetry,
  resolveAiScoreState,
} from '@/domain/submissionAiScore';

describe('submission AI score state', () => {
  it('distinguishes empty, queued, generating, ready and failed states', () => {
    expect(resolveAiScoreState(null)).toBe('EMPTY');
    expect(resolveAiScoreState({})).toBe('EMPTY');
    expect(resolveAiScoreState({ status: 'QUEUED' })).toBe('QUEUED');
    expect(resolveAiScoreState({ status: 'generating' })).toBe('GENERATING');
    expect(resolveAiScoreState({ status: 'READY', totalScore: 80 })).toBe('READY');
    expect(resolveAiScoreState({ status: 'FAILED', errorCode: 'AI_TIMEOUT' })).toBe('FAILED');
  });

  it('recognizes ready results without status for compatibility', () => {
    expect(resolveAiScoreState({ totalScore: 80 })).toBe('READY');
    expect(resolveAiScoreState({ totalScore: 0 })).toBe('READY');
  });

  it('polls only queued or generating tasks', () => {
    expect(isAiScorePending({ status: 'QUEUED' })).toBe(true);
    expect(isAiScorePending({ status: 'GENERATING' })).toBe(true);
    expect(isAiScorePending({ status: 'READY' })).toBe(false);
    expect(isAiScorePending({ status: 'FAILED' })).toBe(false);
    expect(hasPendingAiScore([{ status: 'READY' }, { status: 'QUEUED' }])).toBe(true);
    expect(hasPendingAiScore([{ status: 'READY' }])).toBe(false);
    expect(hasPendingAiScore(null)).toBe(false);
  });

  it('maps backend error codes to safe messages without exposing internals', () => {
    expect(aiScoreErrorMessage('AI_SOURCE_UNAVAILABLE')).toContain('无法读取上传文件');
    expect(aiScoreErrorMessage('AI_SOURCE_UNSUPPORTED')).toContain('不支持');
    expect(aiScoreErrorMessage('AI_OUTPUT_TRUNCATED')).toContain('截断');
    expect(aiScoreErrorMessage('SOMETHING_INTERNAL')).toBe('AI 评分暂不可用，请使用人工评分。');
    expect(aiScoreStatusTag({ status: 'GENERATING' })).toEqual({ type: 'warning', label: '生成中' });
    expect(aiScoreStatusTag({ status: 'FAILED' })).toEqual({ type: 'danger', label: '生成失败' });
  });
});

describe('教师重试 AI 评分', () => {
  const submissionId = '9007199254740992';
  const runId = '9007199254740993';
  const failed = { submissionId, runId, status: 'FAILED', retryable: true, errorCode: 'AI_SOURCE_LIMIT' };

  it('保留任务编号并允许重试历史超限任务', () => {
    const score = normalizeSubmissionScore(failed);
    expect(score.runId).toBe(runId);
    expect(canRetryAiScore(score)).toBe(true);
    expect(aiScoreErrorMessage(score.errorCode, canRetryAiScore(score))).toContain('重试');
    expect(aiScoreErrorMessage(score.errorCode, false)).not.toContain('重试');
  });

  it('列表摘要使用所在行的字符串编号，不能跨作业重试', () => {
    const summary = { ...failed, submissionId: undefined };
    expect(canRetryAiScore(summary, submissionId)).toBe(true);
    expect(canRetryAiScore(summary, 42)).toBe(false);
    expect(canRetryAiScore(failed, '42')).toBe(false);
  });

  it.each([
    { status: 'READY' }, { status: 'QUEUED' }, { status: 'GENERATING' }, { status: '' },
    { retryable: 'true' }, { retryable: 'false' }, { retryable: false }, { retryable: undefined },
    { errorCode: 'AI_USAGE_UNKNOWN' }, { errorCode: 'AI_ACCESS_REVOKED' },
    { runId: null }, { runId: 42 }, { runId: '0' }, { runId: '0042' }, { runId: '12.3' },
    { runId: '9223372036854775808' },
  ])('列表摘要和详情均拒绝不可重试的状态 %j', (override) => {
    const score = { ...failed, ...override };
    expect(canRetryAiScore(score)).toBe(false);
    expect(canRetryAiScore(normalizeSubmissionScore(score))).toBe(false);
  });

  it('只接受同一份作业的新排队任务', () => {
    const queued = { submissionId, status: 'QUEUED', runId: '9007199254740994' };
    expect(isQueuedRetry(queued, submissionId, runId)).toBe(true);
    expect(isQueuedRetry({ ...queued, submissionId: '9007199254740993' }, submissionId, runId)).toBe(false);
    expect(isQueuedRetry({ ...queued, runId }, submissionId, runId)).toBe(false);
    expect(isQueuedRetry({ ...queued, status: 'FAILED' }, submissionId, runId)).toBe(false);
    expect(isQueuedRetry(null, submissionId, runId)).toBe(false);
  });

  it('重试请求使用原始字符串编号，登录身份已切换时在发送前终止', async () => {
    let request;
    const observer = service.interceptors.request.use(config => {
      request = config;
      config.signal = AbortSignal.abort();
      return config;
    });
    try {
      await expect(submissionApi.retrySubmissionAiScore(submissionId, runId, () => false))
        .rejects.toMatchObject({ code: 'SESSION_SUPERSEDED' });
      expect(request).toMatchObject({
        method: 'post', url: `/submissions/${submissionId}/ai-score/retry`, data: { runId },
      });
    } finally {
      service.interceptors.request.eject(observer);
    }
  });

  it('连续点击只发一次请求，失败后解锁并通知页面刷新，切换会话后忽略返回', async () => {
    const { useAiScoreRetry } = await import('@/pages/scoring/submission/useAiScoreRetry');
    let active = true;
    const { retry, retrying } = useAiScoreRetry(() => active);
    const results = [];
    const run = () => retry(submissionId, failed, result => results.push(result));
    let requests = 0;
    const observer = service.interceptors.request.use(config => {
      requests++;
      config.signal = AbortSignal.abort();
      return config;
    });
    try {
      const first = run();
      expect(retrying.has(submissionId)).toBe(true);
      await Promise.all([first, run()]);
      expect(requests).toBe(1);
      expect(results).toEqual([null]);
      expect(retrying.size).toBe(0);
      const next = run();
      active = false;
      await next;
      expect(requests).toBe(2);
      expect(results).toEqual([null]);
      expect(retrying.size).toBe(0);
    } finally {
      service.interceptors.request.eject(observer);
    }
  });
});
