import { describe, expect, it } from 'vitest';

import {
  aiScoreErrorMessage,
  aiScoreStatusTag,
  hasPendingAiScore,
  isAiScorePending,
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
