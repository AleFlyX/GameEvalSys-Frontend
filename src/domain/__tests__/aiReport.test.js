import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AxiosError } from "axios";
import { effectScope, nextTick, ref } from "vue";
import service from "@/utils/request";
import {
  ACCESS_TOKEN_KEY,
  LEGACY_TOKEN_KEY,
  SID_KEY,
  USER_INFO_KEY,
  clearSession,
  getSessionEpoch,
  initSessionStorageSync,
  startSession,
} from "@/domain/auth/session";
import {
  decodeReportFile,
  reportErrorText,
  useAiReport,
} from "@/pages/admin/project/statistic/detail/composables/useAiReport";

vi.mock("@/composables/useMessage", () => ({ useMessage: () => ({ error: vi.fn() }) }));
vi.mock("@/utils/ConfirmBox", () => ({ showMsgBox: vi.fn() }));

it("报告区分模型输出截断与校验错误", () => {
  expect(reportErrorText("AI_OUTPUT_TRUNCATED", "失败")).toContain("截断");
  expect(reportErrorText("AI_OUTPUT_INVALID", "失败")).toContain("校验");
});

const projectA = "9007199254740993";
const projectB = "9007199254740995";
const reportA = "9007199254740997";
const reportB = "9007199254740999";
const administrator = { id: "9007199254741001", role: "admin", roles: ["admin"] };
const login = { token: "synthetic-session-a", sid: "synthetic-a", userInfo: administrator };
const resource = (projectId, reportId, status = "GENERATING", extra = {}) => ({
  projectId,
  reportId,
  status,
  createdAt: "2026-12-24T11:00:00+08:00",
  ...extra,
});
const response = (config, data, status = 200) => ({
  config,
  data: { code: 200, data },
  status,
  headers: {},
});
const capabilities = (config) => response(config, { statisticsReport: true });
const history = (config, ...items) =>
  response(config, { items, total: items.length, page: 1, size: 10 });
const reject = (config, status, errorCode) => {
  const payload = { ...response(config, { errorCode }, status) };
  payload.data.code = status;
  throw new AxiosError("synthetic failure", "ERR_BAD_REQUEST", config, undefined, payload);
};
const settle = async () => {
  await vi.advanceTimersByTimeAsync(0);
  await nextTick();
};

let scope;
let adapter;
let originalAdapter;
let project;
let allowed;
let reports;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  originalAdapter = service.defaults.adapter;
  adapter = vi.fn();
  service.defaults.adapter = adapter;
  startSession({ token: "synthetic-session-a", sid: "synthetic-a" });
  scope = effectScope();
  project = ref(projectA);
  allowed = ref(true);
});

