import { setImmediate } from 'node:timers';
import { ElMessage } from 'element-plus';
import { createPinia } from 'pinia';
import { createRenderer, getCurrentInstance, nextTick, ssrContextKey } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveAuthAccess } from '@/domain/auth/routeAccess';
import {
  ACCESS_TOKEN_KEY, LEGACY_TOKEN_KEY, SID_KEY, USER_INFO_KEY,
  clearSession, handleStorageEvent, startSession, trackSessionOwner,
} from '@/domain/auth/session';
import HomePage from '@/pages/normal/home/HomePage.vue';
import ScoringForm from '@/pages/normal/scoring/groups/components/ScoringForm.vue';
import GroupScoringPage from '@/pages/normal/scoring/groups/index.vue';
import { fetchAndInjectBackendRoutes } from '@/router/permission';
import { useUserStore } from '@/stores/modules/userStore';
import service from '@/utils/request';

const tasks = [{ id: '20', name: '乙组' }, { id: '30', name: '丙组' }];
const firstProject = { id: '9007199254740993', name: '游戏课堂', status: 'ongoing', isEnabled: true, groupIds: ['20', '30'] };
const secondProject = { id: '9007199254740994', name: '第二次课堂', status: 'ongoing', isEnabled: true, groupIds: ['40'] };
const peerRoutePath = '/normal/peer-scoring/:projectId';
const peerMenu = {
  path: peerRoutePath, routeName: 'classroomPeerScoring', componentCode: 'normal-project-scoring', hidden: true, roles: ['normal'],
};
const scoringRoles = ['scorer', 'super_admin', 'admin'];
const scoringPermissions = ['menu:scoring-list:view', 'menu:scoring-project:view'];
const scoringMenu = {
  menuCode: 'scoring-list',
  path: '/scoring',
  routeName: 'scoringRoot',
  componentCode: 'normal-scoring-list',
  roles: scoringRoles,
  permissionCodes: ['menu:scoring-list:view'],
  children: [{
    menuCode: 'scoring-project',
    path: '/scoring/:projectId',
    routeName: 'projectScoring',
    componentCode: 'normal-project-scoring',
    hidden: true,
    roles: scoringRoles,
    permissionCodes: ['menu:scoring-project:view'],
  }],
};
const page = list => ({ list, total: list.length });
const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} });
let app;
let router;
let originalAdapter;
let responses;

const login = (id, role = 'normal') => startSession({
  token: `test-token-${id}`,
  sid: `test-session-${id}`,
  userInfo: { id, role },
});

function replaceAccountFromAnotherTab(id, role = 'normal') {
  localStorage.setItem(ACCESS_TOKEN_KEY, `test-token-${id}`);
  localStorage.setItem(LEGACY_TOKEN_KEY, `test-token-${id}`);
  localStorage.setItem(SID_KEY, `test-session-${id}`);
  localStorage.setItem(USER_INFO_KEY, JSON.stringify({ id, role }));
  handleStorageEvent({ key: ACCESS_TOKEN_KEY, storageArea: localStorage });
}

async function flush() {
  await new Promise(resolve => setImmediate(resolve));
  await nextTick();
}

async function mount(component, path, { hasPeerRoute = true, loadBackendMenu = false, props } = {}) {
  let state;
  const stub = { render: () => null };
  const pinia = createPinia();
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/', name: 'mainLayout', component: stub, redirect: '/home', meta: { requireAuth: true },
        children: [{ path: 'home', name: 'home', component: stub }],
      },
      { path: '/403', component: stub },
      { path: '/404', component: stub, name: 'notFound' },
      { path: '/:pathMatch(.*)*', redirect: '/404' },
      ...(hasPeerRoute ? [{ path: peerRoutePath, name: 'classroomPeerScoring', component: stub }] : []),
    ],
  });
  if (loadBackendMenu) {
    await fetchAndInjectBackendRoutes(router);
    router.beforeEach(async to => {
      const access = await resolveAuthAccess(to, useUserStore(pinia));
      return access.allow || access.redirect;
    });
  }
  await router.push(path);
  app = renderer.createApp({
    ...component,
    render() {
      state = getCurrentInstance().setupState;
      return null;
    },
  }, props);
  app.use(pinia);
  app.use(router);
  app.provide(ssrContextKey, {});
  app.mount({});
  await flush();
  return state;
}

