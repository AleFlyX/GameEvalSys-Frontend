## README

- L1 + L2 缓存设计（内存 + localStorage）
- 缓存 TTL 控制
- 按用户隔离缓存（很专业）
- 请求去重（Promise 复用）
- 惰性删除 + 主动清理
- SSR 安全处理
- 数据损坏兜底

实现了一个基于 Pinia 的缓存型 Store，专门用于管理项目详情数据。它通过 内存（L1） + localStorage（L2） 两级缓存提升性能，同时通过请求去重避免并发重复请求，并实现了用户隔离，确保不同用户的数据不会互相干扰。

## 一。整体结构

```js
export const useProjectStore = defineStore("projectStore", () => {
  // 内部状态（私有）
  const projectDataCache = new Map();      // L1 内存缓存
  const projectRequestMap = new Map();     // 请求去重映射
  let currentProjectStorageKey = "";       // 当前用户的 localStorage key

  // 辅助函数（工具、缓存读写、过期清理等）

  // 对外暴露的方法
  return { setProjectDetails, getProjectDetails, isProjectCacheValid, clearProjectCache, fetchProjectDetails, ... };
});
```

- 使用 Composition API 风格定义 Store。
- 所有缓存逻辑、请求逻辑封装在闭包内，对外仅暴露必要方法。
- 缓存条目结构：`{ data, fetchedAt, expiredAt }`。

---

## 二、缓存策略（L1 + L2）

| 层级 | 存储介质       | 作用                          |
| ---- | -------------- | ----------------------------- |
| L1   | `Map`          | 极速读取，进程内共享          |
| L2   | `localStorage` | 跨页面/刷新持久化，按用户隔离 |

- **写操作**：`setProjectDetails` 更新 L1 后立即调用 `writeCacheToStorage` 同步至 L2。
- **读操作**：`getProjectCacheEntry` 先确保用户隔离（`ensureHydrated`），再从 L1 读取，并自动清理过期项。
- **初始化**：根据当前用户构建存储键，从 L2 加载未过期的条目到 L1。

**优点**：兼顾速度和持久化，刷新页面后缓存仍有效，减少网络请求。  
**注意**：每次写入都会序列化整个 Map，若缓存项目数量过多可能影响性能，但当前场景下项目数量有限，可接受。

---

## 三、用户隔离与存储键

- **存储键**：`game-evaluate:project-cache:v1:${userId}:project-details`
- **userId 获取**：从 `localStorage.userInfo` 中解析 `id`，若未登录或解析失败则使用 `"guest"`。
- **切换用户**：`ensureHydrated` 检查当前键是否变化，若变化则清空 L1 和请求映射，并重新从 L2 加载新用户的缓存。
- **实现**：所有读写缓存的方法（`set/get`）都会调用 `ensureHydrated` 确保当前命名空间正确。

**优点**：不同用户数据完全隔离，避免串号风险。  
**注意**：`getCurrentUserId` 每次调用都会读取并解析 `userInfo`，频繁调用可能稍有开销，但影响极小。

---

## 四、请求去重

```javascript
const projectRequestMap = new Map(); // key: projectId, value: Promise

async function fetchProjectDetails(projectId, options) {
  // ...
  const pendingRequest = projectRequestMap.get(normalizedId);
  if (pendingRequest) return pendingRequest;

  const requestTask = projectApi.getProjectDetail(normalizedId)
    .then(...)
    .finally(() => projectRequestMap.delete(normalizedId));
  projectRequestMap.set(normalizedId, requestTask);
  return requestTask;
}
```

- 当同一个 `projectId` 有并发请求时，后续调用会直接返回同一个 Promise，避免重复网络请求。
- 请求完成后（无论成功失败）都会从 Map 中移除，保证下次可以重新发起。
- 用户切换时会清空此 Map，避免跨用户数据混乱。

**优点**：有效防止短时间内重复请求，节省资源和网络开销。

---

## 五、过期策略

- **默认 TTL**：`5 * 60 * 1000` 毫秒（5 分钟）。
- **过期判断**：`cacheEntry.expiredAt > Date.now()`。
- **主动清理**：
  - 读取时（`getProjectCacheEntry`）发现过期则删除并返回 `null`。
  - 写入时（`writeCacheToStorage`）调用 `pruneExpiredEntries` 清理 L1 过期项，再序列化写入 L2。
