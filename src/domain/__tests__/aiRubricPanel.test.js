import { setImmediate } from 'node:timers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRenderer, defineComponent, h, nextTick, reactive, ref } from 'vue';
import { createPinia } from 'pinia';
import { AxiosError } from 'axios';
import ScoringStdForm from '@/pages/admin/scoring-std/components/ScoringStdForm.vue';
import { createRubricDraftWait } from '@/pages/admin/scoring-std/composables/rubricDraftTask';
import ScoringStdOperation from '@/pages/admin/scoring-std/components/ScoringStdOperation.vue';
import { ACCESS_TOKEN_KEY, USER_INFO_KEY, clearSession, startSession, syncSessionFromStorage } from '@/domain/auth/session';
import service from '@/utils/request';

const { confirm, messageError, messageSuccess } = vi.hoisted(() => ({
  confirm: vi.fn(), messageError: vi.fn(), messageSuccess: vi.fn(),
}));
vi.mock('element-plus', () => ({
  ElMessageBox: { confirm }, ElMessage: { error: messageError, success: messageSuccess },
}));
vi.mock('@/utils/ConfirmBox', () => ({ showMsgBox: vi.fn() }));
vi.mock('@/components/common/modal/BaseFormModal.vue', () => ({
  default: {
    props: ['visible'],
    setup: (props, { slots }) => () => props.visible
      ? h('section', [slots.title(), slots.form(), slots.operations()])
      : null,
  },
}));

function makeNode(tag, value = '') {
  return { tag, value, children: [], props: {}, parent: null };
}

const renderer = createRenderer({
  createElement: (tag) => makeNode(tag),
  createText: (value) => makeNode('text', value),
  createComment: (value) => makeNode('comment', value),
  insert(node, parent, anchor) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1);
    const index = anchor ? parent.children.indexOf(anchor) : parent.children.length;
    parent.children.splice(index, 0, node);
    node.parent = parent;
  },
  remove(node) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1);
    node.parent = null;
  },
  setText: (node, text) => { node.value = text; },
  setElementText: (node, text) => { node.value = text; node.children = []; },
  patchProp: (node, key, previous, next) => { node.props[key] = next; },
  parentNode: (node) => node.parent,
  nextSibling: (node) => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
});

const text = (node) => node.tag === 'comment' || node.props['aria-hidden'] === 'true'
  ? '' : node.value + node.children.map(text).join('');
const findAll = (node, predicate) => [node, ...node.children.flatMap((child) => findAll(child, predicate))]
  .filter(predicate);
const settle = async () => {
  await new Promise((resolve) => setImmediate(resolve));
  await nextTick();
};

function draft(name = '合成草稿') {
  return {
    generationId: '9007199254740993',
    validation: { totalMaxScore: 80, indicatorCount: 1, rubricLevelsValid: true, warnings: [] },
    draft: {
      name,
      categories: [{
        name: '设计',
        description: '',
        indicators: [{
          name: '玩法', description: '', minScore: 0, maxScore: 80,
          rubricLevels: [
            { label: '基础', minScore: 0, maxScore: 12, description: '覆盖核心玩法' },
            { label: '进阶', minScore: 13, maxScore: 80, description: '玩法表现完整' },
          ],
        }],
      }],
    },
  };
}

let app;
function mountView(render) {
  const root = makeNode('root');
  app = renderer.createApp(defineComponent({ setup: () => render }));
  app.use(createPinia());
  for (const name of ['el-form', 'el-form-item', 'el-input', 'el-input-number', 'el-switch', 'el-button', 'el-icon', 'MyBtn']) {
    app.component(name, { setup: (_, { slots }) => () => h(name, slots.default?.()) });
  }
  app.mount(root);

  const click = (label) => {
    const button = findAll(root, (node) => ['el-button', 'button', 'MyBtn'].includes(node.tag) && text(node).trim() === label)[0];
    expect(button, `按钮「${label}」应可见`).toBeDefined();
    return button.props.onClick();
  };
  const input = (placeholder, value) => findAll(root, (node) => node.props.placeholder === placeholder)[0].props['onUpdate:modelValue'](value);
  const value = (placeholder) => findAll(root, (node) => node.props.placeholder === placeholder)[0].props.modelValue;
  const setMaximum = (from, to) => findAll(root, (node) => node.tag === 'el-input-number' && node.props.modelValue === from).at(-1).props['onUpdate:modelValue'](to);
  return { root, click, input, value, setMaximum };
}

