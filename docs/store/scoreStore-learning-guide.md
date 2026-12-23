# scoreStore：从评分页面理解 Pinia 两级缓存

> 本文是基于当前实现的代码学习文档，只解释行为，不修改生产代码。入口文件是 `src/stores/modules/scoreStore.js`。

## 1. 先用一句话理解

`scoreStore` 负责把“评分标准详情”和“某项目某小组的评分记录”缓存起来：先查内存，必要时查 `localStorage`，只有都没有可用数据时才请求后端。

它解决的不是“如何计算分数”，而是“评分页面如何更快、更少重复地拿到分数相关数据”。

## 2. 完整流程图

```text
页面/Composable
    │ 调用 fetchScoreStandard 或 getScoringRecordsCache
    ▼
scoreStore：规范 ID、生成缓存键、检查过期时间
    │
    ├─ L1：内存 Map 命中 ───────────────► 直接返回
    │
    ├─ L2：当前用户 localStorage 命中 ─► 恢复到 L1 后返回
    │
    └─ 未命中 ─► ScoringApi 请求后端
                    │
                    └─ 成功后写入 L1 + L2，再返回页面
```

评分标准和评分记录使用不同的缓存 Map 与不同的 TTL；评分标准还额外使用 Promise Map 处理并发去重。

## 3. 关键文件地图

| 文件 | 作用 |
| --- | --- |
| `src/stores/modules/scoreStore.js` | 缓存数据结构、TTL、用户隔离、读写和请求去重 |
| `src/api/scoring.js` | 评分标准详情、评分记录等 HTTP 请求封装 |
| `src/pages/normal/scoring/groups/components/ScoringForm.vue` | 打开评分表单时读取标准；提交成功后清理当前小组记录缓存 |
| `src/pages/normal/scoring/groups/composables/useGroupScoringRecords.js` | 加载小组记录、预热缓存、查看详情时优先读缓存 |
| `src/pages/normal/scoring/list/composables/useHandleInteract.js` | 进入评分页前预取项目详情和评分标准 |
| `src/stores/index.js` | 创建 Pinia 实例；应用启动时由入口挂载 |

首次提到入口文件的完整路径：`E:\A study\HTML\GameEvaluate-frontend\src\stores\modules\scoreStore.js`。

## 4. Store 里到底存了什么

### 4.1 三个 Map，各自职责不同

代码位置：`src/stores/modules/scoreStore.js` 第 11–18 行。

```js
export const useScoreStore = defineStore("scoreStore", () => {
  // 创建名为 scoreStore 的 Pinia Store，并使用 Setup Store 写法。
  const scoreStdsCache = new Map();
  // L1：评分标准缓存，键是标准 ID。
  const scoreStdRequestMap = new Map();
  // 正在进行的请求，键是标准 ID，值是对应的 Promise。
  const scoringRecordsCache = new Map();
  // L1：评分记录缓存，键是“项目 ID:小组 ID”。
```

缓存项不是直接存数据，而是存一个带时间信息的对象：

```js
{
  data: standardDetailOrRecords,
  fetchedAt: 现在写入缓存的时间戳,
  expiredAt: 过期时间戳
}
```

默认 TTL 在第 4–5 行定义：评分标准 60 分钟，评分记录 5 分钟。评分记录变化更频繁，因此保存时间更短。

### 4.2 两种键格式

代码位置：`scoreStore.js` 第 7–8、47–49 行和第 23–29 行。

```js
const SCORE_CACHE_STORAGE_PREFIX = "game-evaluate:score-cache:v1";
// localStorage 命名空间的版本前缀。

const buildStorageKey = (suffix) =>
  `${SCORE_CACHE_STORAGE_PREFIX}:${getCurrentUserId()}:${suffix}`;
// 把用户 ID 放进 key，形成每个用户独立的持久化缓存空间。

const makeRecordKey = (projectId, groupId) => {
  const pId = normalizeId(projectId); // 先规范化项目 ID。
  const gId = normalizeId(groupId); // 再规范化小组 ID。
  if (!pId || !gId) return null; // 任一 ID 无效，就不允许生成键。
  return `${pId}:${gId}`; // 例如项目 3、小组 8 变成 "3:8"。
};
```

最终的持久化 key 类似：

```text
game-evaluate:score-cache:v1:12:score-standards
game-evaluate:score-cache:v1:12:scoring-records
```

这里的 `12` 是当前用户 ID。没有可解析用户 ID 时使用 `guest`。这属于前端缓存隔离，不等于后端权限校验；真正的权限仍应由后端验证。