afterEach(() => {
  scope.stop();
  service.defaults.adapter = originalAdapter;
  clearSession({ resetRoutes: false });
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function start() {
  reports = scope.run(() => useAiReport(project, allowed));
  await settle();
  return reports;
}

describe("AI 统计报告", () => {
  it("通过 202 受理，使用字符串 ID、无请求体和独立幂等键，关闭后从历史恢复", async () => {
    let accepted = false;
    adapter.mockImplementation(async (config) => {
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.method === "post") {
        accepted = true;
        return response(config, resource(projectA, reportA), 202);
      }
      if (config.url.endsWith("/ai-reports"))
        return accepted ? history(config, resource(projectA, reportA)) : history(config);
      return response(config, resource(projectA, reportA));
    });
    await start();
    await reports.open();
    await settle();
    await reports.create();
    expect(reports.report.value).toMatchObject({ reportId: reportA, status: "GENERATING" });
    const [post] = adapter.mock.calls.flat().filter((config) => config.method === "post");
    expect(post.url).toBe(`/projects/${projectA}/ai-reports`);
    expect(post.data).toBeUndefined();
    expect(post.headers.get("Idempotency-Key")).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
    expect(post.headers.get("Idempotency-Key")).not.toBe(post.headers.get("X-Request-Id"));
    reports.close();
    const calls = adapter.mock.calls.length;
    await vi.advanceTimersByTimeAsync(15000);
    expect(adapter).toHaveBeenCalledTimes(calls);
    await reports.open();
    await settle();
    expect(reports.report.value?.reportId).toBe(reportA);
  });

  it("项目切换或会话改变时丢弃迟到详情，撤权清空报告及停止轮询", async () => {
    let release;
    adapter.mockImplementation(async (config) => {
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.url === `/projects/${projectA}/ai-reports`)
        return history(config, resource(projectA, reportA));
      if (config.url.endsWith(reportA))
        return new Promise((resolve) => {
          release = () => resolve(response(config, resource(projectA, reportA, "READY")));
        });
      if (config.url.endsWith(reportB)) return response(config, resource(projectB, reportB));
      return history(config, resource(projectB, reportB));
    });
    await start();
    void reports.open();
    await settle();
    expect(release).toBeTypeOf("function");
    project.value = projectB;
    await settle();
    await reports.open();
    await settle();
    release();
    await settle();
    expect(reports.report.value?.reportId).toBe(reportB);
    startSession({ token: "synthetic-session-b", sid: "synthetic-b" });
    expect(reports.visible.value).toBe(false);
    expect(reports.report.value).toBeNull();
    await settle();
    await reports.open();
    await settle();
    allowed.value = false;
    expect(reports.enabled.value).toBe(false);
    expect(reports.report.value).toBeNull();
    const calls = adapter.mock.calls.length;
    await vi.advanceTimersByTimeAsync(15000);
    expect(adapter).toHaveBeenCalledTimes(calls);
  });

  it("无样本给出操作提示，失败报告只在显式重试时提交", async () => {
    const failed = resource(projectA, reportA, "FAILED", { retryable: true });
    adapter.mockImplementation(async (config) => {
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.url.endsWith("/retry")) return response(config, resource(projectA, reportA), 202);
      if (config.method === "post") return reject(config, 422, "NO_VALID_SAMPLES");
      if (config.url.endsWith(reportA)) return response(config, failed);
      return history(config, failed);
    });
    await start();
    await reports.open();
    await settle();
    await reports.create();
    expect(reports.actionError.value).toContain("完成有效评分");
    await vi.advanceTimersByTimeAsync(15000);
    expect(adapter.mock.calls.flat().filter((config) => config.method === "post")).toHaveLength(1);
    await reports.retry();
    const posts = adapter.mock.calls.flat().filter((config) => config.method === "post");
    expect(posts).toHaveLength(2);
    expect(posts[1].url).toBe(`/projects/${projectA}/ai-reports/${reportA}/retry`);
    expect(posts[0].headers.get("Idempotency-Key")).not.toBe(
      posts[1].headers.get("Idempotency-Key"),
    );
  });

  it("围绕单个报告串行轮询，到达上限后可手动刷新且终态停止", async () => {
    const pending = resource(projectA, reportA);
    let release;
    let reads = 0;
    let ready = false;
    adapter.mockImplementation(async (config) => {
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.url.endsWith("/ai-reports")) return history(config, pending);
      reads++;
      if (reads === 2)
        return new Promise((resolve) => {
          release = () => resolve(response(config, pending));
        });
      return response(config, ready ? resource(projectA, reportA, "READY") : pending);
    });
    await start();
    await reports.open();
    await vi.advanceTimersByTimeAsync(15000);
    expect(reads).toBe(2);
    expect(release).toBeTypeOf("function");
    release();
    await settle();
    await vi.advanceTimersByTimeAsync(120000);
    expect(reads).toBe(31);
    expect(reports.pollPaused.value).toBe(true);
    ready = true;
    await reports.refreshDetail();
    expect(reports.report.value?.status).toBe("READY");
    expect(reports.pollPaused.value).toBe(false);
    await vi.advanceTimersByTimeAsync(120000);
    expect(reads).toBe(32);
  });

  it("轮询收到 403 时关闭并清空报告，等待期间不会继续读取", async () => {
    const pending = resource(projectA, reportA);
    let reads = 0;
    adapter.mockImplementation(async (config) => {
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.url.endsWith("/ai-reports")) return history(config, pending);
      if (++reads === 2) return reject(config, 403, "FORBIDDEN");
      return response(config, pending);
    });
    await start();
    await reports.open();
    await settle();
    expect(reports.report.value).toMatchObject({ reportId: reportA });
    await vi.advanceTimersByTimeAsync(15000);
    expect(reads).toBe(2);
    expect(reports.visible.value).toBe(false);
    expect(reports.enabled.value).toBe(false);
    expect(reports.report.value).toBeNull();
    expect(reports.items.value).toEqual([]);
  });

  it("仅下载 READY 的报告，并拦截成功 HTTP 中的错误 Blob", async () => {
    const saved = [];
    const link = { click: () => saved.push(link.download), remove: vi.fn() };
    vi.stubGlobal("document", { createElement: () => link, body: { append: vi.fn() } });
    let validPdf = false;
    let status = "GENERATING";
    adapter.mockImplementation(async (config) => {
      const item = resource(projectA, reportA, status);
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.url.endsWith("/ai-reports")) return history(config, item);
      if (config.url.endsWith(reportA)) return response(config, item);
      expect(config.responseType).toBe("blob");
      const blob =
        config.params.format === "docx"
          ? new Blob([new Uint8Array([80, 75, 3, 4])])
          : validPdf
            ? new Blob(["%PDF-1.7"])
            : new Blob(['{"code":429,"data":{"errorCode":"AI_QUOTA_EXCEEDED"}}']);
      return { config, data: blob, status: 200, headers: {} };
    });
    await start();
    await reports.open();
    await settle();
    const calls = adapter.mock.calls.length;
    await reports.download("pdf");
    expect(adapter).toHaveBeenCalledTimes(calls);
    expect(saved).toEqual([]);
    status = "READY";
    await reports.refreshDetail();
    await reports.download("pdf");
    expect(reports.actionError.value).toContain("已达 AI 使用额度");
    expect(saved).toEqual([]);
    await reports.download("docx");
    validPdf = true;
    await reports.download("pdf");
    expect(saved).toEqual(["统计报告_••••0997.docx", "统计报告_••••0997.pdf"]);
    await vi.advanceTimersByTimeAsync(1000);
  });

  it("二进制导出拒绝 JSON 错误，含无 JSON 类型头的情况", async () => {
    const json = JSON.stringify({ code: 422, data: { errorCode: "NO_VALID_SAMPLES" } });
    for (const type of ["application/json", "application/octet-stream"]) {
      await expect(decodeReportFile(new Blob([json], { type }), "pdf")).rejects.toMatchObject({
        data: { errorCode: "NO_VALID_SAMPLES" },
      });
    }
    const pdf = new Blob(["%PDF-1.7"]);
    const docx = new Blob([new Uint8Array([80, 75, 3, 4])]);
    await expect(decodeReportFile(pdf, "pdf")).resolves.toBe(pdf);
    await expect(decodeReportFile(docx, "docx")).resolves.toBe(docx);
    await expect(decodeReportFile(pdf, "docx")).rejects.toBeInstanceOf(Error);
  });
});