- **可选参数**：`allowExpired` 允许返回过期数据（如用于展示过期缓存+后台刷新）。

**优点**：自动过期，避免使用陈旧数据。  
**注意**：`pruneExpiredEntries` 只在写入时执行，若长期无写入，过期项会留存在 L1 中，直到被读取时才清理，但不会影响功能。

---

## 六、主要方法解析

| 方法                                      | 作用                               | 关键逻辑                                      |
| ----------------------------------------- | ---------------------------------- | --------------------------------------------- |
| `setProjectDetails(projectDetail, ttlMs)` | 将项目详情写入缓存                 | 标准化 id → 存入 L1 → 写入 L2                 |
| `getProjectDetails(projectId, options)`   | 获取缓存的项目详情                 | 返回缓存数据，支持 `allowExpired`             |
| `isProjectCacheValid(projectId)`          | 判断缓存是否有效（未过期）         | 内部调用 `getProjectCacheEntry`               |
| `clearProjectCache(projectId)`            | 清除指定或全部缓存                 | 同时清理 L1 和请求映射，并同步 L2             |
| `fetchProjectDetails(projectId, options)` | 获取项目详情（优先缓存，无则网络） | 支持 `forceRefresh`、请求去重、成功后自动缓存 |

---

## 七、设计亮点

1. **两级缓存 + 自动过期**：兼顾速度与持久化，且过期策略统一。
2. **用户隔离**：存储键包含用户 ID，切换用户自动切换缓存空间。
3. **请求去重**：并发请求复用 Promise，减少无用网络调用。
4. **惰性加载**：`ensureHydrated` 按需初始化，避免启动时读取无关用户数据。
5. **健壮性**：多处 `try-catch` 处理 JSON 解析失败、localStorage 不可用等情况。

---

## 八、潜在问题与改进建议

1. **频繁全量序列化**
   - 问题：每次写入（`setProjectDetails`）都会对整个 Map 进行 `JSON.stringify`，如果缓存条目较多或数据较大，可能造成性能瓶颈。
   - 改进：可考虑仅将变更的条目写入 L2，或使用 `IndexedDB` 替代 localStorage，支持增量更新。

2. **`writeCacheToStorage` 在初始化时被调用**
   - 问题：Store 初始化时调用了 `ensureHydrated()` 和 `writeCacheToStorage()`，但此时缓存为空，会尝试删除存储键（如果存在），可能多余。
   - 改进：可在 `ensureHydrated` 中完成加载后，仅在缓存变化时再调用写入。

3. **`allowExpired` 逻辑未完全体现**
   - 当前 `getProjectDetails` 中若 `allowExpired` 为 `true`，即使过期也会返回数据，但调用方可能期望同时触发后台刷新。目前未提供自动刷新机制。
   - 改进：可返回数据的同时提供一个 `isExpired` 标识，或增加 `fetchIfExpired` 选项。

4. **直接暴露 `projectDataCache`**
   - 问题：返回对象中包含了 `projectDataCache`，外部可能直接修改，破坏封装性。
   - 改进：仅暴露必要方法，或使用 `readonly` 包装。

5. **`getCurrentUserId` 依赖 `localStorage`**
   - 问题：如果用户信息存储在其他地方（如 Vuex/Pinia），此方法就无法同步，导致缓存键不变。
   - 改进：可将用户 ID 作为参数传入或从外部状态获取，避免耦合 localStorage 结构。

---

## 九、总结

该 Store 是一个设计完善的缓存层实现，适用于**项目详情这类读多写少、对实时性要求不高**的数据场景。它巧妙利用了 Pinia 的响应式能力，结合内存和持久化缓存，大幅提升了应用体验。虽然存在少量可优化之处，但整体逻辑清晰、健壮性良好，可作为项目中类似缓存需求的参考模板。