## 5. 初始化：L2 如何恢复成 L1

代码位置：`scoreStore.js` 第 110–138 行。

创建 Store 时会执行：

```js
ensureHydrated();       // 确认当前用户对应的 localStorage 命名空间，并加载有效缓存。
syncPersistedCaches();  // 清掉已过期项目，并把清理后的 Map 重新持久化。
```

`ensureHydrated` 每次公开方法调用前也会执行。它会重新计算当前用户的两个 storage key；如果用户发生切换，就清空旧用户的内存 Map，再加载新用户的数据。

`readCacheMapFromStorage` 读取的是 `Array.from(map.entries())` 的 JSON 形式，因此 localStorage 中实际是二维数组，而不是原生 `Map`。解析失败或顶层结构不是数组时，当前实现会移除对应 storage 项。

## 6. 读取评分标准：缓存命中、过期和请求去重

### 6.1 只读缓存的方法

代码位置：`scoreStore.js` 第 171–185 行。

```js
function getScoreStdCache(stdId, options = {}) {
  ensureHydrated(); // 先确保读的是当前用户的缓存空间。
  const { allowExpired = false } = options; // 默认不允许读取过期数据。
  const normalizedStdId = normalizeId(stdId); // 统一 "7" 和 7 的形式。
  if (!normalizedStdId) return null; // 无效 ID 直接视为未命中。

  const cacheEntry = scoreStdsCache.get(normalizedStdId) || null;
  if (!cacheEntry) return null; // L1 没有数据。

  if (!allowExpired && cacheEntry.expiredAt <= Date.now()) {
    // 读到过期数据时懒清理：现在删除，并同步 L2。
    scoreStdsCache.delete(normalizedStdId);
    writeCacheMapToStorage(currentScoreStdStorageKey, scoreStdsCache);
    return null; // 过期数据不能作为正常结果返回。
  }
  return cacheEntry.data; // 命中时只把业务数据交给页面。
}
```

`allowExpired: true` 只适合明确知道自己要读取旧数据的场景；普通页面读取应使用默认值 `false`。

### 6.2 推荐入口 `fetchScoreStandard`

代码位置：`scoreStore.js` 第 208–238 行。

```js
async function fetchScoreStandard(stdId, options = {}) {
  ensureHydrated(); // 每次请求前检查用户命名空间。
  const { forceRefresh = false, ttlMs = DEFAULT_SCORE_STANDARD_CACHE_TTL } = options;
  const normalizedStdId = normalizeId(stdId); // 拒绝无效标准 ID。
  if (!normalizedStdId) return null;

  if (!forceRefresh) {
    const cachedScoreStd = getScoreStdCache(normalizedStdId); // 优先读 L1/L2 已恢复的数据。
    if (cachedScoreStd) return cachedScoreStd; // 命中就不访问网络。
  }

  const pendingRequest = scoreStdRequestMap.get(normalizedStdId);
  if (pendingRequest) return pendingRequest; // 相同 ID 的并发调用共享同一个 Promise。

  const requestTask = ScoringApi.getScoringStandardsDetails(normalizedStdId)
    .then((response) => {
      if (response?.code !== 200 || !response?.data) {
        // 当前实现要求后端响应成功且有 data。
        throw new Error(response?.message || "获取评分标准详情失败");
      }
      setScoreStdCache(normalizedStdId, response.data, ttlMs); // 成功后回写两级缓存。
      return response.data; // 返回标准详情给调用方。
    })
    .finally(() => {
      scoreStdRequestMap.delete(normalizedStdId); // 成功或失败都释放“进行中”标记。
    });

  scoreStdRequestMap.set(normalizedStdId, requestTask); // 让后续并发调用找到这个 Promise。
  return requestTask;
}
```

注意：`forceRefresh` 会跳过已有缓存，但如果同一个标准已有正在进行的请求，后续调用仍会复用 `scoreStdRequestMap` 中的 Promise。这样避免同一时刻重复打接口。

## 7. 评分记录：按项目和小组精确缓存

代码位置：`scoreStore.js` 第 241–279 行。

评分记录的写入接口 `setScoringRecordsCache(projectId, groupId, records)` 会使用 `projectId:groupId` 作为键，并把记录包装成带 TTL 的缓存项。读取接口 `getScoringRecordsCache` 的行为和评分标准类似：无效 ID 返回 `null`，命中过期项就删除并同步 localStorage。

