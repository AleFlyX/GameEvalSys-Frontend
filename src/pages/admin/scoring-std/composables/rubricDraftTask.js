import { ScoringApi } from "@/api/scoring";
import { readRubricTask } from "@/domain/scoring/aiRubricDraft";

const pollIntervalMs = 1500;
const deadlineMs = 115000;

// The same deadline covers submission, every status request and the gaps between requests.
export function createRubricDraftWait(parent) {
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort();
  if (parent.aborted) cancel();
  else parent.addEventListener("abort", cancel, { once: true });
  const deadline = setTimeout(() => {
    controller.abort(Object.assign(new Error("草稿请求超时"), { code: "ECONNABORTED" }));
  }, deadlineMs);

  function pause() {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason);
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", stop);
        resolve();
      }, pollIntervalMs);
      function stop() {
        clearTimeout(timer);
        reject(signal.reason);
      }
      signal.addEventListener("abort", stop, { once: true });
    });
  }

  function finish() {
    clearTimeout(deadline);
    parent.removeEventListener("abort", cancel);
  }
  return { signal, pause, finish };
}

export async function requestRubricDraft({ kind, params, key, signal }, asTask) {
  const send = kind === "generate" ? ScoringApi.generateRubricDraft : ScoringApi.reviseRubricDraft;
  if (!asTask) return (await send(params, key, signal)).data;

  const wait = createRubricDraftWait(signal);
  try {
    const response = await send(params, key, wait.signal, true);
    let task = readRubricTask(response.data);
    while (task.status === "PENDING") {
      await wait.pause();
      const { data } = await ScoringApi.getRubricDraftTask(task.taskId, wait.signal);
      task = readRubricTask(data, task.taskId);
    }
    return task.result;
  } catch (error) {
    throw wait.signal.reason ?? error;
  } finally {
    wait.finish();
  }
}
