import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, disposePinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

import { ACCESS_TOKEN_KEY, clearSession, startSession, updateSession, syncSessionFromStorage } from '@/domain/auth/session';
import { useSubmissionUploadStore, uploadPercent } from '@/stores/modules/submissionUploadStore';

const id = '9007199254740993';
const project = { id, allowSubmission: true, submissionPptMode: 'OPTIONAL' };
const file = new File(['abcdefghij'], 'project.zip');
const account = { token: 'student-session', sid: 'session-a', userInfo: { id: '42' } };

describe('学生上传草稿', () => {
  let pinia;
  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    startSession(account);
  });

  afterEach(() => {
    clearSession();
    disposePinia(pinia);
    vi.useRealTimers();
  });

  it('页面卸载后继续上传，返回仍是原项目、描述、文件和进度', () => {
    const page = effectScope();
    const first = page.run(() => useSubmissionUploadStore());
    first.select(id);
    first.draft.description = '开发报告';
    const task = first.begin('project', file);
    page.stop();
    task.loaded = 7;
    updateSession({ token: 'rotated-session' });
    const next = useSubmissionUploadStore();
    expect(next.draft.projectId).toBe(id);
    expect(next.draft.description).toBe('开发报告');
    expect(next.draft.project.file).toBe(file);
    expect(next.draft.project.signal.aborted).toBe(false);
    expect(uploadPercent(next.draft.project)).toBe(70);
    task.loaded = file.size;
    expect(uploadPercent(task)).toBe(99);
    next.complete(task, { receipt: 'project-receipt' });
    expect(uploadPercent(task)).toBe(100);
    expect(useSubmissionUploadStore().draft.project.uploaded.receipt).toBe('project-receipt');
  });

  it('同一会话在另一个标签页刷新令牌，保留当前文件', () => {
    const store = useSubmissionUploadStore();
    store.select(id);
    const task = store.begin('project', file);
    localStorage.setItem(ACCESS_TOKEN_KEY, 'rotated-elsewhere');
    syncSessionFromStorage();
    expect(task.signal.aborted).toBe(false);
    task.ensureCurrent();
    expect(store.draft.project).toBe(task);
  });

  it('切项目不会互相覆盖，旧任务的迟到结果不能取代重新选中的文件', async () => {
    const store = useSubmissionUploadStore();
    store.select(id);
    const first = store.begin('project', file);
    const late = file.arrayBuffer().then(() => store.complete(first, { receipt: 'old' }));
    store.select('2');
    const other = store.begin('project', file);
    store.select(id);
    expect(store.draft.project).toBe(first);
    const second = store.begin('project', new File(['new'], 'new.zip'));
    await late;
    expect(first.signal.aborted).toBe(true);
    expect(store.draft.project).toBe(second);
    expect(second.uploaded).toBeNull();
    store.remove('project');
    expect(second.signal.aborted).toBe(true);
    expect(store.draft.project.state).toBe('idle');
    store.select('2');
    expect(store.draft.project).toBe(other);
  });

  it('只取消已撤销的项目及不再收取的附件', () => {
    const store = useSubmissionUploadStore();
    store.select('2');
    const other = store.begin('project', file);
    store.select(id);
    const main = store.begin('project', file);
    const slides = store.begin('ppt', file);
    store.reconcile([{ ...project, submissionPptMode: 'DISABLED' }]);
    expect(other.signal.aborted).toBe(true);
    expect(slides.signal.aborted).toBe(true);
    expect(main.signal.aborted).toBe(false);
    expect(store.draft.ppt.file).toBeNull();
  });

  it.each([
    ['退出登录', () => clearSession()],
    ['重新登录同一账号', () => startSession(account)],
    ['账号切换', () => updateSession({ userInfo: { id: '43' } })],
  ])('%s 清理所有草稿，并取消待完成的上传', (_, end) => {
    const store = useSubmissionUploadStore();
    store.select(id);
    const task = store.begin('project', file);
    store.select('2');
    store.draft.description = '草稿';
    end();
    expect(task.signal.aborted).toBe(true);
    expect(store.draft.description).toBe('');
    expect(store.draft.projectId).toBe('');
    store.select(id);
    expect(store.draft.project.file).toBeNull();
  });

  it('回执到期时不再允许提交，保留原文件以便重试', () => {
    vi.useFakeTimers();
    const store = useSubmissionUploadStore();
    store.select(id);
    const task = store.begin('project', file);
    const expires = new Date(Date.now() + 5000);
    store.complete(task, { receipt: 'temporary', receiptExpiresAt: expires.toISOString() });
    expect(task.state).toBe('done');
    vi.advanceTimersByTime(5001);
    expect(task.state).toBe('error');
    expect(task.uploaded).toBeNull();
    expect(task.error).toContain('过期');
    expect(task.file).toBe(file);
  });
});
