# 作业提交 + AI 辅助评分 — Node.js BFF 专属实施方案

> 当前状态（2026-07-14）
>
> - BFF 已提供 `check/chunk/direct/merge`、鉴权、限流、文件校验、合并落盘和质量检查脚本。
> - 同步 Java callback 已退出上传成功主链路；BFF 返回文件元数据，前端调用 Java `/submissions` 完成业务提交。
> - `backend-notifier.js` 和 callback 失败队列仅为待审核兼容代码，本文旧 callback 契约与 Phase B4 条目不再作为实施依据。
> - manifest、合并幂等、最终哈希校验和签名文件回执按 [completion-plan.md](completion-plan.md) 的 P1 实施。

> 本文仅保留 Node.js BFF 上传网关实现范围：上传协议、服务结构、分片与直传流程、鉴权、限流、文件校验、文件回执、部署与联调清单。
> 前端页面与交互请查看同目录前端专属文档；Java 数据模型、业务 API、评分链路请查看同目录后端专属文档。

> 历史状态记录（2026-06-22）
>
> - `upload-bff/` 目录已创建，Phase B1 基础服务骨架已完成。
> - BFF 已实现 `/api/upload/check`、`/api/upload/chunk`、`/api/upload/direct`、`/api/upload/merge`、上传限流、Bearer Token 必填、扩展名与基础 Magic Number 校验、分片合并落盘；当时实现的 Java callback 客户端现为兼容代码。
> - 前端当时已具备提交页、管理员页、评分台页面与入口配置；学生提交页现已切换到真实 BFF 上传链路。
> - Java `/submissions` 最终业务提交由前端协调；文件回执、manifest、下载和管理/评分接口仍按 `completion-plan.md` 分阶段完成。

---

## 1. 目标与职责边界

### 1.1 BFF 的职责

Node.js BFF 只负责文件上传链路，不承载业务评分逻辑。

负责范围：

- 接收前端小文件直传与大文件分片上传
- 维护断点续传检查能力
- 执行文件类型、大小、Magic Number 校验
- 将分片合并为目标文件并落盘到本地磁盘或挂载卷
- 文件落盘后返回文件元数据，后续通过签名文件回执交给 Java 校验
- 提供上传态查询、错误返回、限流与基础审计日志

不负责范围：

- 不保存业务级提交记录
- 不决定项目、用户、评分状态是否合法
- 不负责评分标准、AI 打分、教师评分逻辑
- 不直接暴露数据库连接

### 1.2 与前后端的边界

前端 → BFF：

- 只处理文件流、上传进度、断点续传、合并触发

BFF → Java：

- 只上报文件元数据、用户标识、上传结果

Java → 前端：

- 继续负责提交记录、历史列表、评分结果、权限校验后的业务查询

---

## 2. 服务目录规划

## 2.1 目标目录结构

```text
upload-bff/
├── package.json
├── package-lock.json
├── Dockerfile
├── .env.example
├── src/
│   ├── index.js
│   ├── app.js
│   ├── routes/
│   │   ├── upload.js
│   │   └── health.js
│   ├── middleware/
│   │   ├── auth.js
│   │   ├── error-handler.js
│   │   ├── request-id.js
│   │   └── rate-limit.js
│   ├── services/
│   │   ├── chunk-manager.js
│   │   ├── upload-service.js
│   │   ├── file-validator.js
│   │   ├── backend-notifier.js
│   │   └── manifest-store.js
│   ├── utils/
│   │   ├── fs.js
│   │   ├── hash.js
│   │   ├── logger.js
│   │   └── mime.js
│   └── config/
│       └── index.js
├── temp/
└── uploads/
```

### 2.2 模块职责

`src/index.js`

- 读取配置并启动 HTTP 服务

`src/app.js`

- 注册中间件、路由、全局异常处理

`src/routes/upload.js`

- 提供 `/api/upload/check`、`/api/upload/chunk`、`/api/upload/direct`、`/api/upload/merge`

`src/routes/health.js`

- 提供 `/health` 与 `/readyz`，供部署探活

`src/middleware/auth.js`

- 校验前端 Bearer Token 或内部签名头

`src/middleware/rate-limit.js`

- 针对上传接口进行频率限制

`src/services/chunk-manager.js`

- 保存分片、列出已上传分片、检查缺片、执行合并

`src/services/file-validator.js`

- 校验扩展名、大小、Magic Number 与文件名合法性

`src/services/backend-notifier.js`

- 在文件合并成功后返回文件元数据和签名回执

`src/services/manifest-store.js`

- 维护每个 `fileHash` 的元信息，如 chunk 总数、文件名、用户标识、上传时间

---

## 3. 接口设计

### 3.1 健康检查

#### GET `/health`

响应：

```json
{
  "status": "ok",
  "service": "upload-bff",
  "time": "2026-06-15T10:00:00.000Z"
}
```

