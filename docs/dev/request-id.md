# 请求 ID 与前端诊断（G06-F / Issue #23）

> 适用范围：`src/utils/request.js`、`src/utils/requestId.js`。
> 后端契约由并行任务 `backend-obs` 实现（filter/CORS/日志 MDC）；本文档描述前端已实现的行为与联调约定。最终合并后以实际联调结果为准。

## 1. 契约

| 项 | 约定 |
| --- | --- |
| 请求头 / 响应头 | `X-Request-Id`（HTTP header 大小写不敏感） |
| 合法格式 | `[A-Za-z0-9._-]{8,64}` |
| 前端生成 | 优先 `crypto.randomUUID()`（36 字符 UUID，符合规则）；无 `randomUUID` 时用 `crypto.getRandomValues()` 生成 `req-<32位hex>`；再回退到 `req-<时间戳36进制>-<随机串>`（仍符合规则） |
| 后端行为 | 接受 `X-Request-Id`；缺失/非法时生成 UUID；在响应头回写 `X-Request-Id`；日志 MDC 记录 `requestId`；CORS 允许请求头并暴露响应头 |
| 前端读取 | 响应/错误处理优先读取响应头 `X-Request-Id`（兼容 `response.headers['x-request-id']` 与 AxiosHeaders `.get()`）；若后端未回写或值非法，回退到请求拦截器记录的前端生成值 `config._requestId` |
| 调用方传入 | 合法 `X-Request-Id` 会沿用；非法值会被替换为前端生成值，保证发往后端的值始终合法 |

CORS 约定（后端/网关负责）：

```text
Access-Control-Allow-Headers: ..., X-Request-Id
Access-Control-Expose-Headers: ..., X-Request-Id
```

生产同源经 Nginx 反代时无需额外 CORS；如跨域部署，必须同时允许请求头并暴露响应头，否则前端读不到响应头、只能回退到前端生成值。Nginx 默认透传 `X-Request-Id` 请求/响应头。

## 2. 生成与传递规则

- 每个经 `src/utils/request.js` 主实例的请求在请求拦截器调用 `ensureRequestId(config)`：读取 `config._requestId` / 调用方 header / 生成，写入 `X-Request-Id` 与 `config._requestId`。
- **同一逻辑请求的重试沿用同一 ID**：401 刷新成功后重放原请求、同会话 token 已被其他请求轮换后的重试，均复用原 `config._requestId`，不重新生成。
- **`/auth/refresh` 是独立 HTTP 请求**：由 `refreshClient` 的请求拦截器生成自己的 `X-Request-Id`；刷新失败日志会记录该刷新请求的 requestId，原 401 请求日志记录原请求的 requestId。
- **不覆盖业务成功返回结构**：成功响应仍返回 `response.data`（业务 `res`）；`requestId` 以非枚举属性附加在返回对象上（`res.requestId`，不参与 `Object.keys`/`toEqual`/序列化），`response.requestId` 也可用。
- 业务错误（HTTP 200 + `code !== 200`）保持既有 reject 载荷不变，`requestId` 以非枚举属性附加在 reject 对象上（`error.requestId`），不改变既有 `message.error` 文案；旧身份请求（发起后 sid 变化，或 epoch 变化且发起时 token 未变）跳过通用 `message.error`，仍保留日志与 reject 载荷。

## 3. 错误日志与提示

### 3.1 控制台日志

所有经主实例的请求错误（HTTP 错误、网络错误、业务错误、401 刷新失败、请求拦截器错误）输出结构化日志：

```text
[request] response GET /projects failed { requestId, status, code, message }
[request] business POST /auth/login failed { requestId, status, code, message }
[request] refresh failed POST /auth/refresh failed { requestId, status, code, message }
```

- 只输出白名单字段：`requestId`、`method`、`path`（去掉 query/hash，截断）、`status`、`code`、`message`（截断 + 脱敏）。
- **不输出** `Authorization`、Cookie、`sid`、请求体（可能含密码）、完整响应体、`config`/`response` 原始对象。
- `message` 对 `Bearer xxx`、`password=...`、`token=...`、`authorization`、`cookie`、`sid`、`secret`、`apiKey` 等模式脱敏，并截断到 200 字符。
- 生产构建由 `vite.config.js` 的 `esbuild.drop: ["console"]` 移除 `console.*`；开发/测试环境保留。后端日志以服务端 MDC `requestId` 为准，前端日志用于浏览器侧定位。

### 3.2 用户提示

