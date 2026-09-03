# scoreStore：从 API 到两级缓存

> 本文只讲解现有实现，不修改生产代码。目标读者是刚接触 Pinia、缓存和 Promise 请求去重的开发者。

## 1. 先用一句话理解

`scoreStore` 把评分标准和评分记录放进内存缓存，并同步到按用户区分的 `localStorage`，从而减少重复请求，同时避免不同用户读到彼此的缓存。[VERIFY: src/stores/modules/scoreStore.js:11-18]

## 2. 完整流程

```text
页面调用 fetchScoreStandard
  -> ensureHydrated 切换/恢复当前用户缓存
  -> 先查内存缓存
  -> 命中则直接返回
  -> 未命中则复用进行中的请求，或调用 ScoringApi
  -> 成功后写入内存 + localStorage
  -> finally 删除进行中的请求标记
```

评分记录的流程类似，但 `scoreStore` 当前只实现 `set/get/clear`，没有在本文件中封装获取记录的 API 调用。

## 3. 关键文件地图

| 文件 | 作用 |
| --- | --- |
| `src/stores/modules/scoreStore.js` | Pinia setup store；缓存、过期、用户隔离和请求去重 |
| `src/api/scoring.js` | 评分相关 HTTP 封装；评分标准详情接口位于 11-13 行 |

## 4. 缓存里到底存什么

评分标准使用 `stdId` 作为 key；评分记录使用 `projectId:groupId` 作为 key。每一项都保存 `data`、写入时间 `fetchedAt` 和过期时间 `expiredAt`（[scoreStore.js](../../src/stores/modules/scoreStore.js) 20-37、146-161、241-261 行）。

默认 TTL 是评分标准 60 分钟、评分记录 5 分钟（4-5 行）。无效 ID 或无效 TTL 会被拒绝或回退到默认值。[VERIFY: src/stores/modules/scoreStore.js:20-37]

## 5. 两级缓存与用户隔离

L1 是两个内存 `Map`，读取很快；L2 是 `localStorage`。存储 key 的格式是 `game-evaluate:score-cache:v1:<userId>:<cache-type>`。用户 ID 从 `localStorage.userInfo.id` 读取，读取失败时使用 `guest`（[scoreStore.js](../../src/stores/modules/scoreStore.js) 12-18、39-55 行）。

每次公开方法先调用 `ensureHydrated()`。首次初始化或检测到用户变化时，它会清空旧用户的内存缓存，再加载新用户仍未过期的持久化缓存（118-138 行）。这是“用户切换时不串缓存”的关键。[VERIFY: src/stores/modules/scoreStore.js:118-138]

## 6. 评分标准请求：缓存命中与请求去重

调用 `fetchScoreStandard(stdId)` 时，先检查未过期缓存。`forceRefresh: true` 可以跳过缓存检查，但如果同一个 ID 已经有进行中的请求，仍会复用那个 Promise（[scoreStore.js](../../src/stores/modules/scoreStore.js) 208-239 行）。[VERIFY: src/stores/modules/scoreStore.js:208-239]

```js
// 先命中缓存；没有缓存才真正请求
if (!forceRefresh) {
  const cachedScoreStd = getScoreStdCache(normalizedStdId);
  if (cachedScoreStd) return cachedScoreStd;
}

// 同一标准的并发调用共享一个 Promise
const pendingRequest = scoreStdRequestMap.get(normalizedStdId);
if (pendingRequest) return pendingRequest;
```

真正的请求来自 `ScoringApi.getScoringStandardsDetails(normalizedStdId)`，对应 `/scoring-standards/:standardId`（[scoring.js](../../src/api/scoring.js) 11-13 行）。成功响应必须满足 `code === 200` 且存在 `data`，随后写回两级缓存；无论成功失败，`finally` 都会删除请求标记。

## 7. 过期和清理

读取时默认不允许过期数据：发现过期项就删除内存项并同步存储，这叫“惰性清理”。写入存储前还会遍历整个 Map，移除所有过期项（[scoreStore.js](../../src/stores/modules/scoreStore.js) 57-66、171-185、264-279 行）。

清理评分标准支持“清一个”或“不传 ID 清全部”；清理评分记录支持“清全部项目”“清一个项目下所有小组”或“清一个项目+小组”（192-206、281-308 行）。

## 8. 容易误解的地方

1. `Map` 本身不会被 Pinia 自动序列化；这里显式转成数组 entries 写入 JSON（92-110 行）。
2. `allowExpired: true` 只影响读取结果，不会刷新数据，也不会延长 TTL。
3. `forceRefresh` 不是“强制并发发请求”；同 key 的进行中 Promise 仍然会被复用。
4. 当前用户隔离依赖 `userInfo.id`，没有用户 ID 时所有访客共享 `guest` 命名空间。
5. 该 store 对评分记录没有封装 `ScoringApi.getScoringRecord`，调用方需要自行请求后写入缓存。

## 9. 用用户话复盘

页面需要评分标准时，store 先问“当前用户自己的缓存里有没有没过期的版本”。有就立即返回；没有就发一次请求，多个同时到来的调用共享这一次请求。请求成功后同时更新内存和浏览器存储。用户切换时，store 重新计算命名空间并重新加载对应用户的数据。