#### GET `/readyz`

检查项：

- 临时目录可写
- 上传目录可写
- 上传目录和临时目录可写

### 3.2 断点续传检查

#### GET `/api/upload/check?fileHash=<hash>`

响应：

```json
{
  "fileHash": "abc123",
  "uploadedChunks": [0, 1, 2],
  "missingChunks": [3, 4, 5]
}
```

### 3.3 上传分片

#### POST `/api/upload/chunk`

请求：`multipart/form-data`

字段建议：

- `chunk`: 当前分片二进制
- `fileHash`: 文件哈希
- `chunkHash`: 分片哈希
- `index`: 分片索引
- `totalChunks`: 总分片数
- `fileName`: 原始文件名
- `fileType`: `project` 或 `ppt`
- `projectId`: 所属项目 ID

响应：

```json
{
  "fileHash": "abc123",
  "uploadedChunks": [0, 1, 2, 3]
}
```

### 3.4 小文件直传

#### POST `/api/upload/direct`

适用：小于 10MB 的文件。

响应：

```json
{
  "fileId": "upload_20260615_xxx",
  "fileName": "defense.pptx",
  "filePath": "/uploads/2026/06/15/defense.pptx",
  "size": 1048576
}
```

### 3.5 合并分片

#### POST `/api/upload/merge`

请求体：

```json
{
  "fileHash": "abc123",
  "fileName": "game-project.zip",
  "totalChunks": 24,
  "fileType": "project",
  "projectId": 1001
}
```

响应：

```json
{
  "fileId": "upload_20260615_xxx",
  "filePath": "/uploads/2026/06/15/game-project.zip",
  "size": 234567890
}
```

---

## 4. 上传流程设计

### 4.1 大文件分片流程

```text
前端选择文件
  -> 计算 fileHash
  -> GET /api/upload/check
  -> 上传缺失分片 POST /api/upload/chunk
  -> POST /api/upload/merge
  -> BFF 合并文件
  -> BFF 返回文件元数据/文件回执
  -> 前端调用 Java `/submissions` 提交业务记录
```

### 4.2 小文件直传流程

```text
前端选择小文件
  -> POST /api/upload/direct
  -> BFF 校验并落盘
  -> BFF 返回文件元数据/文件回执
  -> 前端继续调用 Java `/submissions` 业务接口
```

### 4.3 分片落盘规则

建议目录：

```text
temp/<fileHash>/chunk-00000.part
temp/<fileHash>/chunk-00001.part
```

合并后目录：

```text
uploads/<yyyy>/<MM>/<dd>/<generatedFileName>
```

命名规则建议：

- 保留原始扩展名
- 文件名主体改为服务端生成 ID，避免同名覆盖
- 原始文件名只在元数据中保存

---

## 5. 文件校验与安全策略

### 5.1 校验项

必做校验：

- 文件大小不超限
- 扩展名在允许白名单中
- Magic Number 与扩展名一致
- 文件名不包含路径穿越字符
- `fileHash`、`index`、`totalChunks` 格式合法

### 5.2 允许类型

项目文件：

- `zip`
- `rar`
- `7z`

答辩文件：

- `ppt`
- `pptx`
- `pdf`

### 5.3 鉴权策略

默认方案：

- 前端调用 BFF 时透传 `Authorization: Bearer <token>`
- BFF 通过共享 JWT 密钥或调用 Java 鉴权端点校验 token

更稳妥方案：

- Java 提前签发一次性上传凭证 `uploadTicket`
- BFF 校验 `uploadTicket`，避免共享完整业务鉴权逻辑

若当前系统尚未具备 upload ticket，第一阶段可先沿用 Bearer Token。

### 5.4 限流策略

建议：

- 单 IP 每分钟最多 60 次上传请求
- 单用户同时最多 3 个活跃上传任务
- 合并接口单用户串行执行，避免重复 merge

---

## 6. 文件回执与 Java 最终提交

### 6.1 当前主链路

上传接口只负责文件数据面：直传或合并成功后返回文件元数据。前端收集项目文件和 PPT 文件的结果，再调用 Java `POST /submissions` 完成业务登记。

同步 BFF → Java callback 不属于当前上传成功判定，旧 `backend-notifier.js` 和失败队列仅保留待退役兼容代码。

### 6.2 文件回执

P1 应由 BFF 为每个完成文件签发短期 `fileReceipt`，至少绑定：

- `fileId`
- `userId`
- `projectId`
- `fileType`
- `filePath`
- `fileHash`
- `size`
- `issuedAt` / `expiresAt`

Java 创建提交时必须验证回执签名、有效期、用户、项目和文件类型，不能信任客户端直接提交的路径和哈希。

### 6.3 失败处理

