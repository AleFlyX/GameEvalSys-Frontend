import { createPinia, disposePinia } from 'pinia';
import { createSSRApp } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { expect, it, vi } from 'vitest';
import { useHandleInteract } from '@/pages/normal/scoring/list/composables/useHandleInteract';
import { useProjectStore } from '@/stores/modules/projectStore';
import { useScoreStore } from '@/stores/modules/scoreStore';

vi.mock("@/components/common/modal/BaseConfirmModal.vue", () => ({ default: {} }));

it.each([
  { label: 'adjacent large ID from the project list', rowId: '9007199254740992', detailId: '9007199254740992' },
  { label: 'adjacent large ID from project detail', rowId: undefined, detailId: '9007199254740993' },
  { label: 'fallback from a rounded legacy list value', rowId: 9007199254740992, detailId: '9007199254740993' },
  { label: 'a legacy safe numeric ID', rowId: 42, detailId: 42 },
])('prefetches the exact standard for $label', async ({ rowId, detailId }) => {
  const pinia = createPinia();
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/scoring/:projectId', component: { render: () => null } }],
  });
  const app = createSSRApp({ render: () => null }).use(pinia).use(router);
  const projectStore = useProjectStore(pinia);
  const scoreStore = useScoreStore(pinia);
  const standardId = String(detailId);
  projectStore.setProjectDetails({ id: 123, name: '项目', standardId: detailId });
  for (const id of ['9007199254740992', '9007199254740993', '42']) {
    scoreStore.setScoreStdCache(id, { id });
  }
  const fetchStandard = vi.spyOn(scoreStore, 'fetchScoreStandard');

  try {
    const { handleStartScoring } = app.runWithContext(useHandleInteract);
    await handleStartScoring({ id: 123, name: '项目', standardId: rowId });
    expect(fetchStandard.mock.calls).toEqual([[standardId]]);
    expect(await fetchStandard.mock.results[0].value).toEqual({ id: standardId });
  } finally {
    fetchStandard.mockRestore();
    disposePinia(pinia);
  }
});

it('从任务列表跳转与预热时使用同一个完整的项目 ID', async () => {
  const pinia = createPinia();
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/scoring/:projectId', component: { render: () => null } }],
  });
  const app = createSSRApp({ render: () => null }).use(pinia).use(router);
  const projectStore = useProjectStore(pinia);
  const scoreStore = useScoreStore(pinia);
  const projectId = '9007199254740993';
  for (const id of ['9007199254740992', projectId]) {
    projectStore.setProjectDetails({ id, name: '互评', standardId: id });
    scoreStore.setScoreStdCache(id, { id });
  }
  const fetchProject = vi.spyOn(projectStore, 'fetchProjectDetails');
  try {
    const { handleStartScoring } = app.runWithContext(useHandleInteract);
    await handleStartScoring({ id: projectId, name: '互评' });
    await router.isReady();
    expect(router.currentRoute.value.path).toBe('/scoring/' + projectId);
    expect(fetchProject.mock.calls).toEqual([[projectId]]);
    expect((await fetchProject.mock.results[0].value).standardId).toBe(projectId);
  } finally {
    fetchProject.mockRestore();
    disposePinia(pinia);
  }
});
