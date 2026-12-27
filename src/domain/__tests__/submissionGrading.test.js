import { describe, expect, it } from 'vitest';
import { groupDimensions, gradePayload, scoreText } from '@/domain/submissionGrading';
import { normalizeSubmissionRecord } from '@/api/submission';

const entry = (id, group, points) => ({
  dimensionId: id, categoryId: group, categoryName: '课程目标', categoryDescription: '评审范围',
  dimensionName: '报告', description: '说明实现方式', minScore: 0, score: points, maxScore: 5,
  rubricLevels: [{ label: '良好', minScore: 3, maxScore: 4, description: '能说明主要流程' }],
  aiEvidence: '报告第 2 章', comment: '有记录',
});

describe('教师评分表与分类详情', () => {
  it('同名分类按字符串 ID 分开，保持标准顺序，同名指标也不合并', () => {
    const a = entry('101', '9007199254740992', 0.1);
    const b = entry('102', '9007199254740993', 0);
    const c = entry('103', a.categoryId, 0.2);
    const groups = groupDimensions([a, b, c]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ name: '课程目标', description: '评审范围', score: 0.3, maxScore: 10, items: [a, c] });
    expect(groups[1].score).toBe(0);
    expect(scoreText(0)).toBe('0');
    expect(scoreText(null)).toBe('—');
  });
  it('无分类的历史记录保留在未分组，旧数据只提供名称时按名称分组', () => {
    const item = { dimensionName: '部署', score: 3, maxScore: 4 };
    expect(groupDimensions([item, { ...item, categoryName: '发布' }]).map(g => g.name)).toEqual(['未分组', '发布']);
    expect(groupDimensions(null)).toEqual([]);
  });
  it('保留摘要中的零分、短评和生成状态，兼容没有任务的记录', () => {
    const aiSummary = { status: 'READY', totalScore: 0, comment: '尚未完成' };
    expect(normalizeSubmissionRecord({ aiSummary }).aiSummary).toMatchObject(aiSummary);
    expect(normalizeSubmissionRecord().aiSummary).toBeNull();
  });
  it('交给评分接口的指标剔除分类和档位，仅保留可保存字段，未采纳时不带指标', () => {
    const item = entry('9007199254740993', '3', 2.25);
    const value = gradePayload({ totalScore: 2.25, comment: '确认', dimensionScores: [item] });
    expect(value.dimensionScores[0]).toEqual({ dimensionId: item.dimensionId, dimensionName: '报告',
      score: 2.25, minScore: 0, maxScore: 5, comment: '有记录', aiEvidence: '报告第 2 章' });
    expect(gradePayload({ totalScore: 0, comment: '' }).dimensionScores).toEqual([]);
  });
});