| 场景 | 提示文案 | requestId 位置 |
| --- | --- | --- |
| HTTP 非 401 错误（`403`/`404`/`400`/`500` 及 `default` 其他状态码）/网络错误 | 后端 `message` 或默认文案 + `（请求 ID: <id>）` | 提示内、控制台日志、`error.requestId` |
| 业务错误（HTTP 200 + `code !== 200`） | 保持既有后端 `message`（如“业务失败”）不变 | 控制台日志、`error.requestId`（不改变既有 toast 契约） |
| 登录 401 | 保持既有“用户名或密码错误”等文案 | 控制台日志、`error.requestId` |
| 401 重登提示 | 保持既有“登录已失效，请重新登录”/“登录状态已过期，请重新登录” | 控制台日志、`error.requestId`；刷新失败日志含刷新请求 requestId |
| 退出/切换后晚到的 401/刷新 | 不提示（`SESSION_SUPERSEDED`） | 错误对象保留 `requestId`，不写回旧会话 |
| 退出/切换后晚到的 HTTP 非 401 错误（`400/403/404/500` 及 `default` 其他状态码）或网络错误（旧身份） | 不提示（拦截器跳过通用 `message.error`，仍 reject 原错误） | 控制台日志、`error.requestId` |
| 退出/切换后晚到的业务错误（旧身份） | 不提示（拦截器跳过通用 `message.error`，仍 reject 原业务 `res`） | 控制台日志、`res.requestId`（非枚举，不改变既有载荷） |

> 旧身份判定与 401 路径一致：`sid 变化 || (epoch 变化 && 发起时 token 未变)`。同会话跨标签 token 轮换时，storage 同步可能使 `sessionEpoch` 递增，但 sid 未变且发起时 token 已变化，不属于旧身份，仍按同身份提示。
>
> 说明：为保持 F03 既有错误契约与 397 个既有测试的精确文案断言，登录/业务错误/重登弹窗的 toast 文案未追加请求 ID；这些路径的 requestId 记录在控制台日志与 error 对象上。HTTP 传输错误与网络错误的 toast 直接包含请求 ID。

## 4. 排查流程

1. 用户反馈错误时，从 toast 或浏览器控制台日志获取 `requestId`（形如 `[request] response GET /xxx failed { requestId: "..." }`）。
2. 后端日志按 MDC `requestId` 检索同一请求；若前端使用了响应头回写值，后端日志中的 ID 与前端一致。
3. 若后端未回写响应头，前端日志使用请求拦截器生成并随请求发送的 ID，可在后端访问日志/网关日志中按该 ID 检索；若后端也未记录，检查 CORS 是否暴露 `X-Request-Id`、网关是否透传。
4. 前端日志不包含 token/密码/响应体；如需更多上下文，按 requestId 在后端日志中查看服务端记录的请求信息。

## 5. 限制与未覆盖范围

- 仅主 axios 实例（`src/utils/request.js`）与 `refreshClient` 接入；`src/api/monitor.js`（独立实例 + SSE `EventSource`）与 `src/api/submission.js`（上传 BFF `uploadClient`）尚未接入请求 ID，后续如需统一可复用 `src/utils/requestId.js`。
- 请求 ID 是诊断关联标识，不是认证/授权或防重放机制；不要用它承载用户身份或敏感信息。
- 后端 `X-Request-Id` filter/CORS/MDC 由 `backend-obs` 实现；在后端合并前，前端仍会生成并发送合法 ID，错误日志使用前端生成值回退，不影响现有 401/业务错误流程。
- 同一逻辑请求重试共享 ID 是前端约定；后端是否对重试去重不做保证，重试仍由既有 `_retry` 与刷新单飞逻辑控制。

## 6. 测试

- `src/domain/__tests__/observability/requestId.test.js`：ID 生成/校验/边界、header 大小写兼容（普通对象/AxiosHeaders）、沿用合法值/替换非法值、请求头携带、响应头读取与回退、500/403/网络错误 toast 与日志含 requestId、业务错误/登录 401 既有契约保持、敏感信息不泄露、401 刷新重试沿用同一 ID 且刷新请求独立 ID、刷新失败日志与重登提示。
- 既有回归：`src/domain/__tests__/auth/requestRefresh.test.js`（401 单飞刷新、并发、退出竞态、`SESSION_SUPERSEDED`、业务错误契约；含 Issue #44 旧身份 HTTP 400/403/404/500、网络错误与业务错误跳过通用提示、退出/sid-only 边界、同身份提示、缺少 `_sessionEpoch` 不误判，以及同会话跨标签 token 轮换（storage 事件使 epoch 递增、sid 不变）后 HTTP 500/业务错误仍提示的回归）。