describe("幂等与延迟响应", () => {
  it("关闭前已受理的请求从历史恢复，明确新建使用新键", async () => {
    const ready = resource(projectA, reportA, "READY");
    let release;
    const keys = [];
    adapter.mockImplementation(async (config) => {
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.method === "post") {
        keys.push(config.headers.get("Idempotency-Key"));
        if (keys.length === 1)
          return new Promise((resolve) => {
            release = () => resolve(response(config, ready, 202));
          });
        return response(config, resource(projectA, reportB), 202);
      }
      if (config.url.endsWith("/ai-reports"))
        return keys.length ? history(config, ready) : history(config);
      return response(config, ready);
    });
    await start();
    await reports.open();
    const first = reports.create();
    await settle();
    expect(release).toBeTypeOf("function");
    reports.close();
    release();
    await first;
    await reports.open();
    await settle();
    expect(reports.report.value).toMatchObject({ reportId: reportA, status: "READY" });
    await reports.create();
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it("超时和顶层可重放冲突可重放原键，成功后明确新建使用新键", async () => {
    const keys = [];
    adapter.mockImplementation(async (config) => {
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.method !== "post") return history(config);
      keys.push(config.headers.get("Idempotency-Key"));
      if (keys.length === 1) throw new AxiosError("Synthetic timeout", "ECONNABORTED", config);
      if (keys.length === 2) {
        return { ...response(config, null), data: { code: 409, data: null, retryable: true } };
      }
      return response(config, resource(projectA, reportA), 202);
    });
    await start();
    await reports.open();
    await reports.create();
    expect(reports.canReplayCreate.value).toBe(true);
    await reports.replayCreate();
    expect(reports.canReplayCreate.value).toBe(true);
    await reports.replayCreate();
    expect(reports.canReplayCreate.value).toBe(false);
    await reports.create();
    expect(keys).toHaveLength(4);
    expect(keys.slice(0, 3)).toEqual([keys[0], keys[0], keys[0]]);
    expect(keys[3]).not.toBe(keys[0]);
  });

  it("不可重放的重试冲突会刷新报告，未获允许时不会发送重试", async () => {
    const failed = resource(projectA, reportA, "FAILED", { retryable: true });
    const ready = resource(projectA, reportA, "READY", { retryable: false });
    let submitted = 0;
    adapter.mockImplementation(async (config) => {
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.method === "post") {
        submitted++;
        return { ...response(config, null), data: { code: 409, data: null, retryable: false } };
      }
      if (config.url.endsWith(reportA)) return response(config, submitted ? ready : failed);
      return history(config, submitted ? ready : failed);
    });
    await start();
    await reports.open();
    await settle();
    expect(reports.report.value).toMatchObject({ status: "FAILED", retryable: true });
    await reports.retry();
    expect(reports.report.value).toMatchObject({ status: "READY", retryable: false });
    await reports.retry();
    expect(submitted).toBe(1);
    adapter.mockImplementation(async (config) => response(config, { ...failed, retryable: false }));
    await reports.refreshDetail();
    const calls = adapter.mock.calls.length;
    await reports.retry();
    expect(adapter).toHaveBeenCalledTimes(calls);
  });

  it("迟到的历史处理中响应不会覆盖详情中的终态", async () => {
    const pending = resource(projectA, reportA);
    const ready = resource(projectA, reportA, "READY");
    let created = false;
    let release;
    adapter.mockImplementation(async (config) => {
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.method === "post") {
        created = true;
        return response(config, pending, 202);
      }
      if (config.url.endsWith(reportA)) return response(config, ready);
      if (!created) return history(config);
      return new Promise((resolve) => {
        release = () => resolve(history(config, pending));
      });
    });
    await start();
    await reports.open();
    const submitted = reports.create();
    await vi.advanceTimersByTimeAsync(3000);
    expect(reports.report.value).toMatchObject({ status: "READY" });
    expect(release).toBeTypeOf("function");
    release();
    await submitted;
    expect(reports.items.value).toMatchObject([{ reportId: reportA, status: "READY" }]);
  });

  it.each(["disabled", "failed"])(
    "能力发现 %s 时不展示报告入口或发出项目报告请求",
    async (mode) => {
      adapter.mockImplementation(async (config) => {
        if (mode === "failed") return reject(config, 503, "AI_UNAVAILABLE");
        return response(config, { statisticsReport: false });
      });
      await start();
      expect(reports.enabled.value).toBe(false);
      await reports.open();
      expect(reports.visible.value).toBe(false);
      expect(adapter.mock.calls.flat().map((config) => config.url)).toEqual(["/ai/capabilities"]);
    },
  );

  it("切换报告再返回时丢弃原选择下载的迟到文件", async () => {
    const first = resource(projectA, reportA, "READY");
    const second = resource(projectA, reportB, "READY");
    const createElement = vi.fn(() => ({ click: vi.fn(), remove: vi.fn() }));
    vi.stubGlobal("document", { createElement, body: { append: vi.fn() } });
    let release;
    adapter.mockImplementation(async (config) => {
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.url.endsWith("/ai-reports")) return history(config, first, second);
      if (config.url.endsWith(reportA)) return response(config, first);
      if (config.url.endsWith(reportB)) return response(config, second);
      return new Promise((resolve) => {
        release = () => resolve({ config, data: new Blob(["%PDF-1.7"]), status: 200, headers: {} });
      });
    });
    await start();
    await reports.open();
    await settle();
    const download = reports.download("pdf");
    await settle();
    expect(release).toBeTypeOf("function");
    await reports.select(second);
    await reports.select(first);
    release();
    await download;
    expect(createElement).not.toHaveBeenCalled();
    expect(reports.exporting.value).toBe("");
  });
});

