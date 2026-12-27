import { defineStore } from 'pinia';
import { onScopeDispose, reactive, ref } from 'vue';
import { getSessionEpoch, readSession, subscribeSession } from '@/domain/auth/session';

const emptyFile = () => ({ file: null, state: 'idle', uploaded: null });
const createDraft = projectId => reactive({
  projectId,
  description: '',
  edited: false,
  submitting: false,
  project: emptyFile(),
  ppt: emptyFile(),
});

export function uploadPercent(task) {
  if (task.state === 'done') return 100;
  if (!task.file?.size) return 0;
  return Math.min(99, Math.floor(task.loaded * 100 / task.file.size));
}

// 文件对象和回执仅在本标签页的 Pinia 中保留，不写入浏览器存储。
export const useSubmissionUploadStore = defineStore('submissionUploads', () => {
  const drafts = new Map();
  const draft = ref(createDraft(''));

  function select(projectId) {
    const id = projectId ? String(projectId) : '';
    if (id && !drafts.has(id)) drafts.set(id, createDraft(id));
    draft.value = drafts.get(id) || createDraft('');
  }

  function remove(type, target = draft.value) {
    target[type].cancel?.();
    target[type] = emptyFile();
  }

  function begin(type, file) {
    remove(type);
    const controller = new AbortController();
    const task = reactive({
      ensureCurrent() {
        if (identity !== owner() || epoch !== getSessionEpoch()) controller.abort();
        controller.signal.throwIfAborted();
      },
      file, signal: controller.signal, cancel: () => controller.abort(),
      state: 'uploading', phase: 'hashing', loaded: 0, checked: 0, speed: 0,
      uploaded: null, error: '',
    });
    draft.value[type] = task;
    return task;
  }

  function complete(task, uploaded) {
    if (task.signal.aborted) return;
    task.uploaded = uploaded;
    task.state = 'done';
    task.loaded = task.file.size;

    const expiresAt = Date.parse(uploaded.receiptExpiresAt);
    if (!Number.isFinite(expiresAt)) return;
    const expire = () => {
      if (task.signal.aborted) return;
      task.uploaded = null;
      task.state = 'error';
      task.error = '上传回执已过期，请重试上传';
    };
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) return expire();
    const timer = setTimeout(expire, remaining);
    task.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  }

  function reconcile(projects) {
    const available = new Map(projects.map(project => [String(project.id), project]));
    for (const [id, target] of drafts) {
      const project = available.get(id);
      if (!project?.allowSubmission) {
        clear(target);
        drafts.delete(id);
      } else if (project.submissionPptMode === 'DISABLED') {
        remove('ppt', target);
      }
    }
  }

  function clear(target) {
    remove('project', target);
    remove('ppt', target);
    target.description = '';
    target.edited = false;
  }

  function dispose() {
    drafts.forEach(clear);
    drafts.clear();
    select('');
  }

  function owner() {
    const { userInfo, sid } = readSession();
    return JSON.stringify([sid, String(userInfo?.id)]);
  }

  let identity = owner();
  let epoch = getSessionEpoch();
  const unsubscribe = subscribeSession(event => {
    const next = owner();
    // 跨标签刷新令牌也会改变 epoch，只有同一账号、同一会话的轮换可以保留草稿。
    const rotation = event.type === 'synced' && event.tokenChanged && event.session.sid;
    if (identity !== next || event.type === 'cleared' || (event.epoch !== epoch && !rotation)) {
      dispose();
    }
    identity = next;
    epoch = event.epoch;
  });

  onScopeDispose(() => {
    unsubscribe();
    dispose();
  });

  return { draft, select, begin, remove, complete, clear, reconcile };
});
