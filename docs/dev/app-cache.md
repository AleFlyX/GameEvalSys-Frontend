# 前端用户缓存口径（G05 / Issue #22）

> 适用范围：`src/stores/modules/scoreStore.js`、`src/stores/modules/projectStore.js` 以及 `src/domain/cache/userCacheScope.js`。
> 最后核对：2026-12-24（Issue #42 补齐 `fetchScoringOverview` 发起身份校验；Issue #44 收窄为评分页直连请求口径、补充拦截器旧身份静默，并按 401 同源判定修正“同会话跨标签 token 轮换不算旧身份”）。

## 1. 原则

- **后端是数据权威**：前端缓存只用于减少重复请求、改善跳转体验，不作为权限/归属判断依据；后端拒绝（403/404/业务错误）时按错误处理，不读取缓存兜底。
- **按会话隔离**：缓存身份只从 `src/domain/auth/session.js` 的会话快照解析（`readSession()` + `getSessionEpoch()`），不再直接读取裸 `localStorage.userInfo`。
- **登出即清理**：登出、`clearUserStore()`、401 刷新失败、多标签外部退出时，内存缓存与已登记的用户缓存持久化 key 全部清理；不保留上一用户/guest 的缓存。
- **不写坏缓存**：只有 HTTP 200 且业务 `code === 200` 且响应数据有效的请求才写入缓存；失败、超时、旧代际响应一律不写入。

## 2. 缓存清单

| Store | 缓存内容 | L1（内存 Map） | L2（localStorage key） | 默认 TTL | 写入 | 主动失效 | 清理时机 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `scoreStore` | 打分标准详情 | `scoreStdsCache`: `stdId -> { data, fetchedAt, expiredAt }` | `game-evaluate:score-cache:v1:<namespace>:score-standards` | 60 分钟（`DEFAULT_SCORE_STANDARD_CACHE_TTL`） | `setScoreStdCache` / `fetchScoreStandard` 成功 | 编辑打分标准成功后 `clearScoreStdCache(standardId)` | 登出/会话清理/切换账号/多标签外部退出；TTL 过期惰性删除；显式 `clearScoreStdCache` |
| `scoreStore` | 评分记录详情 | `scoringRecordsCache`: `projectId:groupId -> { data, fetchedAt, expiredAt }` | `game-evaluate:score-cache:v1:<namespace>:scoring-records` | 5 分钟（`DEFAULT_RECORD_CACHE_TTL`） | `setScoringRecordsCache` / 列表预热 / 详情回填 | 提交评分成功后 `clearScoringRecordsCache(projectId, groupId)`；刷新按钮 `clearScoringRecordsCache(projectId)` | 同上 |
| `projectStore` | 项目详情 | `projectDataCache`: `projectId -> { data, fetchedAt, expiredAt }` | `game-evaluate:project-cache:v1:<namespace>:project-details` | 5 分钟（`DEFAULT_PROJECT_CACHE_TTL`） | `setProjectDetails` / 列表预热 / `fetchProjectDetails` 成功 | 项目编辑保存成功后 `clearProjectCache(projectId)`；项目启用/禁用成功后 `clearProjectCache(projectId)` | 同上 |

`<namespace>` 取值：

| 会话状态 | namespace | 是否持久化 | 说明 |
| --- | --- | --- | --- |
| 无 token（未登录/已登出） | `guest` | 是 | 未登录共享命名空间；与任何用户命名空间严格分离 |
| 有 token 且 `userInfo.id` 为合法正整数 | `<userId>`（如 `12`） | 是 | 正常用户命名空间 |
| 有 token 但 `userInfo.id` 尚未水合/非法 | `pending-user` | 否（仅内存） | 避免把 guest 共享数据或上一用户数据当成当前用户；profile 水合后自动切到 `<userId>` |

内存身份 `key` 形如 `user:<id>:<epoch>` / `guest:<epoch>` / `pending-user:<epoch>`，包含 `sessionEpoch`。`startSession`（登录）、`clearSession`（登出/会话清理）、跨标签 token 变化会递增 epoch，因此即使 namespace 相同，旧内存身份也会立即失效。

## 3. 会话生命周期