function mount(initial = {}) {
  const state = reactive({ visible: true, generation: 1, addMode: true, aiEnabled: true, initData: {}, ...initial });
  const form = ref(null);
  const requests = [];
  const view = mountView(() => {
    const generation = state.generation;
    return state.visible ? h(ScoringStdForm, {
      key: generation,
      ref: form,
      initData: state.initData,
      addMode: state.addMode,
      aiEnabled: state.aiEnabled,
      briefMaxChars: state.briefMaxChars,
      editable: true,
      isCurrent: () => state.visible && state.generation === generation,
      onRequestDraft: (event) => requests.push(event),
    }) : null;
  });
  return { ...view, state, form, requests };
}

function mountOperation(initial = {}) {
  const state = reactive({ visible: true, addMode: true, ...initial });
  const refresh = vi.fn();
  const view = mountView(() => h(ScoringStdOperation, {
    ...state,
    'onUpdate:visible': (visible) => { state.visible = visible; },
    onRefresh: refresh,
  }));
  return { ...view, state, refresh };
}

async function enterManualStandard(view) {
  view.input('打分标准名称', '手工创建');
  view.click('+ 添加分类');
  await nextTick();
  view.input('如：项目质量、展示表现等', '合成分类');
  view.click('+ 添加指标');
  await nextTick();
  view.input('如：创新性、完整性等', '合成指标');
  view.setMaximum(100, 78);
  await nextTick();
}

async function beginGeneration(view) {
  view.click('AI 生成评分标准');
  await nextTick();
  view.input('描述课程目标、项目类型和重点考核内容', '合成课程设计将考核玩法实现、美术设计、工程质量与团队协作');
  view.input('草稿总分', 80);
  await nextTick();
  view.click('生成草稿');
  await settle();
}

beforeEach(() => {
  confirm.mockReset();
  messageError.mockReset();
  messageSuccess.mockReset();
});

afterEach(() => {
  app?.unmount();
  app = undefined;
});

