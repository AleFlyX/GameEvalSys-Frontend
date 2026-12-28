import { ElMessage } from 'element-plus';
import { AxiosError } from 'axios';
import { createPinia } from 'pinia';
import { createRenderer, getCurrentInstance, ssrContextKey } from 'vue';
import { expect, it, vi } from 'vitest';

import { clearSession, startSession } from '@/domain/auth/session';
import ProjectAdd from '@/pages/admin/project/components/ProjectAdd.vue';
import service from '@/utils/request';

it('响应丢失后用同一个发布标识重试，编辑草稿后使用新的标识', async () => {
  const storage = new Map();
  vi.stubGlobal('localStorage', {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  });
  const previousAdapter = service.defaults.adapter;
  const requests = [];
  service.defaults.adapter = async config => {
    expect(config.url).toBe('/projects/classroom');
    requests.push(JSON.parse(config.data));
    throw new AxiosError('响应丢失', AxiosError.ERR_NETWORK, config);
  };
  const showError = vi.spyOn(ElMessage, 'error').mockImplementation(() => {});
  startSession({ token: 'test-token', sid: 'test-session', userInfo: { id: '12', role: 'admin' } });

  let form;
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} });
  const app = renderer.createApp({
    ...ProjectAdd,
    render() {
      form = getCurrentInstance().setupState;
      return null;
    },
  }, { visible: true });
  app.use(createPinia());
  app.provide(ssrContextKey, {});
  app.mount({});

  try {
    const settings = { name: '第一次课堂', standardId: '9007199254740993' };
    form.formRef = { validate: async () => ({ valid: true, data: settings }) };
    form.submissionConfigRef = { validate: async () => ({ valid: true }) };
    form.classroomFormRef = { validate: () => ({ payload: {
      classroomIds: ['90'], teams: [{ name: '甲组', memberIds: ['80'] }], scoringMode: 'TEACHER',
    } }) };

    await form.handleConfirm();
    expect(form.disableBehavior).toBe(false);
    await form.handleConfirm();
    settings.name = '修改过的课堂';
    await form.handleConfirm();

    expect(requests).toHaveLength(3);
    expect(requests[0].publicationKey).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
    expect(requests[1]).toEqual(requests[0]);
    expect(requests[2].publicationKey).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
    expect(requests[2].publicationKey).not.toBe(requests[0].publicationKey);
    expect(showError).toHaveBeenCalledTimes(3);
  } finally {
    app.unmount();
    clearSession();
    service.defaults.adapter = previousAdapter;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
