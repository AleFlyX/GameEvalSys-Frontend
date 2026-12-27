import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AxiosError } from 'axios';
import { ScoringApi } from '@/api/scoring';
import { requestRubricDraft } from '@/pages/admin/scoring-std/composables/rubricDraftTask';
import { clearSession, startSession } from '@/domain/auth/session';
import service, { __resetRequestStateForTests } from '@/utils/request';

const { transport, toast } = vi.hoisted(() => ({ transport: vi.fn(), toast: vi.fn() }));

// Exercise Axios config merging, JSON transformation and the actual shared interceptors.
// The adapter is the external HTTP boundary and supplies only synthetic responses.
vi.mock('axios', async (importActual) => {
  const actual = await importActual();
  const { default: axios } = actual;
  return { ...actual, default: { ...axios, create: (options) => axios.create({ ...options, adapter: transport }) } };
});
vi.mock('@/composables/useMessage', () => ({ useMessage: () => ({ error: toast }) }));
vi.mock('@/utils/ConfirmBox', () => ({ showMsgBox: vi.fn() }));

const path = '/ai/scoring-standards/drafts';
const response = (config, data, status = 200) => ({ config, data, status, headers: {} });

beforeEach(() => {
  transport.mockReset();
  toast.mockReset();
  __resetRequestStateForTests();
  startSession({ token: 'synthetic-access-old', sid: 'synthetic-session' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  clearSession({ resetRoutes: false });
});

it('异步生成和调整各发一次带键 POST，轮询只按字符串编号 GET，取消后不再发送', async () => {
  const requests = [];
  let controller;
  const interceptor = service.interceptors.request.use((config) => {
    requests.push([config.method, config.url, config.headers.get('Idempotency-Key')]);
    controller.abort();
    return config;
  });
  try {
    for (const kind of ['generate', 'revise']) {
      controller = new AbortController();
      const request = { kind, params: {}, key: 'draft-' + kind, signal: controller.signal };
      await expect(requestRubricDraft(request, true)).rejects.toMatchObject({ name: 'AbortError' });
    }
    controller = new AbortController();
    await expect(ScoringApi.getRubricDraftTask('9007199254740993', controller.signal))
      .rejects.toMatchObject({ code: 'ERR_CANCELED' });
  } finally {
    service.interceptors.request.eject(interceptor);
  }
  expect(requests).toEqual([
    ['post', path + '/async', 'draft-generate'],
    ['post', path + '/revise/async', 'draft-revise'],
    ['get', path + '/tasks/9007199254740993', undefined],
  ]);
  expect(transport).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});

it('401 刷新重放保留原请求体、幂等键和超时，下一次调整使用独立键', async () => {
  const sent = [];
  transport.mockImplementation(async (config) => {
    sent.push({
      url: config.url,
      authorization: config.headers.get('Authorization'),
      key: config.headers.get('Idempotency-Key'),
      requestId: config.headers.get('X-Request-Id'),
      timeout: config.timeout,
      body: config.data,
    });
    if (sent.length === 1) {
      throw new AxiosError('401', 'ERR_BAD_REQUEST', config, undefined, response(config, { code: 401 }, 401));
    }
    if (config.url === '/auth/refresh') {
      return response(config, { code: 200, data: { token: 'synthetic-access-new' } });
    }
    return response(config, { code: 200, data: {} });
  });

  const options = { totalScore: 80, includeRubricLevels: false };
  const generate = { ...options, brief: '合成课程设计将考核玩法实现、美术设计、工程质量与团队协作' };
  await ScoringApi.generateRubricDraft(generate);
  await ScoringApi.reviseRubricDraft({ ...options, draft: {}, instruction: '调整合成说明' });
  await ScoringApi.getAiCapabilities();
  expect(sent.map(({ url }) => url)).toEqual([path, '/auth/refresh', path, `${path}/revise`, '/ai/capabilities']);
  expect(sent[0]).toMatchObject({ authorization: 'Bearer synthetic-access-old', timeout: 35000 });
  expect(sent[2]).toMatchObject({ authorization: 'Bearer synthetic-access-new', timeout: 35000, key: sent[0].key });
  expect(JSON.parse(sent[2].body)).toEqual(generate);
  expect(sent[0].key).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
  expect(sent[0].requestId).not.toBe(sent[0].key);
  expect(sent[3].key).not.toBe(sent[2].key);
  expect(sent[3].timeout).toBe(35000);
  expect(sent[4].timeout).toBe(10000);
  expect(service.defaults.timeout).toBe(10000);
  expect(toast).not.toHaveBeenCalled();
});

it('草稿错误交给面板，日志不记录服务端消息，原请求保持错误提示', async () => {
  const marker = 'synthetic-prompt-that-must-not-be-logged';
  transport.mockImplementation(async (config) => {
    const data = { code: 422, message: marker, data: { errorCode: 'AI_OUTPUT_INVALID' } };
    throw new AxiosError('422', 'ERR_BAD_REQUEST', config, undefined, response(config, data, 422));
  });

  await expect(ScoringApi.generateRubricDraft({})).rejects.toMatchObject({
    response: { status: 422, data: { data: { errorCode: 'AI_OUTPUT_INVALID' } } },
  });
  expect(toast).not.toHaveBeenCalled();
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining(path), expect.objectContaining({ status: 422 }));
  expect(JSON.stringify(console.error.mock.calls)).not.toContain(marker);

  await expect(ScoringApi.getScoringStandardsDetails('9007199254740993')).rejects.toBeInstanceOf(AxiosError);
  expect(toast).toHaveBeenCalledTimes(1);
});