| 触发 | session 事件 | 内存缓存 | 持久化缓存 | 实现位置 |
| --- | --- | --- | --- | --- |
| 登录成功 `startSession` | `updated` + `source=login`，epoch++ | 清空并切到新会话身份 | 清空全部已登记用户缓存 key（含旧用户与 guest） | 两个 store 的 `handleSessionEvent` → `applyIdentity({clearStorage:true})` |
| 登录后 `/auth/me` 水合 `userInfo.id` | `updated` + `source=profile` | 仅当身份变化（如 `pending-user` → `<id>`）时清空并重载 | 不额外清理 | 同上（`mode=profile`） |
| 登出 `logout()` / `clearUserStore()` / 401 刷新失败 | `cleared` | 清空 | 清空全部已登记用户缓存 key | `clearSession` → `cleared` 事件 |
| 多标签外部退出 | `cleared`（`external=true`） | 清空 | 清空全部已登记用户缓存 key | `session.js` 的 `storage` 监听 → `clearSession` |
| 多标签外部登录/切换账号 | `synced` + `tokenChanged` | 清空 | namespace 变化时清空全部；同用户 token 轮换仅清内存并重载当前用户 L2 | `mode=external` |
| 多标签仅 userInfo 更新 | `synced`（token 未变） | 身份未变则不动 | 不动 | `mode=profile` |
| 同会话 token 刷新 `updateSession` | `updated` + `source=refresh`，epoch 不变 | 不动 | 不动 | 不触发缓存重置 |
| 页面刷新/重新打开 | 无事件，store 初始化 | 从 L2 读取当前身份未过期条目 | 清理过期条目（重写） | `ensureHydrated()` + `syncPersistedCaches()` / `writeCacheToStorage()` |

清理范围由 `USER_CACHE_STORAGE_PREFIXES` 登记：`game-evaluate:score-cache:`、`game-evaluate:project-cache:`。不触碰 `accessToken`/`token`/`sid`/`expireTime`/`userInfo`、`menuTree*`、`login_theme` 等 key。

## 4. 读取、TTL 与过期

1. 读写前先 `ensureHydrated()`：解析当前身份；若与内存身份不一致（例如会话事件未覆盖到的路径），清空内存并从当前 namespace 的 L2 重载未过期条目。
2. 读 L1 命中且 `expiredAt > Date.now()` 直接返回；过期条目在读取时惰性删除并回写 L2。
3. `getScoreStdCache` / `getScoringRecordsCache` / `getProjectDetails` 支持 `{ allowExpired: true }`，用于诊断或特殊展示；默认不返回过期数据。
4. `readCacheEntriesFromStorage` 只加载未过期条目；JSON 损坏/非数组/条目格式不符会丢弃并清理该 key。

## 5. 失败、重试与并发

- **失败不缓存**：`fetchScoreStandard` / `fetchProjectDetails` 仅在业务 `code === 200` 且 `data` 存在时写缓存；网络错误、HTTP 错误、业务错误、空数据均 reject 且不写 L1/L2。
- **重试可恢复**：失败请求的 `.finally` 只清理本次请求自己的去重条目，下一次调用会重新发起请求；成功后正常写缓存。
- **强制刷新失败不覆盖旧值**：已有有效缓存时 `forceRefresh: true` 失败，保留原有有效缓存（不会写入坏数据）；过期缓存仍会在读取时被清理。
- **并发去重**：同 key 并发 `fetch` 复用同一 Promise（`scoreStdRequestMap` / `projectRequestMap`）；`.finally` 仅在 map 中仍是本次任务时才删除，避免会话切换后误删新请求。
- **旧代际响应丢弃**：请求发起时捕获 `requestIdentity`（含 epoch/namespace）；响应或失败返回时用 `assertSameCacheIdentity` 校验，若会话已变更则抛出 `SESSION_SUPERSEDED`（`isSessionSupersededError` 可识别），不写缓存、不向新用户返回旧数据。store fetch 与页面直连 API 写缓存的路径（`useGroupScoringRecords` 的列表预热/查看详情、`useScoringList` 的列表预热）均遵循该口径；页面路径捕获身份后，响应返回时先校验再更新页面状态与缓存，旧代际响应静默丢弃不提示错误。
- **页面局部缓存与旧身份失败**：`useScoringList` 的 `completionRateCache` 不持久化，但按 `identity.key`（namespace + epoch）分桶存储，身份变化（切换账号/登出/重新登录）时清空旧身份条目；在途完成度补齐请求仅在发起身份仍为当前身份时才读取/回写缓存。评分页直连请求失败时同样校验发起身份：旧身份失败静默丢弃（不弹错误提示，`handleViewScore` 不打开详情弹窗），同身份失败保持原有错误提示；拦截器同时跳过旧身份请求的非 401/业务错误通用提示（仍 reject 原错误与原业务 `res`，保留 requestId 与脱敏日志）。旧身份判定与 401 路径一致：`sid 变化 || (epoch 变化 && 发起时 token 未变)`；同会话跨标签 token 轮换时 storage 同步可能递增 epoch，但 sid 未变且 token 已变化，不属于旧身份，仍按同身份提示。`useScoringList.fetchScoringOverview` 在请求发起时捕获身份，概览响应写回前校验发起身份，旧身份成功响应不覆盖当前概览；旧身份失败同样静默丢弃，同身份失败保持原有提示。
- **缓存不是安全边界**：即便缓存中残留旧项目/旧评分，后端仍按当前用户做归属与权限校验；前端不会用缓存绕过接口授权。

