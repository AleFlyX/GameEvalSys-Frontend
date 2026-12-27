import { describe, expect, it } from 'vitest';
import * as standard from '@/utils/scoringStandard';
import { getRubricDraftFailure, isValidRubricDraft, readRubricTask, rubricDraftCapabilities } from '@/domain/scoring/aiRubricDraft';

const levels = [
  { label: '良好', minScore: 9, maxScore: 12, description: '主要机制完整' },
  { label: '优秀', minScore: 13, maxScore: 15, description: '所有机制完整' },
];

const indicator = {
  id: '9007199254740993',
  name: '玩法',
  description: '',
  minScore: 9,
  maxScore: 15,
};

describe('评分标准分档往返', () => {
  it('同一标准的旧数字项目引用和字符串选项匹配，长 ID 保持原值', () => {
    expect(standard.normalizeScoringId(42)).toBe(standard.normalizeScoringId('42'));
    expect(standard.normalizeScoringId('9007199254740993')).toBe('9007199254740993');
    expect(standard.normalizeScoringId(9007199254740992)).toBeNull();
  });

  it('分类和扁平详情都保留分档及字符串 ID，编辑副本不污染详情', () => {
    const detail = {
      name: '合成标准',
      categories: [{ id: '9007199254740995', name: '设计', indicators: [{ ...indicator, rubricLevels: levels }] }],
    };
    const categories = standard.getCategoriesFromStandard(detail);
    const copied = categories[0].indicators[0];
    expect(copied).toMatchObject({ id: indicator.id, rubricLevels: levels });
    expect(standard.getIndicatorsFromStandard(detail)[0]).toMatchObject({
      id: indicator.id, categoryId: '9007199254740995', rubricLevels: levels,
    });
    expect(standard.buildScoringStandardPayload({ name: detail.name, categories }).categories[0]).toMatchObject({
      id: '9007199254740995', indicators: [{ id: indicator.id, rubricLevels: levels }],
    });
    copied.rubricLevels[0].label = '手改';
    expect(detail.categories[0].indicators[0].rubricLevels[0].label).toBe('良好');

    const legacy = { name: '旧标准', indicators: [{ ...indicator, rubricLevels: levels }] };
    expect(standard.buildScoringStandardPayload(legacy).categories[0].indicators[0]).toMatchObject({
      id: indicator.id, rubricLevels: levels,
    });
  });

  it('严格区分缺失、null 与显式清空，移除临时键', () => {
    const detail = {
      name: '旧标准',
      categories: [{
        name: '设计',
        rowKey: 'temporary-category',
        indicators: [
          indicator,
          { ...indicator, rubricLevels: null, rowKey: 'temporary-indicator' },
          { ...indicator, rubricLevels: [] },
        ],
      }],
    };
    const category = standard.buildScoringStandardPayload(detail).categories[0];
    expect(category).not.toHaveProperty('rowKey');
    expect(category.indicators[0]).not.toHaveProperty('rubricLevels');
    expect(category.indicators[1]).toHaveProperty('rubricLevels', null);
    expect(category.indicators[1]).not.toHaveProperty('rowKey');
    expect(category.indicators[2]).toHaveProperty('rubricLevels', []);
  });

  it('按 D1 展示和定位小数分档，允许 0 至 1 的两个单点档', () => {
    expect(standard.formatRubricInterval(levels, 0)).toBe('9 ≤ 分数 < 13');
    expect(standard.formatRubricInterval(levels, 1)).toBe('13 ≤ 分数 ≤ 15');
    const intervals = levels.map((_, index) => standard.getRubricInterval(levels, index));
    expect([12.5, 12.99, 13, 15].map((score) => intervals.flatMap(({ lower, upper, closed }, index) =>
      score >= lower && (closed ? score <= upper : score < upper) ? [levels[index].label] : [])))
      .toEqual([['良好'], ['良好'], ['优秀'], ['优秀']]);
    const singlePoint = levels.map((level, index) => ({ ...level, minScore: index, maxScore: index }));
    expect(standard.getRubricLevelsError({ minScore: 0, maxScore: 1, rubricLevels: singlePoint })).toBe('');
  });

  it('拒绝缺口、重叠和边界变化，旧标准无分档与手工总分 78 有效', () => {
    expect(standard.getRubricLevelsError({ ...indicator, rubricLevels: [{ ...levels[0], maxScore: 11 }, levels[1]] }))
      .toContain('连续');
    expect(standard.getRubricLevelsError({ ...indicator, rubricLevels: [{ ...levels[0], maxScore: 13 }, levels[1]] }))
      .toContain('连续');
    expect(standard.getRubricLevelsError({ ...indicator, maxScore: 14, rubricLevels: levels })).toContain('覆盖');
    expect(standard.getRubricLevelsError({ ...indicator, maxScore: 78 })).toBe('');
    expect(standard.getStandardTotal({ categories: [{ indicators: [{ ...indicator, maxScore: 78 }] }] })).toBe(78);
  });

  it('AI 范围严格限制为 0 ≤ 最小分 < 满分 ≤ 100，拒绝额外持久化 ID', () => {
    const makeDraft = (bounds) => ({
      name: '合成标准',
      categories: [{ name: '设计', description: '', indicators: [{
        name: '玩法', description: '', minScore: 0, maxScore: 100, rubricLevels: [], ...bounds,
      }] }],
    });
    const options = { totalScore: 100, includeRubricLevels: false };
    expect(isValidRubricDraft(makeDraft({}), options)).toBe(true);
    expect(isValidRubricDraft(makeDraft({ minScore: -1 }), options)).toBe(false);
    expect(isValidRubricDraft(makeDraft({ minScore: 100 }), options)).toBe(false);
    expect(isValidRubricDraft(makeDraft({ maxScore: 101 }), options)).toBe(false);
    expect(isValidRubricDraft(makeDraft({ id: '9007199254740993' }), options)).toBe(false);
    expect(isValidRubricDraft(makeDraft({ rubricLevels: null }), options)).toBe(false);
    expect(isValidRubricDraft(makeDraft({ description: '<script>' }), options)).toBe(false);
  });

  it('旧服务仍使用同步接口和 2000 字简述，仅在服务端明确支持时异步生成', () => {
    expect(rubricDraftCapabilities()).toEqual({ enabled: false, asTask: false, briefMaxChars: 2000 });
    expect(rubricDraftCapabilities({ rubricDraft: true })).toEqual({
      enabled: true, asTask: false, briefMaxChars: 2000,
    });
    expect(rubricDraftCapabilities({ rubricDraft: true, rubricAsync: true, rubricBriefMaxChars: 8000 })).toEqual({
      enabled: true, asTask: true, briefMaxChars: 8000,
    });
    for (const invalid of [19, 8001, 60.5, '6000']) {
      expect(rubricDraftCapabilities({ rubricDraft: 'true', rubricAsync: 'true', rubricBriefMaxChars: invalid }))
        .toEqual({ enabled: false, asTask: false, briefMaxChars: 2000 });
    }
  });

  it('只接收原任务的结果，拒绝不安全或精度丢失的任务编号以及未知状态', () => {
    const taskId = '9007199254740993';
    const pending = { taskId, status: 'PENDING', result: null };
    const ready = { ...pending, status: 'READY', result: { generationId: taskId } };
    expect(readRubricTask(pending)).toEqual(pending);
    expect(readRubricTask(ready)).toEqual(ready);
    expect(readRubricTask(ready, taskId)).toEqual(ready);
    expect(() => readRubricTask(ready, '9007199254740992')).toThrow();
    for (const invalid of [undefined, 123, '', '../escape']) {
      expect(() => readRubricTask({ ...pending, taskId: invalid })).toThrow();
    }
    expect(() => readRubricTask({ ...pending, status: 'UNKNOWN' })).toThrow();
    expect(() => readRubricTask({ ...pending, status: 'READY' })).toThrow();
  });

  it('按契约区分限额、模型超时、输出无效与可安全重试的冲突', () => {
    const responseError = (status, errorCode) => ({ response: { status, data: { data: { errorCode } } } });
    expect(getRubricDraftFailure(responseError(429, 'AI_QUOTA_EXCEEDED'))).toContain('额度');
    expect(getRubricDraftFailure(responseError(503, 'AI_TIMEOUT'))).toContain('超时');
    expect(getRubricDraftFailure({ code: 'ECONNABORTED' })).toContain('超时');
    expect(getRubricDraftFailure(responseError(422, 'AI_OUTPUT_INVALID'))).toContain('输出未通过');
    expect(getRubricDraftFailure(responseError(422, 'AI_OUTPUT_TRUNCATED'))).toContain('截断');
    expect(getRubricDraftFailure({ code: 422, data: { errorCode: 'AI_OUTPUT_TRUNCATED' } })).toContain('分档');
    expect(getRubricDraftFailure({ code: 404 })).toContain('过期');
    expect(getRubricDraftFailure({ code: 409, retryable: true })).toContain('处理中');
    expect(getRubricDraftFailure({ code: 409, retryable: false })).toContain('无法重放');
  });
});