- 文件已落盘但 Java 最终提交失败时，前端保留有效回执并允许重试业务提交。
- 未完成或未消费的上传由 manifest TTL 清理。
- 清理任务逐个删除明确文件，失败记录后重试，不执行递归目录删除。

---

## 7. 配置与环境变量

### 7.1 环境变量

| 变量名                 | 默认值                  | 说明                  |
| ---------------------- | ----------------------- | --------------------- |
| `PORT`                 | `3001`                  | BFF 监听端口          |
| `JAVA_BACKEND_URL`     | `http://localhost:8080` | 旧 callback 兼容配置（非就绪依赖） |
| `JAVA_CALLBACK_PATH`   | `/submissions/callback` | 旧 callback 兼容路径              |
| `UPLOAD_DIR`           | `./uploads`             | 合并后文件目录        |
| `TEMP_DIR`             | `./temp`                | 分片临时目录          |
| `MAX_FILE_SIZE`        | `524288000`             | 最大文件大小          |
| `CHUNK_SIZE`           | `5242880`               | 默认分片大小          |
| `DIRECT_UPLOAD_LIMIT`  | `10485760`              | 小文件直传上限        |
| `RATE_LIMIT_WINDOW_MS` | `60000`                 | 限流时间窗口          |
| `RATE_LIMIT_MAX`       | `60`                    | 窗口内最大请求数      |
| `AUTH_MODE`            | `required`              | 上传接口鉴权模式      |
| `JWT_SECRET`           | ``                      | Bearer Token 校验密钥 |
| `CORS_ORIGIN`          | `http://localhost:5173` | 允许的前端开发来源    |
| `CALLBACK_TIMEOUT_MS`  | `10000`                 | 旧 callback 兼容超时时间 |

### 7.2 Vite 代理配合

开发环境需要在 `vite.config.js` 中新增：

```js
'/api/upload': {
  target: 'http://localhost:3001',
  changeOrigin: true,
}
```

---

## 8. 部署方案

### 8.1 本地开发

- 前端 `vite`
- Java 本地启动
- BFF 本地 `node src/index.js`

### 8.2 生产部署

部署位置：服务 CT，与 Nginx、Java 同机。

Nginx 反向代理：

- `/api/v1/*` -> Java `:8080`
- `/api/upload/*` -> BFF `:3001`

进程管理可选：

- `pm2`
- `systemd`
- Docker Compose

### 8.3 存储建议

第一阶段：

- 本地磁盘或 Docker 挂载卷

第二阶段：

- OSS / MinIO / NAS

若后续接 OSS，BFF 的 `chunk-manager` 与 `upload-service` 需抽象为存储适配层。

---

## 9. 执行清单

### Phase B1：目录与基础服务骨架

- [x] 创建 `upload-bff/` 目录
- [x] 初始化 `package.json`
- [x] 创建 `src/index.js`、`src/app.js`
- [x] 接入基础中间件：JSON、日志、错误处理、request id
- [x] 提供 `/health` 与 `/readyz`

### Phase B2：上传接口实现

- [x] 实现 `/api/upload/check`
- [x] 实现 `/api/upload/chunk`
- [x] 实现 `/api/upload/direct`
- [x] 实现 `/api/upload/merge`
- [x] 实现分片目录扫描、缺片校验、顺序合并

### Phase B3：安全与校验

- [x] 实现 Bearer Token 必填校验，配置 `JWT_SECRET` 后校验 JWT
- [x] 实现上传限流
- [x] 实现扩展名校验
- [x] 实现 Magic Number 校验
- [x] 实现路径安全与文件名清洗

### Phase B4：文件回执与最终提交

- [x] 明确同步 callback 不属于当前上传成功主链路
- [x] 对齐前端 `submission.js` 上传响应字段
- [ ] 实现 upload manifest 和合并幂等
- [ ] 实现签名文件回执并由 Java 校验
- [ ] 实现 Java 最终提交失败后的回执重试和过期清理

### Phase B5：部署与运维

- [x] 在 `vite.config.js` 配置 `/api/upload` 开发代理
- [x] 提供 `.env.example`
- [x] 提供 `Dockerfile`
- [ ] 提供 `pm2` 或 `systemd` 启动说明
- [x] 在部署文档中补充 Nginx `/api/upload/` 反向代理

---

## 10. 风险与决策

### 10.1 当前关键风险

- 文件回执签名密钥和轮换策略尚未落地
- 上传 manifest、幂等和过期清理尚未实现
- 若只依赖本地磁盘，未来横向扩容会受限
- 大文件并发上传会放大磁盘 IO 与临时目录容量压力

### 10.2 建议优先级

先做：

1. BFF 骨架 + 健康检查
2. `check/chunk/merge/direct` 四个接口
3. 文件回执与 Java `/submissions` 校验
4. Vite 代理与前端上传工具联通

后做：

1. upload ticket
2. 受保护下载与上传清理任务
3. OSS 适配
4. 上传审计与监控指标
