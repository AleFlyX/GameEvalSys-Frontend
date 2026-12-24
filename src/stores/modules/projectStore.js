import { normalizeScoringId } from "@/utils/scoringStandard";
import { defineStore } from "pinia";
import { onScopeDispose } from "vue";
import { projectApi } from "@/api/project";
import {
  assertSameCacheIdentity,
  clearUserCacheStorage,
  getCacheStorageKey,
  getSessionCacheResetMode,
  readCacheEntriesFromStorage,
  resolveCacheIdentity,
  subscribeCacheSession,
  writeCacheEntriesToStorage,
} from "@/domain/cache/userCacheScope";

const DEFAULT_PROJECT_CACHE_TTL = 5 * 60 * 1000; // 5 minutes
// localStorage key: app + version + user + cache-type
const PROJECT_CACHE_STORAGE_PREFIX = "game-evaluate:project-cache:v1:";
const PROJECT_CACHE_STORAGE_SUFFIX = "project-details";

export const useProjectStore = defineStore("projectStore", () => {
  // L1 cache: in-memory Map (fastest read path)
  const projectDataCache = new Map();
  // Request de-duplication: same projectId concurrent calls share one Promise
  const projectRequestMap = new Map();
  // 当前内存缓存所属身份（含 session epoch）与 L2 存储 key
  let currentIdentity = null;
  let currentProjectStorageKey = "";

  const resolveTtlMs = (ttlMs, defaultTtlMs) => {
    const normalizedTtl = Number(ttlMs);
    return Number.isFinite(normalizedTtl) && normalizedTtl > 0
      ? normalizedTtl
      : defaultTtlMs;
  };

  const isCacheEntryValid = (cacheEntry) =>
    !!cacheEntry && Number(cacheEntry.expiredAt) > Date.now();

  const getProjectStorageKey = (identity) =>
    getCacheStorageKey(identity, PROJECT_CACHE_STORAGE_PREFIX, PROJECT_CACHE_STORAGE_SUFFIX);

  const clearMemoryCache = () => {
    projectDataCache.clear();
    projectRequestMap.clear();
  };

  const applyIdentity = (nextIdentity, options = {}) => {
    const { clearStorage = false, readStorage = true } = options;
    if (clearStorage) {
      clearUserCacheStorage();
    }
    clearMemoryCache();
    currentIdentity = nextIdentity;
    currentProjectStorageKey = getProjectStorageKey(nextIdentity);
    if (readStorage) {
      readCacheEntriesFromStorage(currentProjectStorageKey, projectDataCache, isCacheEntryValid);
      for (const [key, entry] of projectDataCache) {
        const id = normalizeScoringId(key);
        if (key === id) continue;
        projectDataCache.delete(key);
        if (id && !projectDataCache.has(id)) projectDataCache.set(id, entry);
      }
    }
  };

  const ensureHydrated = () => {
    const nextIdentity = resolveCacheIdentity();
    if (currentIdentity && currentIdentity.key === nextIdentity.key && currentIdentity.epoch === nextIdentity.epoch) {
      return;
    }
    applyIdentity(nextIdentity);
  };

  const writeCacheToStorage = () => {
    writeCacheEntriesToStorage(
      currentProjectStorageKey,
      projectDataCache,
      isCacheEntryValid,
      "project cache",
    );
  };

  const handleSessionEvent = (event) => {
    const mode = getSessionCacheResetMode(event);
    if (!mode) return;

    const nextIdentity = resolveCacheIdentity();
    if (mode === "clear" || mode === "login") {
      applyIdentity(nextIdentity, { clearStorage: true });
      return;
    }

    const identityChanged =
      !currentIdentity ||
      currentIdentity.key !== nextIdentity.key ||
      currentIdentity.epoch !== nextIdentity.epoch;
    if (!identityChanged) return;

    const namespaceChanged =
      !currentIdentity || currentIdentity.namespace !== nextIdentity.namespace;
    applyIdentity(nextIdentity, { clearStorage: mode === "external" && namespaceChanged });
  };

  function setProjectDetails(projectDetail, ttlMs = DEFAULT_PROJECT_CACHE_TTL) {
    ensureHydrated();
    const projectId = normalizeScoringId(projectDetail?.id);
    if (!projectId) return null;

    const effectiveTtlMs = resolveTtlMs(ttlMs, DEFAULT_PROJECT_CACHE_TTL);
    const fetchedAt = Date.now();
    projectDataCache.set(projectId, {
      data: projectDetail,
      fetchedAt,
      expiredAt: fetchedAt + effectiveTtlMs,
    });
    // Sync L1 -> L2（pending-user 仅内存）
    writeCacheToStorage();
    return projectDetail;
  }

  function readProjectCacheEntry(projectId) {
    ensureHydrated();
    const normalizedId = normalizeScoringId(projectId);
    if (!normalizedId) return null;
    return projectDataCache.get(normalizedId) || null;
  }

  function getProjectCacheEntry(projectId) {
    const normalizedId = normalizeScoringId(projectId);
    const cacheEntry = readProjectCacheEntry(normalizedId);
    if (cacheEntry && cacheEntry.expiredAt <= Date.now()) {
      // Lazy cleanup: remove expired entry when read
      projectDataCache.delete(normalizedId);
      writeCacheToStorage();
      return null;
    }
    return cacheEntry;
  }

  function isProjectCacheValid(projectId) {
    const cacheEntry = getProjectCacheEntry(projectId);
    return !!cacheEntry && cacheEntry.expiredAt > Date.now();
  }

  function getProjectDetails(projectId, options = {}) {
    const { allowExpired = false } = options;
    if (allowExpired) {
      const cacheEntry = readProjectCacheEntry(projectId);
      return cacheEntry ? cacheEntry.data : null;
    }
    const cacheEntry = getProjectCacheEntry(projectId);
    return cacheEntry ? cacheEntry.data : null;
  }

  function clearProjectCache(projectId) {
    ensureHydrated();
    if (projectId === undefined || projectId === null) {
      projectDataCache.clear();
      projectRequestMap.clear();
      writeCacheToStorage();
      return;
    }

    const normalizedId = normalizeScoringId(projectId);
    if (!normalizedId) return;
    projectDataCache.delete(normalizedId);
    projectRequestMap.delete(normalizedId);
    writeCacheToStorage();
  }

  async function fetchProjectDetails(projectId, options = {}) {
    ensureHydrated();
    const { forceRefresh = false, ttlMs = DEFAULT_PROJECT_CACHE_TTL } = options;
    const normalizedId = normalizeScoringId(projectId);
    if (!normalizedId) return null;

    if (!forceRefresh) {
      const cachedProject = getProjectDetails(normalizedId);
      // Cache hit: skip network
      if (cachedProject) return cachedProject;
    }

    const pendingRequest = projectRequestMap.get(normalizedId);
    // Same key currently loading: reuse inflight Promise
    if (pendingRequest) return pendingRequest;

    // 捕获发起请求时的缓存身份（含 session epoch）；响应晚到时若身份已变则丢弃，禁止回写
    const requestIdentity = resolveCacheIdentity();
    const requestTask = projectApi.getProjectDetail(normalizedId)
      .then((response) => {
        assertSameCacheIdentity(requestIdentity, "会话已变更，忽略过期的项目详情响应");
        if (response?.code !== 200 || !response?.data) {
          throw new Error(response?.message || "获取项目详情失败");
        }
        // Successful network response is written back into both L1/L2
        setProjectDetails(response.data, ttlMs);
        return response.data;
      })
      .catch((error) => {
        // 旧代际失败同样丢弃；其余失败原样抛出，不写入任何缓存
        assertSameCacheIdentity(requestIdentity, "会话已变更，忽略过期的项目详情响应");
        throw error;
      })
      .finally(() => {
        // 仅清理本次请求自己的去重条目，避免误删切换会话后新发起的请求
        if (projectRequestMap.get(normalizedId) === requestTask) {
          projectRequestMap.delete(normalizedId);
        }
      });

    projectRequestMap.set(normalizedId, requestTask);
    return requestTask;
  }

  // 订阅会话变化：登出/切换/多标签外部退出时重置缓存（不依赖 userStore，避免模块顶层创建 Store）
  const unsubscribeSession = subscribeCacheSession(handleSessionEvent);
  if (typeof onScopeDispose === "function") {
    onScopeDispose(() => {
      unsubscribeSession();
    });
  }

  ensureHydrated();
  writeCacheToStorage();

  return {
    DEFAULT_PROJECT_CACHE_TTL,
    projectDataCache,
    setProjectDetails,
    getProjectDetails,
    isProjectCacheValid,
    clearProjectCache,
    fetchProjectDetails,
  };
});