describe('草稿异步等待', () => {
  afterEach(() => vi.useRealTimers());

  it('每次查询后等 1.5 秒，停止等待同时终止查询和定时器', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const wait = createRubricDraftWait(controller.signal);
    const first = wait.pause();
    await vi.advanceTimersByTimeAsync(1500);
    await expect(first).resolves.toBeUndefined();
    const second = wait.pause();
    controller.abort();
    await expect(second).rejects.toMatchObject({ name: 'AbortError' });
    expect(wait.signal.aborted).toBe(true);
    wait.finish();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('等待总时长不超过 115 秒，完成后不再接收取消事件', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const wait = createRubricDraftWait(controller.signal);
    vi.advanceTimersByTime(114999);
    expect(wait.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(wait.signal.aborted).toBe(true);
    await expect(wait.pause()).rejects.toMatchObject({ code: 'ECONNABORTED' });
    wait.finish();

    const completed = createRubricDraftWait(controller.signal);
    completed.finish();
    controller.abort();
    expect(completed.signal.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('评分标准草稿面板', () => {
  it.each([[undefined, 2000], [76, 76], [8000, 8000]])(
    '简述上限 %s 按字符计数，粘贴超长内容时保留原文，缩短后只发起一次生成',
    async (briefMaxChars, limit) => {
      const view = mount({ briefMaxChars });
      const field = '描述课程目标、项目类型和重点考核内容';
      const brief = '课'.repeat(limit - 1) + '📚';
      view.click('AI 生成评分标准');
      await nextTick();
      view.input(field, brief + '长');
      await nextTick();
      expect(text(view.root)).toContain('超出 1 字');
      expect(view.value(field)).toBe(brief + '长');
      view.click('生成草稿');
      expect(view.requests).toHaveLength(0);

      view.input(field, brief);
      await nextTick();
      expect(text(view.root)).not.toContain('超出 1 字');
      view.click('生成草稿');
      view.click('生成草稿');
      expect(view.requests).toHaveLength(1);
      expect(view.requests[0].params.brief).toBe(brief);
      await nextTick();
      view.click('停止等待');
      expect(view.requests[0].signal.aborted).toBe(true);
    },
  );

  it('预览与覆盖取消保留原表，重复填入使用新行，手改后得到合法的总分 78 表单', async () => {
    const view = mount();
    view.input('打分标准名称', '手工原稿');
    await beginGeneration(view);
    view.click('生成草稿');
    expect(view.requests).toHaveLength(1);
    expect(view.requests[0].params).toMatchObject({ totalScore: 80, includeRubricLevels: true });

    view.requests[0].resolve(draft());
    await settle();
    expect(text(view.root)).toContain('0 ≤ 分数 < 13');
    expect(view.value('打分标准名称')).toBe('手工原稿');

    confirm.mockRejectedValueOnce('cancel');
    view.click('填入表单');
    await settle();
    expect(view.value('打分标准名称')).toBe('手工原稿');

    confirm.mockResolvedValueOnce('confirm');
    view.click('填入表单');
    await settle();
    expect(view.value('打分标准名称')).toBe('合成草稿');
    const firstRow = findAll(view.root, (node) => node.props.class === 'indicator-item')[0];
    confirm.mockResolvedValueOnce('confirm');
    view.click('填入表单');
    await settle();
    expect(findAll(view.root, (node) => node.props.class === 'indicator-item')[0]).not.toBe(firstRow);

    view.setMaximum(80, 78);
    await settle();
    expect(text(view.root)).toContain('分值范围已变化，请重设或清空分档');
    expect(() => view.form.value.validate()).toThrow('分类 1「设计」的指标 1「玩法」');
    confirm.mockRejectedValueOnce('cancel');
    view.click('清空分档');
    await settle();
    expect(view.form.value.getPayload().categories[0].indicators[0].rubricLevels).toHaveLength(2);

    confirm.mockResolvedValueOnce('confirm');
    view.click('清空分档');
    await settle();
    view.input('打分标准名称', '手改后标准');
    expect(view.form.value.validate()).toBe(true);
    expect(view.form.value.getPayload()).toMatchObject({
      name: '手改后标准', categories: [{ indicators: [{ maxScore: 78, rubricLevels: [] }] }],
    });
  });

  it('已有标准只显示分档编辑，关闭期间迟到的生成不会进入下一窗口', async () => {
    const view = mount();
    await beginGeneration(view);
    const [closedRequest] = view.requests;
    view.state.visible = false;
    await settle();
    expect(closedRequest.signal.aborted).toBe(true);
    const detail = draft('已有标准').draft;
    detail.categories[0].id = '9007199254740995';
    detail.categories[0].indicators[0].id = '9007199254740993';
    Object.assign(view.state, { visible: true, generation: 2, addMode: false, initData: detail });
    await settle();
    closedRequest.resolve(draft('已经失效'));
    await settle();
    expect(text(view.root)).not.toContain('AI 生成评分标准');
    expect(text(view.root)).not.toContain('已经失效');
    expect(view.value('打分标准名称')).toBe('已有标准');
    expect(view.form.value.getPayload().categories).toEqual(detail.categories);
  });

  it('取消重设保留已有分档，增删保持覆盖范围和二至五档限制', async () => {
    const detail = draft().draft;
    const view = mount({ addMode: false, initData: detail });
    const levels = () => view.form.value.getPayload().categories[0].indicators[0].rubricLevels;
    const bounds = () => levels().map(({ minScore, maxScore }) => [minScore, maxScore]);

    confirm.mockRejectedValueOnce('cancel');
    view.click('重设分档');
    await settle();
    expect(levels()).toEqual(detail.categories[0].indicators[0].rubricLevels);
    expect(text(view.root)).not.toContain('删除本档');

    view.click('添加分档');
    await settle();
    expect(bounds()).toEqual([[0, 12], [13, 46], [47, 80]]);
    view.click('添加分档');
    await settle();
    view.click('添加分档');
    await settle();
    expect(bounds()).toEqual([[0, 12], [13, 29], [30, 46], [47, 63], [64, 80]]);
    expect(text(view.root)).not.toContain('添加分档');

    view.click('删除本档');
    await settle();
    expect(bounds()).toEqual([[0, 29], [30, 46], [47, 63], [64, 80]]);
    view.click('删除本档');
    await settle();
    view.click('删除本档');
    await settle();
    expect(bounds()).toEqual([[0, 63], [64, 80]]);
    expect(text(view.root)).not.toContain('删除本档');
  });

  it('调整差异需接受，二次失败保留已接受版本，切换会话会丢弃迟到结果', async () => {
    const view = mount();
    await beginGeneration(view);
    view.requests[0].resolve(draft());
    await settle();
    view.input('例如：提高核心玩法的权重', '加强关键玩法');
    view.click('调整草稿');

    const revised = draft('调整后一版');
    revised.draft.categories[0].indicators[0].description = '加强关键玩法';
    view.requests[1].resolve(revised);
    await settle();
    expect(text(view.root)).toContain('待确认调整');
    expect(text(view.root)).toContain('加强关键玩法');
    expect(view.value('打分标准名称')).toBe('');
    view.click('接受调整');
    await settle();
    view.input('例如：提高核心玩法的权重', '再调整一次');
    view.click('调整草稿');
    view.requests[2].reject({ response: { status: 429, data: { data: { errorCode: 'AI_QUOTA_EXCEEDED' } } } });
    await settle();
    expect(text(view.root)).toContain('额度');
    expect(text(view.root)).toContain('调整后一版');
    expect(new Set(view.requests.map(({ key }) => key)).size).toBe(3);

    view.click('撤销上次调整');
    await settle();
    expect(text(view.root)).toContain('合成草稿');
    view.click('调整草稿');
    const staleRequest = view.requests[3];
    view.state.generation += 1;
    staleRequest.resolve(draft('迟到调整'));
    await settle();
    expect(staleRequest.signal.aborted).toBe(true);
    expect(text(view.root)).not.toContain('迟到调整');
    expect(text(view.root)).not.toContain('调整后一版');
    expect(view.value('打分标准名称')).toBe('');
  });

  it('没有草稿入口时仍可手工新建不含分档且总分为 78 的标准', async () => {
    const view = mount({ aiEnabled: false });
    expect(text(view.root)).not.toContain('AI 生成评分标准');
    await enterManualStandard(view);
    expect(text(view.root)).toContain('总分 78 分');
    expect(view.form.value.validate()).toBe(true);
    expect(view.form.value.getPayload().categories[0].indicators[0]).not.toHaveProperty('rubricLevels');
    expect(view.requests).toHaveLength(0);
  });

  it('在生成选项表单按回车时阻止浏览器导航，保留手工输入', async () => {
    const view = mount();
    view.input('打分标准名称', '仍在编辑');
    view.click('AI 生成评分标准');
    await nextTick();
    const generationForm = findAll(view.root, (node) => node.tag === 'el-form' &&
      findAll(node, (child) => child.props.placeholder === '草稿总分').length > 0)[0];
    const event = { preventDefault: vi.fn() };
    generationForm.props.onSubmit?.(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(view.value('打分标准名称')).toBe('仍在编辑');
  });

  it('在主表单按回车时阻止浏览器导航，保留手工输入和草稿预览', async () => {
    const view = mount();
    view.input('打分标准名称', '仍在编辑');
    await beginGeneration(view);
    view.requests[0].resolve(draft());
    await settle();

    const mainForm = findAll(view.root, (node) => node.tag === 'el-form' &&
      findAll(node, (child) => child.props.placeholder === '打分标准名称').length > 0)[0];
    const event = { preventDefault: vi.fn() };
    mainForm.props.onSubmit?.(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(view.value('打分标准名称')).toBe('仍在编辑');
    expect(text(view.root)).toContain('合成草稿');
  });
});

describe('评分标准窗口与真实请求入口', () => {
  const originalAdapter = service.defaults.adapter;
  let transport;

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    transport = vi.fn(async (config) => { throw new AxiosError('合成网络故障', 'ERR_NETWORK', config); });
    service.defaults.adapter = transport;
    startSession({ token: 'synthetic-initial', sid: 'synthetic-session', userInfo: { id: '9007199254740992' } });
  });

  afterEach(() => {
    service.defaults.adapter = originalAdapter;
    clearSession({ resetRoutes: false });
    vi.restoreAllMocks();
  });

  it('退出时关闭编辑窗且不重新请求详情；没有会话时打开也不发请求', async () => {
    const view = mountOperation({ addMode: false, editMode: true, standardId: '9007199254740993' });
    await settle();
    expect(transport).toHaveBeenCalledOnce();
    expect(transport.mock.calls[0][0].url).toBe('/scoring-standards/9007199254740993');

    clearSession({ resetRoutes: false });
    await settle();
    expect(transport).toHaveBeenCalledOnce();
    expect(view.state.visible).toBe(false);

    view.state.visible = true;
    await settle();
    expect(transport).toHaveBeenCalledOnce();
    expect(text(view.root)).not.toContain('打分标准名');
  });

  it('同 SID 和账号的跨标签轮换保留表单，切换相邻的大整数账号清除旧窗', async () => {
    const view = mountOperation();
    await settle();
    await enterManualStandard(view);
    expect(transport).toHaveBeenCalledOnce();

    localStorage.setItem(ACCESS_TOKEN_KEY, 'synthetic-rotated');
    expect(syncSessionFromStorage().tokenChanged).toBe(true);
    await settle();
    expect(view.value('打分标准名称')).toBe('手工创建');
    expect(text(view.root)).toContain('总分 78 分');
    expect(transport).toHaveBeenCalledOnce();

    localStorage.setItem(ACCESS_TOKEN_KEY, 'synthetic-switched');
    localStorage.setItem(USER_INFO_KEY, JSON.stringify({ id: '9007199254740993' }));
    syncSessionFromStorage();
    await settle();
    expect(view.state.visible).toBe(false);
    view.state.visible = true;
    await settle();
    expect(view.value('打分标准名称')).toBe('');
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('手工填写不会创建，连续确认只发一次请求，网络失败后保留 78 分以便重试', async () => {
    const view = mountOperation();
    await settle();
    await enterManualStandard(view);
    const creates = () => transport.mock.calls.map(([config]) => config)
      .filter(({ method, url }) => method === 'post' && url === '/scoring-standards');
    expect(creates()).toHaveLength(0);

    view.click('确认');
    view.click('确认');
    await settle();
    expect(creates()).toHaveLength(1);
    expect(JSON.parse(creates()[0].data)).toMatchObject({
      name: '手工创建', categories: [{ indicators: [{ maxScore: 78 }] }],
    });
    expect(messageError).toHaveBeenCalledWith(expect.stringContaining('创建失败'));
    expect(view.value('打分标准名称')).toBe('手工创建');
    expect(text(view.root)).toContain('总分 78 分');

    view.click('确认');
    await settle();
    expect(creates()).toHaveLength(2);
    expect(creates()[1].data).toBe(creates()[0].data);
    expect(messageSuccess).not.toHaveBeenCalled();
  });

  it.each([
    { scenario: '关闭', reopen: false, switchAccount: false, refreshCount: 1 },
    { scenario: '关闭后重开并轮换 token', reopen: true, switchAccount: false, refreshCount: 1 },
    { scenario: '关闭后切换账号再重开', reopen: true, switchAccount: true, refreshCount: 0 },
  ])('已发出的保存成功时处理$scenario', async ({ reopen, switchAccount, refreshCount }) => {
    let completeSave;
    transport.mockImplementation((config) => {
      if (config.method === 'post' && config.url === '/scoring-standards') {
        return new Promise((resolve) => {
          completeSave = () => resolve({ config, status: 200, data: { code: 200, data: null } });
        });
      }
      return Promise.resolve({ config, status: 200, data: { code: 200, data: { rubricDraft: false } } });
    });
    const view = mountOperation();
    await settle();
    await enterManualStandard(view);

    view.click('确认');
    view.click('取消');
    await settle();
    expect(completeSave).toBeTypeOf('function');
    expect(view.state.visible).toBe(false);

    if (switchAccount) {
      startSession({ token: 'other-account', sid: 'other-session', userInfo: { id: '9007199254740993' } });
    } else if (reopen) {
      localStorage.setItem(ACCESS_TOKEN_KEY, 'synthetic-rotated');
      expect(syncSessionFromStorage().tokenChanged).toBe(true);
    }
    if (reopen) {
      view.state.visible = true;
      await settle();
      view.input('打分标准名称', '新窗口');
      await settle();
    }

    completeSave();
    await settle();
    expect(view.refresh).toHaveBeenCalledTimes(refreshCount);
    expect(view.state.visible).toBe(reopen);
    if (reopen) expect(view.value('打分标准名称')).toBe('新窗口');
    expect(messageSuccess).not.toHaveBeenCalled();
    expect(messageError).not.toHaveBeenCalled();
  });
});