## 6. 主动失效触发点

| 业务动作 | 代码位置 | 失效调用 |
| --- | --- | --- |
| 提交/修改评分成功 | `src/pages/normal/scoring/groups/components/ScoringForm.vue` | `scoreStore.clearScoringRecordsCache(projectId, groupId)` |
| 评分页刷新 | `src/pages/normal/scoring/groups/composables/useGroupScoringRecords.js` | `scoreStore.clearScoringRecordsCache(projectId)` 后重新拉取 |
| 编辑打分标准成功 | `src/pages/admin/scoring-std/components/ScoringStdOperation.vue` | `scoreStore.clearScoreStdCache(standardId)` |
| 编辑项目保存成功 | `src/pages/admin/project/edit/index.vue` | `projectStore.clearProjectCache(projectId)` |
| 项目启用/禁用成功 | `src/pages/admin/project/components/ProjectConfirm.vue` | `projectStore.clearProjectCache(projectId)` |

## 7. 已知边界与后续演进

- **缓存内容明文存于 localStorage**：仅包含当前用户有权访问的业务详情，登出/切换时会清理；同机其他进程/扩展仍可能读取浏览器存储，因此不要缓存凭据或超出页面展示所需的数据。后端授权仍是唯一安全边界。
- **多标签同步依赖会话事件**：其他标签页的缓存写入不会实时广播到本标签内存；同一浏览器会话的登录/登出/token 变化会通过 `session.js` 的 `storage` 事件触发清理/重置。正常页面刷新会从 L2 重新加载。
- **同账号重新登录不复用旧缓存**：登出会清理持久化，重新登录按冷启动处理；这是有意为之，避免旧账号残留数据被复用。
- **`pending-user` 不持久化**：登录后 profile 未水合期间发起的缓存请求只写内存；profile 水合后身份切换会清空内存。受保护页面守卫会先等待 profile，因此正常业务路径很少落入该窗口。
- **是否引入 TanStack Query**：本轮评估后**不引入**。现有 L1+L2、请求去重、TTL、失效点已覆盖评分/项目场景；引入查询库会带来依赖与迁移成本，且后端仍是权威数据源。若后续出现大量跨页共享查询、后台重新验证/分页游标/乐观更新需求，再按“有明确收益才替换”的原则评估。
- **未覆盖的缓存**：`src/api/monitor.js` 监控数据、`src/api/submission.js` 上传会话/分片状态、页面组件内局部 `ref` 状态不在本缓存清单内；它们不落用户缓存 key，随组件/请求生命周期处理。其中 `useScoringList` 的 `completionRateCache` 虽为页面内存缓存（不持久化），已按身份分桶并在身份切换时清空。评分页的列表/概览/详情等页面 `ref` 数据本身不做身份分桶：`useScoringList` 列表与 `fetchScoringOverview` 概览、`useGroupScoringRecords` 页面状态均在请求发起时捕获身份并在写回前校验，旧身份成功响应不更新当前页面数据，旧身份失败静默丢弃（不提示错误；拦截器同时跳过旧身份请求的非 401/业务错误通用提示）。其他页面（如 `HomePage`、评分提交页 `scoring/submission`、`normal/submission`、`admin/*`、`super-admin/*` 等）直连请求未捕获发起身份，旧身份成功写回与页面/调用方自身错误提示不在此静默口径内。

## 8. 测试

- `src/domain/__tests__/cache/userCacheIsolation.test.js`：身份解析、A→B 切换、登出/`clearUserStore` 清空、多标签外部退出/切换、旧代际响应丢弃、TTL 过期与 `allowExpired`、失败不缓存与重试、并发去重、业务码失败不缓存、guest/pending 隔离。
- `src/domain/__tests__/cache/pageCacheWriteIsolation.test.js`：页面直连 API 写缓存路径（小组列表预热、评分详情、项目列表预热）与页面局部完成度缓存的在途请求 + 切换账号/登出 guest 回归，旧身份失败静默（不提示错误、不弹详情）与同身份失败仍提示、同身份完成度缓存命中，以及打分概览在途切换账号不覆盖当前概览、概览旧身份失败（500/网络错误）静默与同身份成功/失败行为、同会话 token 刷新、正常回写与缓存命中路径。
- 相关既有测试：`src/domain/__tests__/auth/session.test.js`、`src/domain/__tests__/auth/userStoreProfile.test.js`、`src/domain/__tests__/auth/requestRefresh.test.js`（会话/刷新/多标签语义；含 Issue #44 拦截器旧身份非 401/业务错误跳过通用提示、同身份回归与同会话跨标签 token 轮换仍提示回归）。