```js
import { defineStore } from "pinia";
import { projectApi } from "@/api/project";

// ================== 常量定义 ==================

// 默认缓存时间：5分钟（单位 ms）
const DEFAULT_PROJECT_CACHE_TTL = 5 * 60 * 1000;

// localStorage key 设计：应用 + 版本 + 用户 + 缓存类型
const PROJECT_CACHE_STORAGE_PREFIX = "game-evaluate:project-cache:v1";
const PROJECT_CACHE_STORAGE_SUFFIX = "project-details";

export const useProjectStore = defineStore("projectStore", () => {
  // ================== L1 缓存（内存级） ==================

  /**
   * 项目缓存 Map
   * key: projectId
   * value: {
   *   data: 项目详情,
   *   fetchedAt: 拉取时间,
   *   expiredAt: 过期时间
   * }
   */
  const projectDataCache = new Map();

  /**
   * 请求去重 Map（防止并发重复请求）
   * key: projectId
   * value: Promise
   */
  const projectRequestMap = new Map();

  /**
   * 当前用户的 localStorage key（按用户隔离缓存）
   */
  let currentProjectStorageKey = "";

  // ================== 工具函数 ==================

  /**
   * 规范化 projectId
   * - 转为 number
   * - 必须是正整数
   */
  const normalizeProjectId = (projectId) => {
    const id = Number(projectId);
    return Number.isFinite(id) && id > 0 ? id : null;
  };

  /**
   * 判断是否可使用 localStorage（SSR 兼容）
   */
  const canUseStorage = () =>
    typeof window !== "undefined" && typeof window.localStorage !== "undefined";

  /**
   * 获取当前用户 ID（用于缓存隔离）
   */
  const getCurrentUserId = () => {
    if (!canUseStorage()) return "guest";
    try {
      const userInfoText = window.localStorage.getItem("userInfo");
      const userInfo = userInfoText ? JSON.parse(userInfoText) : null;
      const userId = normalizeProjectId(userInfo?.id);
      return userId ? String(userId) : "guest";
    } catch {
      return "guest";
    }
  };

  /**
   * 构建 localStorage key
   * 格式：prefix:userId:suffix
   */
  const buildStorageKey = () =>
    `${PROJECT_CACHE_STORAGE_PREFIX}:${getCurrentUserId()}:${PROJECT_CACHE_STORAGE_SUFFIX}`;

  /**
   * 判断缓存是否有效（未过期）
   */
  const isCacheEntryValid = (cacheEntry) =>
    !!cacheEntry && Number(cacheEntry.expiredAt) > Date.now();

  /**
   * 清理内存中过期缓存（惰性清理）
   */
  const pruneExpiredEntries = () => {
    for (const [cacheKey, cacheEntry] of projectDataCache.entries()) {
      if (!isCacheEntryValid(cacheEntry)) {
        projectDataCache.delete(cacheKey);
      }
    }
  };

  // ================== L2 缓存（localStorage） ==================

  /**
   * 从 localStorage 读取缓存到内存（L2 -> L1）
   */
  const readCacheFromStorage = (storageKey) => {
    if (!canUseStorage()) return;

    const rawText = window.localStorage.getItem(storageKey);
    if (!rawText) return;

    try {
      const parsed = JSON.parse(rawText);

      // 必须是 [key, value][] 结构
      if (!Array.isArray(parsed)) {
        window.localStorage.removeItem(storageKey);
        return;
      }

      parsed.forEach((item) => {
        if (!Array.isArray(item) || item.length !== 2) return;

        const [cacheKey, cacheEntry] = item;

        // 只加载未过期的数据
        if (isCacheEntryValid(cacheEntry)) {
          projectDataCache.set(cacheKey, cacheEntry);
        }
      });
    } catch {
      // 数据损坏直接清掉
      window.localStorage.removeItem(storageKey);
    }
  };

  /**
   * 将内存缓存写入 localStorage（L1 -> L2）
   */
  const writeCacheToStorage = () => {
    if (!canUseStorage()) return;

    // 写入前先清理过期数据
    pruneExpiredEntries();

    if (!currentProjectStorageKey) return;

    // 如果没有数据，直接删除 storage
    if (projectDataCache.size === 0) {
      window.localStorage.removeItem(currentProjectStorageKey);
      return;
    }

    try {
      // Map 转数组再序列化
      window.localStorage.setItem(
        currentProjectStorageKey,
        JSON.stringify(Array.from(projectDataCache.entries())),
      );
    } catch (error) {
      console.warn("write project cache to localStorage failed:", error);
    }
  };

  /**
   * 确保缓存已根据当前用户初始化（关键函数）
   * - 用户切换时自动隔离缓存
   */
  const ensureHydrated = () => {
    const nextStorageKey = buildStorageKey();

    // key 未变化，无需处理
    if (nextStorageKey === currentProjectStorageKey) return;

    // 用户变化或首次初始化
    projectDataCache.clear();
    projectRequestMap.clear();

    currentProjectStorageKey = nextStorageKey;

    // 从 localStorage 恢复缓存
    readCacheFromStorage(currentProjectStorageKey);
  };

  // ================== 缓存写入 ==================

  /**
   * 写入项目详情缓存（同时写 L1 + L2）
   */
  function setProjectDetails(projectDetail, ttlMs = DEFAULT_PROJECT_CACHE_TTL) {
    ensureHydrated();

    const projectId = normalizeProjectId(projectDetail?.id);
    if (!projectId) return null;

    const fetchedAt = Date.now();

    projectDataCache.set(projectId, {
      data: projectDetail,
      fetchedAt,
      expiredAt: fetchedAt + ttlMs,
    });

    // 同步到 localStorage
    writeCacheToStorage();

    return projectDetail;
  }

  // ================== 缓存读取 ==================

  /**
   * 获取缓存条目（包含元信息）
   */
  function getProjectCacheEntry(projectId) {
    ensureHydrated();

    const normalizedId = normalizeProjectId(projectId);
    if (!normalizedId) return null;

    const cacheEntry = projectDataCache.get(normalizedId) || null;

    // 如果已过期，顺便删除（惰性删除）
    if (cacheEntry && cacheEntry.expiredAt <= Date.now()) {
      projectDataCache.delete(normalizedId);
      writeCacheToStorage();
      return null;
    }

    return cacheEntry;
  }

  /**
   * 判断缓存是否有效
   */
  function isProjectCacheValid(projectId) {
    const cacheEntry = getProjectCacheEntry(projectId);
    return !!cacheEntry && cacheEntry.expiredAt > Date.now();
  }

  /**
   * 获取项目详情（仅数据，不含元信息）
   */
  function getProjectDetails(projectId, options = {}) {
    const { allowExpired = false } = options;

    const cacheEntry = getProjectCacheEntry(projectId);
    if (!cacheEntry) return null;

    // 默认不返回过期数据
    if (!allowExpired && cacheEntry.expiredAt <= Date.now()) return null;

    return cacheEntry.data;
  }

  // ================== 缓存清理 ==================

  /**
   * 清理缓存
   * - 不传 id：清空全部
   * - 传 id：删除单个
   */
  function clearProjectCache(projectId) {
    ensureHydrated();

    if (projectId === undefined || projectId === null) {
      projectDataCache.clear();
      projectRequestMap.clear();
      writeCacheToStorage();
      return;
    }

    const normalizedId = normalizeProjectId(projectId);
    if (!normalizedId) return;

    projectDataCache.delete(normalizedId);
    projectRequestMap.delete(normalizedId);

    writeCacheToStorage();
  }

  // ================== 请求 + 缓存策略 ==================

  /**
   * 获取项目详情（核心方法）
   *
   * 特性：
   * - ✅ 缓存优先
   * - ✅ 请求去重（防止并发重复请求）
   * - ✅ 自动写缓存
   * - ✅ 支持强制刷新
   */
  async function fetchProjectDetails(projectId, options = {}) {
    ensureHydrated();

    const { forceRefresh = false, ttlMs = DEFAULT_PROJECT_CACHE_TTL } = options;

    const normalizedId = normalizeProjectId(projectId);
    if (!normalizedId) return null;

    // ===== 1. 优先走缓存 =====
    if (!forceRefresh) {
      const cachedProject = getProjectDetails(normalizedId);

      if (cachedProject) return cachedProject;
    }

    // ===== 2. 请求去重 =====
    const pendingRequest = projectRequestMap.get(normalizedId);

    if (pendingRequest) return pendingRequest;

    // ===== 3. 发起请求 =====
    const requestTask = projectApi
      .getProjectDetail(normalizedId)
      .then((response) => {
        if (response?.code !== 200 || !response?.data) {
          throw new Error(response?.message || "获取项目详情失败");
        }

        // 写入缓存
        setProjectDetails(response.data, ttlMs);

        return response.data;
      })
      .finally(() => {
        // 请求结束后清理
        projectRequestMap.delete(normalizedId);
      });

    // 记录请求（用于去重）
    projectRequestMap.set(normalizedId, requestTask);

    return requestTask;
  }

  // ================== 初始化 ==================

  // 初始化时同步一次缓存
  ensureHydrated();
  writeCacheToStorage();

  // ================== 对外暴露 ==================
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
```
