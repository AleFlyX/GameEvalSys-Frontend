import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import ElementPlus, { ID_INJECTION_KEY, ZINDEX_INJECTION_KEY } from 'element-plus';
import { expect, it } from 'vitest';
import AiScoreReference from '@/pages/scoring/submission/components/AiScoreReference.vue';

async function render(component, props) {
  const app = createSSRApp(component, props).use(ElementPlus);
  app.provide(ID_INJECTION_KEY, { prefix: 0, current: 0 });
  app.provide(ZINDEX_INJECTION_KEY, { current: 0 });
  return renderToString(app);
}

const item = { dimensionId: '9007199254740993', categoryId: '1', categoryName: '课程目标一', dimensionName: '报告',
  description: '解释模块之间的关系', score: 3.25, maxScore: 5, comment: '有说明', aiEvidence: '报告第三章',
  rubricLevels: [{ label: '合格', minScore: 3, maxScore: 4, description: '说明了主要模块' }] };

it('评分标准分类、小计、同名指标、档位和依据在实际详情中可读', async () => {
  const score = { status: 'READY', totalScore: 5.25, maxScore: 15, comment: '项目总评',
    dimensionScores: [item, { ...item, dimensionId: '2', score: 2 },
      { ...item, dimensionId: '3', score: 0, categoryId: '2', categoryName: '课程目标二' }] };
  const html = await render(AiScoreReference, { score });
  for (const label of ['课程目标一', '课程目标二', '5.25 / 10', '0 / 5', '解释模块之间的关系', '合格', '说明了主要模块', '报告第三章']) {
    expect(html).toContain(label);
  }
  expect(html.indexOf('课程目标一')).toBeLessThan(html.indexOf('解释模块之间的关系'));
});

it.each([['QUEUED', '排队中'], ['GENERATING', '生成中'], ['FAILED', '生成失败'], ['EMPTY', '暂无']])(
  '%s 直接显示状态且不渲染依据', async (status, label) => {
    const html = await render(AiScoreReference, { score: { status } });
    expect(html).toContain(label);
    expect(html).not.toContain('报告第三章');
  }
);

it('列表仅显示 AI 总评和分数，教师查看详情后才渲染依据', async () => {
  const { default: Table } = await import('@/pages/scoring/submission/components/GradingTable.vue');
  const row = { id: '11', userName: '学员甲', projectName: '实训', status: 'pending', aiSummary: {
    status: 'READY', totalScore: 0, maxScore: 100, comment: '总评摘要', dimensionScores: [item] } };
  const html = await render(Table, { list: [row, { id: '12', status: 'scored', finalScore: 0 }] });
  expect(html).toContain('<table');
  for (const text of ['总评摘要', '查看详情', '学员甲', '已评分']) expect(html).toContain(text);
  expect(html).toMatch(/<strong[^>]*>0<\/strong>\s*\/ 100/);
  expect(html).not.toContain('报告第三章');
});

it('无参考分时可手工打分，已确认的零分不变且不再提供暂存', async () => {
  const { default: Panel } = await import('@/pages/scoring/submission/components/ScorePanel.vue');
  const props = { maxScore: 100, record: { status: 'pending' }, form: { dimensionScores: [], totalScore: undefined } };
  const pending = await render(Panel, props);
  expect(pending).toContain('暂存');
  expect(pending).toContain('请输入 0 到 100');
  const final = await render(Panel, { ...props, record: { status: 'scored', finalScore: 0 },
    form: { ...props.form, totalScore: 0 } });
  expect(final).toContain('已确认 0 分');
  expect(final).not.toContain('暂存');
  expect(final).not.toContain('请输入');
});