真实调用链位于 `useGroupScoringRecords.js` 第 108–145 行：

1. 用户点击“查看评分”时，先并行读取缓存和项目详情。
2. 项目详情用于找到 `standardId`，然后通过 `fetchScoreStandard` 获取评分标准。
3. 如果评分记录缓存命中，就直接填充详情弹窗。
4. 未命中时调用 `ScoringApi.getScoringRecord`，成功后写入缓存。

```js
const [cachedRecord, projectDetail] = await Promise.all([
  // Promise.resolve 让同步缓存读取也能参与 Promise.all。
  Promise.resolve(scoreStore.getScoringRecordsCache(currentProjectId, currentGroupId)),
  // 同时取得项目详情，后续需要从中拿 standardId。
  projectStore.fetchProjectDetails(currentProjectId),
]);

if (cachedRecord) {
  applyRecordDetails(cachedRecord); // 命中：直接使用缓存数据。
  showScoringDetailDialog.value = true; // 打开详情弹窗。
  return; // 不再请求评分记录接口。
}
```

清理支持三级粒度，位置在 `scoreStore.js` 第 281–311 行：不传参数清空全部；只传项目 ID 清空该项目下所有小组；传项目 ID 和小组 ID 只清空一条记录。

## 8. 为什么提交成功后必须清理

代码位置：`ScoringForm.vue` 第 215–234 行。

提交评分成功后，当前实现调用：

```js
scoreStore.clearScoringRecordsCache(projectId, groupId);
// 删除旧的项目-小组评分记录，避免详情弹窗继续显示旧结果。
emit('submit', { projectId, groupId, scores, totalScore: totalScore.value });
// 通知父组件更新界面状态。
emit('refresh');
// 通知父组件重新加载小组列表和评分状态。
```

这叫“失效缓存”策略：写操作完成后不猜测新记录的完整结构，而是先删除旧缓存，下次查看时再从后端拿最新数据。

另外，`useGroupScoringRecords.js` 第 55–65 行会把项目评分列表中的记录预热进缓存；第 147–150 行刷新项目时会清理该项目全部小组缓存，再重新加载。

## 9. 进入评分页前的预取

代码位置：`useHandleInteract.js` 第 22–41 行。

列表页点击开始评分时，先请求项目详情；如果列表行已经有 `standardId`，就与项目详情请求并行预取评分标准。页面导航最多等待 300ms，然后进入评分页。

这意味着 `ScoringForm.vue` 到达页面后再次调用 `fetchScoreStandard` 时，通常已经命中缓存，或者复用尚未完成的请求。

## 10. 容易误解的地方

1. `scoreStore` 不是后端缓存。刷新页面后能恢复的是 localStorage 中的副本，数据最终来源仍是后端。
2. `Map` 默认不会自动过期。这里通过每次读取检查 `expiredAt`，以及写入前的 `pruneExpiredEntries` 实现 TTL。
3. 用户隔离 key 不是授权。它只防止浏览器缓存串用户，不能代替接口鉴权和资源权限校验。
4. 评分标准有并发去重，评分记录当前没有对应的 request Map；评分记录主要依靠缓存和调用方的流程控制。
5. `getScoreStdCache` 是“只读缓存”，不会访问接口；需要“缓存未命中就请求”应调用 `fetchScoreStandard`。
6. `setScoringRecordsCache` 缓存的是调用方传入的记录对象；它不会自动从提交响应中推导完整记录。
7. `normalizeId` 要求 ID 是大于 0 的有限数字，因此 `0`、空值、非数字字符串都会被当成无效输入。

## 11. 最后用人的话复盘

学习这个 Store，可以按下面顺序记忆：

```text
先规范 ID
  → 确认当前用户的缓存空间
  → 查内存 Map
  → 过期就删
  → 没命中再查接口
  → 成功后写入带 expiredAt 的缓存项
  → 页面发生修改后主动清理旧缓存
```

如果你要在新页面使用它，最常见的写法是：

```js
const scoreStore = useScoreStore(); // 获取 Pinia Store 实例。
const standard = await scoreStore.fetchScoreStandard(standardId); // 自动处理缓存和请求。
const records = scoreStore.getScoringRecordsCache(projectId, groupId); // 只读取评分记录缓存。
```

建议下一步阅读 `ScoringForm.vue`，观察“项目详情 → standardId → 评分标准 → 表单指标”的数据链，再回头看 Store，会更容易理解每个缓存 API 为什么存在。
