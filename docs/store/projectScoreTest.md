```js
import { defineStore } from "pinia";
import { ref, reactive } from "vue";
import { projectApi } from "@/api/project";

// ================== 配置 ==================

const DEFAULT_TTL = 5 * 60 * 1000;
const MAX_CACHE_SIZE = 50;

const STORAGE_PREFIX = "game-evaluate:project-cache:v2";

// ================== Store ==================

export const useProjectStore = defineStore("projectStore", () => {
  // ================== 状态 ==================

  // 数据缓存
  const cache = reactive(new Map());

  // 请求状态
  const statusMap = reactive(new Map());

  // 请求控制器（用于取消请求）
  const abortMap = new Map();

  // 请求去重
  const requestMap = new Map();

  // ================== 工具函数 ==================

  const now = () => Date.now();

  const normalizeId = (id) => {
    const n = Number(id);
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  const isValid = (entry) => entry && entry.expiredAt > now();

  // ================== LRU 淘汰 ==================

  const touchCache = (key) => {
    const value = cache.get(key);
    if (!value) return;

    cache.delete(key);
    cache.set(key, value);
  };

  const evictIfNeeded = () => {
    if (cache.size <= MAX_CACHE_SIZE) return;

    const firstKey = cache.keys().next().value;
    cache.delete(firstKey);
  };

  // ================== 状态管理 ==================

  const setStatus = (key, patch) => {
    const prev = statusMap.get(key) || {
      loading: false,
      error: null,
    };

    statusMap.set(key, { ...prev, ...patch });
  };

  const getStatus = (key) => {
    return (
      statusMap.get(key) || {
        loading: false,
        error: null,
      }
    );
  };

  // ================== 缓存写入 ==================

  const setCache = (key, data, ttl = DEFAULT_TTL) => {
    const entry = {
      data,
      updatedAt: now(),
      expiredAt: now() + ttl,
    };

    cache.set(key, entry);

    touchCache(key);
    evictIfNeeded();
  };

  const getCache = (key) => {
    const entry = cache.get(key);
    if (!entry) return null;

    if (!isValid(entry)) {
      return entry; // 注意：这里允许返回 stale（给 SWR 用）
    }

    touchCache(key);
    return entry;
  };

  // ================== 请求取消 ==================

  const cancelRequest = (key) => {
    const controller = abortMap.get(key);
    if (controller) {
      controller.abort();
      abortMap.delete(key);
    }
  };

  // ================== 核心请求 ==================

  const fetchProject = async (projectId, options = {}) => {
    const {
      force = false,
      ttl = DEFAULT_TTL,
      swr = true, // 是否开启 SWR
    } = options;

    const key = normalizeId(projectId);
    if (!key) return null;

    const cached = getCache(key);

    // ================== 1. SWR：先返回旧数据 ==================
    if (cached && !force) {
      if (swr) {
        // 后台刷新
        revalidate(key, ttl);
      }

      return cached.data;
    }

    // ================== 2. 请求去重 ==================
    if (requestMap.get(key)) {
      return requestMap.get(key);
    }

    // ================== 3. 发起请求 ==================
    const controller = new AbortController();
    abortMap.set(key, controller);

    setStatus(key, { loading: true, error: null });

    const task = projectApi
      .getProjectDetail(key, { signal: controller.signal })
      .then((res) => {
        if (res?.code !== 200) {
          throw new Error(res?.message || "请求失败");
        }

        setCache(key, res.data, ttl);

        setStatus(key, { loading: false });

        return res.data;
      })
      .catch((err) => {
        if (err.name === "AbortError") return;

        setStatus(key, {
          loading: false,
          error: err.message,
        });

        throw err;
      })
      .finally(() => {
        requestMap.delete(key);
        abortMap.delete(key);
      });

    requestMap.set(key, task);

    return task;
  };

  // ================== SWR 后台刷新 ==================

  const revalidate = (key, ttl) => {
    if (requestMap.get(key)) return;

    fetchProject(key, {
      force: true,
      ttl,
      swr: false,
    });
  };

  // ================== 手动操作 ==================

  const invalidate = (key) => {
    cache.delete(key);
  };

  const clearAll = () => {
    cache.clear();
    statusMap.clear();
    requestMap.clear();
    abortMap.forEach((c) => c.abort());
    abortMap.clear();
  };

  // ================== 对外 API ==================

  return {
    fetchProject,
    getCache,
    getStatus,
    invalidate,
    clearAll,
    cancelRequest,
  };
});
```
