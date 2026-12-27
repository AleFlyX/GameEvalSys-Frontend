import { describe, expect, it } from 'vitest';
import { createSSRApp, reactive } from 'vue';
import { renderToString } from 'vue/server-renderer';
import ElementPlus, { ID_INJECTION_KEY, ZINDEX_INJECTION_KEY } from 'element-plus';
import { buildSubmissionConfigPayload, normalizeProjectSubmissionConfig } from '@/utils/submission';
import SubmissionConfigForm from '@/pages/admin/project/edit/components/SubmissionConfigForm.vue';

describe('项目作业配置', () => {
  it.each([undefined, null, '', 'unknown'])('旧项目或无效模式 %s 默认必交答辩材料', (submissionPptMode) => {
    const project = { submissionPptMode };
    expect(normalizeProjectSubmissionConfig(project).submissionPptMode).toBe('REQUIRED');
    expect(buildSubmissionConfigPayload(project).submissionPptMode).toBe('REQUIRED');
  });

  it.each(['REQUIRED', 'OPTIONAL', 'DISABLED'])('答辩模式 %s 独立于作业是否必填', (mode) => {
    for (const submissionRequired of [true, false]) {
      const config = normalizeProjectSubmissionConfig({
        allow_submission: true,
        submission_required: submissionRequired,
        submission_ppt_mode: mode,
        submission_file_types: 'zip',
        submission_ppt_types: 'pptx,pdf',
      });
      const payload = buildSubmissionConfigPayload(config);
      expect(payload).toMatchObject({
        allowSubmission: true,
        submissionRequired,
        submissionPptMode: mode,
        submissionFileTypes: 'zip',
        submissionPptTypes: 'pptx,pdf',
      });
      expect(normalizeProjectSubmissionConfig(payload).submissionPptMode).toBe(mode);
    }
  });

  it('不收取时隐藏的无效类型和大小不阻塞保存', () => {
    const payload = buildSubmissionConfigPayload({
      allowSubmission: true, submissionPptMode: 'DISABLED', submissionPptTypes: [], submissionPptMaxSize: 0,
    });
    expect(payload.submissionPptTypes).toBe('ppt,pptx,pdf');
    expect(payload.submissionPptMaxSize).toBe(100 * 1024 * 1024);
  });

  it.each(['REQUIRED', 'OPTIONAL', 'DISABLED'])('表单按 %s 决定是否展示答辩格式和大小', async (submissionPptMode) => {
    const data = reactive(normalizeProjectSubmissionConfig({ allowSubmission: true, submissionPptMode }));
    const app = createSSRApp(SubmissionConfigForm, { data }).use(ElementPlus);
    app.provide(ID_INJECTION_KEY, { prefix: 0, current: 0 });
    app.provide(ZINDEX_INJECTION_KEY, { current: 0 });
    const html = await renderToString(app);
    expect(html).toContain('答辩材料');
    expect(html).toContain('必交');
    expect(html).toContain('选交');
    expect(html).toContain('不收取');
    expect(html).toContain('项目文件类型');
    expect(html.includes('答辩文件类型')).toBe(submissionPptMode !== 'DISABLED');
    expect(html.includes('答辩文件上限')).toBe(submissionPptMode !== 'DISABLED');
  });
});