function supplyProject(project, groups) {
  responses.set(`/projects/${project.id}`, () => project);
  responses.set(`/projects/${project.id}/groups`, () => groups);
  responses.set(`/projects/${project.id}/records`, () => page([]));
}

beforeEach(() => {
  const storage = new Map();
  vi.stubGlobal('localStorage', {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  });
  originalAdapter = service.defaults.adapter;
  responses = new Map();
  service.defaults.adapter = vi.fn(async config => {
    const read = responses.get(config.url);
    if (!read) throw new Error(`Unexpected request to ${config.url}`);
    const result = await read(config);
    const data = typeof result?.code === 'number' ? result : { code: 200, data: result };
    return { config, data, headers: {}, status: 200 };
  });
  vi.spyOn(ElMessage, 'error').mockImplementation(() => {});
  vi.spyOn(ElMessage, 'info').mockImplementation(() => {});
  vi.spyOn(ElMessage, 'success').mockImplementation(() => {});
  login('11');
});

afterEach(() => {
  app?.unmount();
  app = undefined;
  clearSession();
  service.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('课堂项目评分入口', () => {
  it('普通学生用原账号从首页进入已分配的课堂任务', async () => {
    responses.set('/projects/authorized', () => page([firstProject]));
    supplyProject(firstProject, tasks);
    const home = await mount(HomePage, '/home');
    expect(home.pendingTasks.map(task => task.id)).toEqual(['20', '30']);

    await home.handleGoScoring();
    await flush();

    expect(router.currentRoute.value.name).toBe('classroomPeerScoring');
    expect(router.currentRoute.value.params.projectId).toBe(firstProject.id);
  });

  it('已结束和已禁用的项目不显示待评任务', async () => {
    const disabled = { ...firstProject, isEnabled: false };
    const closed = { ...secondProject, status: 'ended' };
    const empty = { ...firstProject, id: '50', groupIds: [] };
    responses.set('/projects/authorized', () => page([disabled, closed, empty]));
    supplyProject(disabled, tasks);
    supplyProject(closed, tasks);
    const home = await mount(HomePage, '/home');

    expect(home.pendingTasks).toEqual([]);
    expect(service.defaults.adapter.mock.calls.map(([config]) => config.url)).toEqual(['/projects/authorized']);
  });

  it('旧菜单没有互评路由时点击已授权任务会重新获取路由并打开指定小组', async () => {
    responses.set('/projects/authorized', () => page([firstProject]));
    responses.set('/auth/routes', () => [peerMenu]);
    supplyProject(firstProject, tasks);
    const home = await mount(HomePage, '/home', { hasPeerRoute: false });
    expect(home.canGoScoring).toBe(true);
    expect(router.hasRoute('classroomPeerScoring')).toBe(false);

    await home.handleGoScoring(firstProject.id, '20');

    expect(router.currentRoute.value.name).toBe('classroomPeerScoring');
    expect(router.currentRoute.value.query.groupId).toBe('20');
    expect(service.defaults.adapter.mock.calls.some(([config]) => config.url === '/auth/routes')).toBe(true);
  });

  it('换账号后不注入上个账号的互评路由', async () => {
    responses.set('/projects/authorized', () => page([firstProject]));
    responses.set('/auth/routes', () => {
      login('12');
      return [peerMenu];
    });
    supplyProject(firstProject, tasks);
    const home = await mount(HomePage, '/home', { hasPeerRoute: false });

    await home.handleGoScoring();

    expect(service.defaults.adapter.mock.calls.some(([config]) => config.url === '/auth/routes')).toBe(true);
    expect(router.hasRoute('classroomPeerScoring')).toBe(false);
    expect(router.currentRoute.value.path).toBe('/home');
  });

  it('另一个标签页切换学生账号时当前首页加载新账号的互评任务', async () => {
    responses.set('/projects/authorized', config => page([
      config.headers.get('Authorization') === 'Bearer test-token-11' ? firstProject : secondProject,
    ]));
    supplyProject(firstProject, tasks);
    supplyProject(secondProject, [{ id: '40', name: '丁组' }]);
    const home = await mount(HomePage, '/home');
    expect(home.pendingTasks.map(task => task.id)).toEqual(['20', '30']);

    replaceAccountFromAnotherTab('12');
    await flush();

    expect(router.currentRoute.value.path).toBe('/home');
    expect(home.focusProjectId).toBe(secondProject.id);
    expect(home.pendingTasks.map(task => task.id)).toEqual(['40']);
    await home.handleGoScoring();
    expect(router.currentRoute.value.params.projectId).toBe(secondProject.id);
  });

  it('另一个标签页切换学生后，晚到的原账号查询不覆盖新任务', async () => {
    let completeOldProjectList;
    const oldProjectList = new Promise(resolve => { completeOldProjectList = resolve; });
    responses.set('/projects/authorized', config => config.headers.get('Authorization') === 'Bearer test-token-11'
      ? oldProjectList : page([secondProject]));
    supplyProject(firstProject, tasks);
    supplyProject(secondProject, [{ id: '40', name: '丁组' }]);
    const home = await mount(HomePage, '/home');

    replaceAccountFromAnotherTab('12');
    await flush();
    expect(home.focusProjectId).toBe(secondProject.id);
    completeOldProjectList(page([firstProject]));
    await flush();

    expect(home.focusProjectId).toBe(secondProject.id);
    expect(home.pendingTasks.map(task => task.id)).toEqual(['40']);
    expect(service.defaults.adapter.mock.calls.some(([config]) => config.url === `/projects/${firstProject.id}/groups`)).toBe(false);
  });

  it.each(['admin', 'scorer'])('%s 从默认授权菜单进入评分工作台和首页指定小组', async role => {
    login('12', role);
    responses.set('/auth/routes', () => [scoringMenu]);
    responses.set('/auth/me', () => ({
      id: '12', role, roles: [role], permissions: scoringPermissions,
    }));
    responses.set('/projects/authorized', () => page([firstProject]));
    supplyProject(firstProject, tasks);
    const home = await mount(HomePage, '/home', { hasPeerRoute: false, loadBackendMenu: true });
    const [task] = home.pendingTasks;

    await home.handleGoScoring();
    expect(router.currentRoute.value.name).toBe('scoringRoot');

    await router.push('/home');
    await home.handleGoScoring(home.focusProjectId, task.id);

    expect(router.currentRoute.value.name).toBe('projectScoring');
    expect(router.currentRoute.value.params.projectId).toBe(firstProject.id);
    expect(router.currentRoute.value.query).toMatchObject({ groupId: '20', openModal: 'true' });
    expect(router.hasRoute('classroomPeerScoring')).toBe(false);
  });

  it.each([
    { role: 'admin', routeName: 'projectScoring', path: `/staff/reviews/${secondProject.id}`, groupId: '40' },
    { role: 'scorer', routeName: 'scoringRoot', path: '/staff/workbench' },
  ])('切换为 $role 后从首页刷新旧学生菜单并进入评分目标', async ({ role, routeName, path, groupId }) => {
    const staffMenu = {
      ...scoringMenu,
      path: '/staff/workbench',
      children: [{ ...scoringMenu.children[0], path: '/staff/reviews/:projectId' }],
    };
    const usesOldAccount = config => config.headers.get('Authorization') === 'Bearer test-token-11';
    responses.set('/auth/routes', config => usesOldAccount(config) ? [peerMenu] : [staffMenu]);
    responses.set('/auth/me', config => usesOldAccount(config)
      ? { id: '11', role: 'normal' }
      : { id: '12', role, roles: [role], permissions: scoringPermissions });
    responses.set('/projects/authorized', config => page([usesOldAccount(config) ? firstProject : secondProject]));
    supplyProject(firstProject, tasks);
    supplyProject(secondProject, [{ id: '40', name: '丁组' }]);
    const home = await mount(HomePage, '/home', { hasPeerRoute: false, loadBackendMenu: true });
    expect(router.hasRoute('classroomPeerScoring')).toBe(true);
    expect(router.hasRoute(routeName)).toBe(false);

    replaceAccountFromAnotherTab('12', role);
    await flush();
    expect(home.pendingTasks.map(task => task.id)).toEqual(['40']);
    await home.handleGoScoring(home.focusProjectId, groupId);

    expect(router.currentRoute.value.name).toBe(routeName);
    expect(router.currentRoute.value.path).toBe(path);
    if (groupId) expect(router.currentRoute.value.query.groupId).toBe(groupId);
    expect(service.defaults.adapter.mock.calls.some(([config]) => config.url === '/auth/routes' && !usesOldAccount(config))).toBe(true);

    await router.push('/home');
    await home.jumpTo('/scoring');
    expect(router.currentRoute.value.path).toBe('/staff/workbench');
  });

  it('默认打分路径已用自定义路由名注册时沿用当前菜单', async () => {
    login('12', 'admin');
    responses.set('/auth/routes', () => [{
      ...scoringMenu,
      routeName: 'customWorkbench',
      children: [{ ...scoringMenu.children[0], routeName: 'customReview' }],
    }]);
    responses.set('/auth/me', () => ({ id: '12', role: 'admin', permissions: scoringPermissions }));
    responses.set('/projects/authorized', () => page([firstProject]));
    supplyProject(firstProject, tasks);
    const home = await mount(HomePage, '/home', { hasPeerRoute: false, loadBackendMenu: true });

    await home.handleGoScoring();
    expect(router.currentRoute.value.name).toBe('customWorkbench');

    await router.push('/home');
    await home.handleGoScoring(home.focusProjectId, '20');
    expect(router.currentRoute.value.name).toBe('customReview');
    expect(router.currentRoute.value.query.groupId).toBe('20');
    expect(service.defaults.adapter.mock.calls.filter(([config]) => config.url === '/auth/routes')).toHaveLength(1);
  });

  it('查询串中的本组不打开表单，切换项目后以新项目授权组为准', async () => {
    supplyProject(firstProject, tasks);
    supplyProject(secondProject, [{ id: '40', name: '丁组' }]);
    const scoring = await mount(GroupScoringPage, `/normal/peer-scoring/${firstProject.id}?groupId=10&openModal=1`);
    expect(scoring.groupList.map(group => group.id)).toEqual(['20', '30']);
    expect(scoring.showScoringFormDialog).toBe(false);

    await router.push(`/normal/peer-scoring/${secondProject.id}?groupId=40&openModal=1`);
    await flush();

    expect(scoring.groupList.map(group => group.id)).toEqual(['40']);
    expect(scoring.selectedGroup?.id).toBe('40');
  });

  it('项目详情拒绝访问时不读取项目小组或打开互评表单', async () => {
    responses.set(`/projects/${firstProject.id}`, () => ({ code: 403, message: '权限不足' }));
    const scoring = await mount(GroupScoringPage, `/normal/peer-scoring/${firstProject.id}?groupId=20&openModal=1`);

    expect(scoring.loadState).toBe('denied');
    expect(scoring.groupList).toEqual([]);
    expect(scoring.showScoringFormDialog).toBe(false);
    expect(service.defaults.adapter.mock.calls.map(([config]) => config.url)).toEqual([`/projects/${firstProject.id}`]);
  });

  it('用当前学生账号及字符串项目 ID 提交互评表单', async () => {
    const session = trackSessionOwner();
    responses.set(`/projects/${firstProject.id}`, () => ({ ...firstProject, standardId: '3' }));
    responses.set('/scoring-standards/3', () => ({ id: '3', indicators: [{ id: '4', name: '功能', maxScore: 10 }] }));
    responses.set('/scoring/records', () => ({}));
    try {
      const props = { projectId: firstProject.id, groupId: '20', isSessionCurrent: session.isCurrent };
      const form = await mount(ScoringForm, '/home', { props });
      expect(form.indicators.map(indicator => indicator.id)).toEqual(['4']);
      form.baseFormRef = { validate: async () => true };
      form.formData.scores = [7];

      await form.handleSubmit();

      const [config] = service.defaults.adapter.mock.calls.find(([request]) => request.method === 'post');
      expect(config.url).toBe('/scoring/records');
      expect(config.headers.get('Authorization')).toBe('Bearer test-token-11');
      expect(JSON.parse(config.data)).toMatchObject({ projectId: firstProject.id, groupId: '20', scores: [{ indicatorId: '4', score: 7 }] });
      expect(ElMessage.success).toHaveBeenCalledOnce();
    } finally {
      session.dispose();
    }
  });
});
