import { defineStore } from "pinia";
import { onScopeDispose } from "vue";
import { ScoringApi } from "@/api/scoring";
import { normalizeScoringId } from "@/utils/scoringStandard";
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

const DEFAULT_SCORE_STANDARD_CACHE_TTL = 60 * 60 * 1000; // 60 minutes
const DEFAULT_RECORD_CACHE_TTL = 5 * 60 * 1000; // 5 minutes
// localStorage key: app + version + user + cache-type
const SCORE_CACHE_STORAGE_PREFIX = "game-evaluate:score-cache:v1:";
const SCORE_STD_STORAGE_SUFFIX = "score-standards";
const SCORE_RECORD_STORAGE_SUFFIX = "scoring-records";

export const useScoreStore = defineStore("scoreStore", () => {
  // L1 caches: memory maps used directly by business pages
  const scoreStdsCache = new Map();
  const scoreStdRequestMap = new Map();
  const scoringRecordsCache = new Map();
  // 当前内存缓存所属身份（含 session epoch）与 L2 存储 key
  let currentIdentity = null;
  let currentScoreStdStorageKey = "";
  let currentScoreRecordStorageKey = "";

  const normalizeId = (id) => {
    const normalizedId = Number(id);
    return Number.isFinite(normalizedId) && normalizedId > 0 ? normalizedId : null;
  };

  const makeRecordKey = (projectId, groupId) => {
    const pId = normalizeId(projectId);
    const gId = normalizeId(groupId);
    if (!pId || !gId) return null;
    return `${pId}:${gId}`;
  };

  const resolveTtlMs = (ttlMs, defaultTtlMs) => {
    const normalizedTtl = Number(ttlMs);
    return Number.isFinite(normalizedTtl) && normalizedTtl > 0
      ? normalizedTtl
      : defaultTtlMs;
  };

  const isCacheEntryValid = (cacheEntry) =>
    !!cacheEntry && Number(cacheEntry.expiredAt) > Date.now();

  const getScoreStdStorageKey = (identity) =>
    getCacheStorageKey(identity, SCORE_CACHE_STORAGE_PREFIX, SCORE_STD_STORAGE_SUFFIX);

  const getScoreRecordStorageKey = (identity) =>
    getCacheStorageKey(identity, SCORE_CACHE_STORAGE_PREFIX, SCORE_RECORD_STORAGE_SUFFIX);

  const clearMemoryCaches = () => {
    scoreStdsCache.clear();
    scoringRecordsCache.clear();
    scoreStdRequestMap.clear();
  };

  /**
   * 切换内存缓存到指定身份并（按需）从 L2 重新加载
   * - clearStorage: 先清理全部已登记的用户缓存持久化 key（登出/登录/切换账号）
   * - readStorage: 从当前身份的 L2 加载未过期条目
   */
  const applyIdentity = (nextIdentity, options = {}) => {
    const { clearStorage = false, readStorage = true } = options;
    if (clearStorage) {
      clearUserCacheStorage();
    }
    clearMemoryCaches();
    currentIdentity = nextIdentity;
    currentScoreStdStorageKey = getScoreStdStorageKey(nextIdentity);
    currentScoreRecordStorageKey = getScoreRecordStorageKey(nextIdentity);
    if (readStorage) {
      readCacheEntriesFromStorage(currentScoreStdStorageKey, scoreStdsCache, isCacheEntryValid);
      // L2 entries persisted before string IDs were introduced used numeric keys.
      for (const [key, entry] of scoreStdsCache) {
        const normalized = normalizeScoringId(key);
        if (normalized === key) continue;
        scoreStdsCache.delete(key);
        if (normalized && !scoreStdsCache.has(normalized)) scoreStdsCache.set(normalized, entry);
      }
      readCacheEntriesFromStorage(
        currentScoreRecordStorageKey,
        scoringRecordsCache,
        isCacheEntryValid,
      );
    }
  };

  const ensureHydrated = () => {
    const nextIdentity = resolveCacheIdentity();
    if (currentIdentity && currentIdentity.key === nextIdentity.key && currentIdentity.epoch === nextIdentity.epoch) {
      return;
    }
    // 用户/会话变化：切换命名空间并从 L2 重新加载（不在此处清空旧用户持久化，由会话事件负责）
    applyIdentity(nextIdentity);
  };

  const writeCacheMapToStorage = (storageKey, cacheMap, label) => {
    writeCacheEntriesToStorage(storageKey, cacheMap, isCacheEntryValid, label);
  };

  const syncPersistedCaches = () => {
    writeCacheMapToStorage(currentScoreStdStorageKey, scoreStdsCache, "score standards cache");
    writeCacheMapToStorage(currentScoreRecordStorageKey, scoringRecordsCache, "scoring records cache");
  };

  /**
   * 响应会话变化（登出/登录/切换/多标签外部退出/资料水合）
   * - clear：清空内存与全部用户缓存持久化（登出/会话清理/外部退出）
   * - login：清空旧用户与 guest 持久化，切换到新会话身份
   * - external：跨标签 token 变化；命名空间变化时清空持久化，否则仅重置内存并重载当前用户 L2
   * - profile：userInfo.id 水合；仅当身份变化时切换内存命名空间
   */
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

  /**
   * 设置打分标准缓存
   * @param {Number|String} stdId
   * @param {Object} standardDetail
   * @param {Number} ttlMs
   */
  function setScoreStdCache(stdId, standardDetail, ttlMs = DEFAULT_SCORE_STANDARD_CACHE_TTL) {
    ensureHydrated();
    const normalizedStdId = normalizeScoringId(stdId);
    if (!normalizedStdId) return null;

    const effectiveTtlMs = resolveTtlMs(ttlMs, DEFAULT_SCORE_STANDARD_CACHE_TTL);

    const fetchedAt = Date.now();
    scoreStdsCache.set(normalizedStdId, {
      data: standardDetail,
      fetchedAt,
      expiredAt: fetchedAt + effectiveTtlMs,
    });
    // Sync to L2 persistence（pending-user 仅内存）
    writeCacheMapToStorage(currentScoreStdStorageKey, scoreStdsCache, "score standards cache");
    return standardDetail;
  }

  function getScoreStdCacheEntry(stdId) {
    ensureHydrated();
    const normalizedStdId = normalizeScoringId(stdId);
    if (!normalizedStdId) return null;
    return scoreStdsCache.get(normalizedStdId) || null;
  }

  function getScoreStdCache(stdId, options = {}) {
    ensureHydrated();
    const { allowExpired = false } = options;
    const normalizedStdId = normalizeScoringId(stdId);
    if (!normalizedStdId) return null;
    const cacheEntry = scoreStdsCache.get(normalizedStdId) || null;
    if (!cacheEntry) return null;
    if (!allowExpired && cacheEntry.expiredAt <= Date.now()) {
      // Lazy cleanup on read
      scoreStdsCache.delete(normalizedStdId);
      writeCacheMapToStorage(currentScoreStdStorageKey, scoreStdsCache, "score standards cache");
      return null;
    }
    return cacheEntry.data;
  }

  function isScoreStdCacheValid(stdId) {
    const cacheEntry = getScoreStdCacheEntry(stdId);
    return !!cacheEntry && cacheEntry.expiredAt > Date.now();
  }

  function clearScoreStdCache(stdId) {
    ensureHydrated();
    if (stdId === undefined || stdId === null) {
      scoreStdsCache.clear();
      scoreStdRequestMap.clear();
      writeCacheMapToStorage(currentScoreStdStorageKey, scoreStdsCache, "score standards cache");
      return;
    }

    const normalizedStdId = normalizeScoringId(stdId);
    if (!normalizedStdId) return;
    scoreStdsCache.delete(normalizedStdId);
    scoreStdRequestMap.delete(normalizedStdId);
    writeCacheMapToStorage(currentScoreStdStorageKey, scoreStdsCache, "score standards cache");
  }

  async function fetchScoreStandard(stdId, options = {}) {
    ensureHydrated();
    const { forceRefresh = false, ttlMs = DEFAULT_SCORE_STANDARD_CACHE_TTL } = options;
    const normalizedStdId = normalizeScoringId(stdId);
    if (!normalizedStdId) return null;

    if (!forceRefresh) {
      const cachedScoreStd = getScoreStdCache(normalizedStdId);
      // Cache hit: no API call
      if (cachedScoreStd) return cachedScoreStd;
    }

    const pendingRequest = scoreStdRequestMap.get(normalizedStdId);
    // De-duplicate concurrent same-key requests
    if (pendingRequest) return pendingRequest;

    // 捕获发起请求时的缓存身份（含 session epoch）；响应晚到时若身份已变则丢弃，禁止回写
    const requestIdentity = resolveCacheIdentity();
    const requestTask = ScoringApi.getScoringStandardsDetails(normalizedStdId)
      .then((response) => {
        assertSameCacheIdentity(requestIdentity, "会话已变更，忽略过期的打分标准响应");
        if (response?.code !== 200 || !response?.data) {
          throw new Error(response?.message || "获取打分标准详情失败");
        }
        // Write-back into both memory and localStorage
        setScoreStdCache(normalizedStdId, response.data, ttlMs);
        return response.data;
      })
      .catch((error) => {
        // 旧代际失败同样丢弃；其余失败原样抛出，不写入任何缓存
        assertSameCacheIdentity(requestIdentity, "会话已变更，忽略过期的打分标准响应");
        throw error;
      })
      .finally(() => {
        // 仅清理本次请求自己的去重条目，避免误删切换会话后新发起的请求
        if (scoreStdRequestMap.get(normalizedStdId) === requestTask) {
          scoreStdRequestMap.delete(normalizedStdId);
        }
      });

    scoreStdRequestMap.set(normalizedStdId, requestTask);
    return requestTask;
  }

  function setScoringRecordsCache(
    projectId,
    groupId,
    records,
    ttlMs = DEFAULT_RECORD_CACHE_TTL
  ) {
    ensureHydrated();
    const recordKey = makeRecordKey(projectId, groupId);
    if (!recordKey) return null;

    const effectiveTtlMs = resolveTtlMs(ttlMs, DEFAULT_RECORD_CACHE_TTL);

    const fetchedAt = Date.now();
    scoringRecordsCache.set(recordKey, {
      data: records,
      fetchedAt,
      expiredAt: fetchedAt + effectiveTtlMs,
    });
    // Sync to L2 persistence（pending-user 仅内存）
    writeCacheMapToStorage(
      currentScoreRecordStorageKey,
      scoringRecordsCache,
      "scoring records cache",
    );
    return records;
  }

  function getScoringRecordsCache(projectId, groupId, options = {}) {
    ensureHydrated();
    const { allowExpired = false } = options;
    const recordKey = makeRecordKey(projectId, groupId);
    if (!recordKey) return null;

    const cacheEntry = scoringRecordsCache.get(recordKey);
    if (!cacheEntry) return null;
    if (!allowExpired && cacheEntry.expiredAt <= Date.now()) {
      // Lazy cleanup on read
      scoringRecordsCache.delete(recordKey);
      writeCacheMapToStorage(
        currentScoreRecordStorageKey,
        scoringRecordsCache,
        "scoring records cache",
      );
      return null;
    }
    return cacheEntry.data;
  }

  function clearScoringRecordsCache(projectId, groupId) {
    ensureHydrated();
    if (projectId === undefined || projectId === null) {
      scoringRecordsCache.clear();
      writeCacheMapToStorage(
        currentScoreRecordStorageKey,
        scoringRecordsCache,
        "scoring records cache",
      );
      return;
    }

    const normalizedProjectId = normalizeId(projectId);
    if (!normalizedProjectId) return;

    if (groupId === undefined || groupId === null) {
      // projectId only: clear all group-level caches under this project
      const projectKeyPrefix = `${normalizedProjectId}:`;
      for (const key of scoringRecordsCache.keys()) {
        if (key.startsWith(projectKeyPrefix)) {
          scoringRecordsCache.delete(key);
        }
      }
      writeCacheMapToStorage(
        currentScoreRecordStorageKey,
        scoringRecordsCache,
        "scoring records cache",
      );
      return;
    }

    const recordKey = makeRecordKey(normalizedProjectId, groupId);
    if (!recordKey) return;
    scoringRecordsCache.delete(recordKey);
    writeCacheMapToStorage(
      currentScoreRecordStorageKey,
      scoringRecordsCache,
      "scoring records cache",
    );
  }

  // 订阅会话变化：登出/切换/多标签外部退出时重置缓存（避免依赖 userStore，避免循环导入）
  const unsubscribeSession = subscribeCacheSession(handleSessionEvent);
  if (typeof onScopeDispose === "function") {
    onScopeDispose(() => {
      unsubscribeSession();
    });
  }

  // store 创建时就同步一次当前用户的持久化缓存
  ensureHydrated();
  // Also normalize storage content (remove expired entries and rewrite)
  syncPersistedCaches();

  return {
    DEFAULT_SCORE_STANDARD_CACHE_TTL,
    DEFAULT_RECORD_CACHE_TTL,
    scoreStdsCache,
    scoringRecordsCache,
    setScoreStdCache,
    getScoreStdCache,
    isScoreStdCacheValid,
    clearScoreStdCache,
    fetchScoreStandard,
    setScoringRecordsCache,
    getScoringRecordsCache,
    clearScoringRecordsCache,
  };
});
