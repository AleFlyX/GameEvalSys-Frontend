# scoreStore 使用与快速上手

## 1. 目标

scoreStore 负责评分模块的数据获取与缓存管理，核心目标是：

1. 减少重复请求，提升页面响应速度。
2. 支持页面刷新后的缓存恢复。
3. 保证不同用户缓存隔离，避免串号。
4. 在高并发场景下去重请求，防止同一数据重复拉取。

实现入口：src/stores/modules/scoreStore.js

---

## 2. 管理的数据

scoreStore 管理两类缓存：

### 2.1 打分标准详情缓存

- 映射关系：standardId -> standardDetail
- 默认 TTL：60 分钟
- 主要方法：
  - setScoreStdCache
  - getScoreStdCache
  - fetchScoreStandard
  - clearScoreStdCache

### 2.2 小组评分记录缓存

- 映射关系：projectId:groupId -> scoringRecord
- 默认 TTL：5 分钟
- 主要方法：
  - setScoringRecordsCache
  - getScoringRecordsCache
  - clearScoringRecordsCache

---

## 3. 缓存层次与隔离策略

scoreStore 使用两层缓存：

1. L1 内存缓存

- 使用 Map 存储，读取速度最快。

2. L2 持久化缓存

- 使用 localStorage 持久化，刷新后可恢复。

缓存 key 按用户隔离，格式如下：

- game-evaluate:score-cache:v1:{userId}:score-standards
- game-evaluate:score-cache:v1:{userId}:scoring-records

当用户切换时，store 会自动切换命名空间并重载缓存，防止用户间数据串用。

---

## 4. 请求去重机制

对于同一个 standardId 的并发请求，scoreStore 只会发起一次接口调用，其余调用复用同一个 Promise。

带来的收益：

1. 减少重复网络请求。
2. 避免短时间重复点击导致的后端压力。
3. 保证并发调用返回结果一致。

---

## 5. 快速上手

### 5.1 获取打分标准（推荐）

1. 在组件中创建 scoreStore 实例。
2. 通过 fetchScoreStandard(standardId) 获取详情。
3. 后续再读同一 standardId，会优先命中缓存。

参考调用：

- src/pages/normal/scoring/groups/components/ScoringForm.vue

### 5.2 获取评分记录（推荐）

1. 先用 getScoringRecordsCache(projectId, groupId) 读取缓存。
2. 未命中时再调用接口。
3. 请求成功后用 setScoringRecordsCache 回填缓存。

参考调用：

- src/pages/normal/scoring/groups/composables/useGroupScoringRecords.js

### 5.3 提交评分后的失效

提交评分成功后，建议清理当前 projectId + groupId 的评分记录缓存，避免详情弹窗读取到旧数据。

参考调用：

- src/pages/normal/scoring/groups/components/ScoringForm.vue

---

## 6. 常用 API 一览

### fetchScoreStandard(stdId, options)

用途：获取打分标准（缓存优先 + 请求去重）

可选参数：

- forceRefresh：true 时忽略缓存
- ttlMs：自定义缓存 TTL

### getScoreStdCache(stdId, options)

用途：只读缓存，不发请求

可选参数：

- allowExpired：true 时可读取过期数据（默认 false）

### clearScoreStdCache(stdId)

用途：清理标准缓存

- 不传 stdId：清理全部打分标准缓存
- 传 stdId：清理单个标准缓存

### clearScoringRecordsCache(projectId, groupId)

用途：清理评分记录缓存

- 不传参数：清理全部记录缓存
- 仅传 projectId：清理该项目下全部小组记录
- 传 projectId + groupId：清理单条记录

---

## 7. 与 scoringStandard utils 的关系

scoreStore 负责：

1. 取数。
2. 缓存。
3. 持久化。
4. 请求去重。

scoringStandard utils 负责：

1. 新旧结构兼容转换。
2. categories 与 indicators 的映射。
3. 请求体结构标准化。

两者是协作关系，不是替代关系。

---

## 8. 调试建议

建议按以下顺序排查：

1. 是否重复触发 fetchScoreStandard。
2. scoreStdRequestMap 是否命中去重。
3. localStorage 的用户隔离 key 是否正确。
4. 提交评分后是否调用了清理缓存方法。

可在控制台检查：

- localStorage.getItem('game-evaluate:score-cache:v1:{userId}:score-standards')
- localStorage.getItem('game-evaluate:score-cache:v1:{userId}:scoring-records')
