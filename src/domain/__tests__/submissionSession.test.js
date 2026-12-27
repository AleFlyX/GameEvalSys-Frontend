import { afterEach, beforeEach, expect, it } from 'vitest';
import { ACCESS_TOKEN_KEY, clearSession, startSession, syncSessionFromStorage, trackSessionOwner } from '@/domain/auth/session';
import { nextProjectPage } from '@/domain/submissionGrading';
import { finalizeSubmissionScore, submitSubmissionScore } from '@/api/submission';

const first = { userInfo: { id: '102' }, sid: 'first-session', token: 'initial' };
beforeEach(() => startSession(first));
afterEach(() => clearSession());

it('跨标签同会话轮换时仍能取得项目，切换账户后迟到的结果无效且销毁评分草稿', async () => {
  const drafts = new Map([['1/1', { totalScore: 18 }]]);
  const session = trackSessionOwner(() => drafts.clear());
  try {
    const projects = Promise.resolve().then(() => session.isCurrent());
    localStorage.setItem(ACCESS_TOKEN_KEY, 'rotated-elsewhere');
    syncSessionFromStorage();
    expect(await projects).toBe(true);
    expect(session.isCurrent('rotated-elsewhere')).toBe(true);
    expect(drafts.size).toBe(1);
    const pendingSave = Promise.resolve().then(() => session.isCurrent());
    startSession({ userInfo: { id: '103' }, token: 'next', sid: 'next-session' });
    expect(await pendingSave).toBe(false);
    expect(drafts.size).toBe(0);
    startSession(first);
    expect(session.isCurrent()).toBe(false);
  } finally {
    session.dispose();
  }
});

it('发起评分写入后、请求拦截器读取凭证前切换会话，草稿和最终成绩都不得发出', async () => {
  const session = trackSessionOwner();
  try {
    const pending = [submitSubmissionScore, finalizeSubmissionScore].map(send =>
      send('1', { totalScore: 42 }, session.isCurrent));
    startSession({ ...first, sid: 'relogin', token: 'relogin' });
    for (const request of pending) await expect(request).rejects.toMatchObject({ code: 'SESSION_SUPERSEDED' });
  } finally {
    session.dispose();
  }
});

it('授权项目超过 100、200 或仅有最后一页时按总数继续读取', () => {
  for (const total of [101, 200, 201, 505]) {
    let count = 0;
    for (let page = 1; page <= 8; page++) {
      const query = nextProjectPage(count, total);
      if (!query) break;
      expect(query.page).toBe(page);
      count += Math.min(total - count, query.size);
    }
    expect(count).toBe(total);
    expect(nextProjectPage(count, total)).toBeNull();
  }
});