describe("报告与跨标签会话同步", () => {
  const failed = resource(projectA, reportA, "FAILED", { retryable: true });
  const pending = resource(projectA, reportA);
  const legacyAdministrator = {
    ...administrator,
    ...JSON.parse('{"id":9007199254741001}'),
  };
  let storageEvents;
  let stopStorageSync;

  beforeEach(() => {
    storageEvents = new EventTarget();
    stopStorageSync = initSessionStorageSync(storageEvents);
  });

  afterEach(() => stopStorageSync());

  function changeStorage(key, newValue) {
    const storageArea = globalThis.localStorage;
    const oldValue = storageArea.getItem(key);
    if (newValue === null) storageArea.removeItem(key);
    else storageArea.setItem(key, newValue);
    storageEvents.dispatchEvent(
      Object.assign(new Event("storage"), {
        key,
        oldValue,
        newValue,
        storageArea,
      }),
    );
  }

  it.each([
    ["字符串 ID 请求超时", "超时", administrator],
    ["字符串 ID 请求迟到受理", "迟到受理", administrator],
    ["旧版数字 ID 请求超时", "超时", legacyAdministrator],
  ])("同一管理员跨标签轮换时，%s仍可确认原创建操作", async (_scenario, outcome, userInfo) => {
    const keys = [];
    let release;
    adapter.mockImplementation(async (config) => {
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.method !== "post") return history(config);
      keys.push(config.headers.get("Idempotency-Key"));
      if (keys.length > 1) return response(config, pending, 202);
      return new Promise((resolve, reject) => {
        release = () => {
          if (outcome === "超时")
            reject(new AxiosError("Synthetic timeout", "ECONNABORTED", config));
          else resolve(response(config, pending, 202));
        };
      });
    });
    startSession({ ...login, userInfo });
    await start();
    await reports.open();
    const first = reports.create();
    await settle();
    const epoch = getSessionEpoch();
    expect(release).toBeTypeOf("function");
    changeStorage(ACCESS_TOKEN_KEY, "synthetic-rotated");
    expect(getSessionEpoch()).toBe(epoch + 1);
    release();
    await first;
    expect(keys[0]).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
    expect(reports.visible.value).toBe(true);

    if (outcome === "超时") {
      expect(reports.canReplayCreate.value).toBe(true);
      expect(reports.actionError.value).toContain("重试上次提交");
      await reports.replayCreate();
      expect(keys).toEqual([keys[0], keys[0]]);
    } else {
      expect(keys).toHaveLength(1);
    }
    expect(reports.canReplayCreate.value).toBe(false);
    expect(reports.report.value).toMatchObject({ reportId: reportA, status: "GENERATING" });
  });

  it("同一管理员跨标签轮换后，失败报告重放超时重试的原键", async () => {
    const keys = [];
    adapter.mockImplementation(async (config) => {
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.method === "post") {
        keys.push(config.headers.get("Idempotency-Key"));
        if (keys.length === 1) throw new AxiosError("Synthetic timeout", "ECONNABORTED", config);
        return response(config, failed, 202);
      }
      if (config.url.endsWith("/ai-reports")) return history(config, failed);
      return response(config, failed);
    });
    startSession(login);
    await start();
    await reports.open();
    await settle();
    await reports.retry();
    expect(reports.canReplayRetry.value).toBe(true);
    changeStorage(ACCESS_TOKEN_KEY, "synthetic-rotated");
    expect(reports.visible.value).toBe(true);
    expect(reports.canReplayRetry.value).toBe(true);
    await reports.retry();
    expect(keys[0]).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
    expect(keys).toEqual([keys[0], keys[0]]);
    expect(reports.actionError.value).toContain("上次重试已受理");
    expect(reports.canReplayRetry.value).toBe(false);
  });

  it.each([
    ["sid 变化", () => changeStorage(SID_KEY, "synthetic-b")],
    [
      "用户变化",
      () =>
        changeStorage(USER_INFO_KEY, JSON.stringify({ ...administrator, id: "9007199254741003" })),
    ],
    [
      "旧版数字 ID 的用户变化",
      () =>
        changeStorage(USER_INFO_KEY, '{"id":9007199254741007,"role":"admin","roles":["admin"]}'),
      { ...login, userInfo: legacyAdministrator },
    ],
    [
      "缺少 sid 时的令牌轮换",
      () => changeStorage(ACCESS_TOKEN_KEY, "synthetic-rotated"),
      { ...login, sid: "" },
    ],
    [
      "角色变化",
      () => changeStorage(USER_INFO_KEY, JSON.stringify({ ...administrator, role: "super_admin" })),
    ],
    [
      "角色列表变化",
      () =>
        changeStorage(
          USER_INFO_KEY,
          JSON.stringify({ ...administrator, roles: ["admin", "scorer"] }),
        ),
    ],
    ["新登录", () => startSession({ ...login, token: "synthetic-new-login" })],
    [
      "退出",
      () => {
        globalThis.localStorage.removeItem(LEGACY_TOKEN_KEY);
        changeStorage(ACCESS_TOKEN_KEY, null);
      },
    ],
  ])("%s 时清除创建和重试的键，并丢弃旧请求回执", async (_event, change, initial = login) => {
    const retryKeys = [];
    let release;
    adapter.mockImplementation(async (config) => {
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.url.endsWith("/retry")) {
        retryKeys.push(config.headers.get("Idempotency-Key"));
        if (retryKeys.length > 1) return response(config, pending, 202);
        return new Promise((resolve) => {
          release = () => resolve(response(config, pending, 202));
        });
      }
      if (config.method === "post")
        throw new AxiosError("Synthetic timeout", "ECONNABORTED", config);
      if (config.url.endsWith("/ai-reports")) return history(config, failed);
      return response(config, failed);
    });
    startSession(initial);
    await start();
    await reports.open();
    await settle();
    await reports.create();
    const originalRetry = reports.retry();
    await settle();
    expect(reports.canReplayCreate.value).toBe(true);
    expect(reports.canReplayRetry.value).toBe(true);
    expect(release).toBeTypeOf("function");
    change();
    release();
    await originalRetry;
    expect(reports.visible.value).toBe(false);
    expect(reports.canReplayCreate.value).toBe(false);
    expect(reports.report.value).toBeNull();

    if (_event === "退出") startSession(login);
    await settle();
    await reports.open();
    await settle();
    expect(reports.canReplayRetry.value).toBe(false);
    const calls = adapter.mock.calls.length;
    await reports.replayCreate();
    expect(adapter).toHaveBeenCalledTimes(calls);
    await reports.retry();
    expect(retryKeys).toHaveLength(2);
    expect(retryKeys[0]).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
    expect(retryKeys[1]).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
    expect(retryKeys[1]).not.toBe(retryKeys[0]);
  });
});

describe("失败报告的重试恢复", () => {
  it.each(["history", "detail"])("从 %s 确认运行后，新一轮失败使用新键", async (source) => {
    const failed = resource(projectA, reportA, "FAILED", { retryable: true });
    const generating = resource(projectA, reportA);
    const keys = [];
    let release;
    let reopen = false;
    adapter.mockImplementation(async (config) => {
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.method === "post") {
        keys.push(config.headers.get("Idempotency-Key"));
        if (keys.length === 1)
          return new Promise((resolve) => {
            release = () => resolve(response(config, generating, 202));
          });
        return response(config, generating, 202);
      }
      if (config.url.endsWith("/ai-reports")) {
        return history(config, reopen && source === "history" ? generating : failed);
      }
      const item = reopen && source === "detail" ? generating : failed;
      reopen = false;
      return response(config, item);
    });
    await start();
    await reports.open();
    await settle();
    const first = reports.retry();
    await settle();
    expect(release).toBeTypeOf("function");
    reports.close();
    release();
    await first;

    reopen = true;
    await reports.open();
    await settle();
    await vi.advanceTimersByTimeAsync(3000);
    expect(reports.report.value).toMatchObject({ status: "FAILED", retryable: true });
    await reports.retry();
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it("重开已经再次失败时，只重放一次原请求并提示可开始新一轮", async () => {
    const failed = resource(projectA, reportA, "FAILED", { retryable: true });
    const keys = [];
    adapter.mockImplementation(async (config) => {
      if (config.url === "/ai/capabilities") return capabilities(config);
      if (config.method === "post") {
        keys.push(config.headers.get("Idempotency-Key"));
        if (keys.length === 1) throw new AxiosError("Synthetic timeout", "ECONNABORTED", config);
        return response(config, failed, 202);
      }
      if (config.url.endsWith("/ai-reports")) return history(config, failed);
      return response(config, failed);
    });
    await start();
    await reports.open();
    await settle();
    await reports.retry();
    reports.close();
    await reports.open();
    await settle();
    await reports.retry();
    expect(keys).toEqual([keys[0], keys[0]]);
    expect(reports.actionError.value).toContain("上次重试已受理");
    expect(reports.canReplayRetry.value).toBe(false);
    await reports.retry();
    expect(keys).toHaveLength(3);
    expect(keys[2]).not.toBe(keys[0]);
  });
});
