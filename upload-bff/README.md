# upload-bff

Node.js BFF 上传网关服务，负责作业提交中的文件流上传、分片续传、合并落盘、基础校验、限流和鉴权。文件落盘后返回元数据，由前端调用 Java `/submissions` 完成业务提交。

## 当前状态

已完成：

- 独立 Node 服务骨架与 `Express + ESM` 启动方式
- 基础中间件：`helmet`、`cors`、`morgan`、`requestId`
- `GET /health`、`GET /readyz`
- `/api/upload/check`
- `/api/upload/chunk`
- `/api/upload/direct`
- `/api/upload/merge`
- 上传接口 Bearer Token 必填；配置 `JWT_SECRET` 后校验 JWT
- 上传限流、扩展名校验、基础 Magic Number 校验
- 分片顺序合并，合并后逐个删除明确分片文件
- direct/merge 成功后返回文件元数据
- 独立的语法检查、ESLint、Node 测试和 `quality:check` 脚本
- `/health` 与 `/readyz` 集成测试

暂未完成：

- 上传会话 manifest、合并幂等和签名文件回执
- direct/merge 上传接口自动化测试
- 审核并退役旧 Java callback 客户端与失败队列
- upload ticket 一次性上传凭证
- OSS / MinIO 存储适配
- 审计日志与监控指标

## 运行要求

- Node.js `^20.19.0 || >=22.12.0`
- npm

## 安装依赖

```bash
cd upload-bff
npm install
```

## 启动方式

开发模式：

```bash
npm run dev
```

生产模式：

```bash
npm start
```

默认监听端口：`3001`。

## 环境变量

参考 `.env.example`：

```env
PORT=3001
JAVA_BACKEND_URL=http://localhost:8080
JAVA_CALLBACK_PATH=/submissions/callback
UPLOAD_DIR=./uploads
TEMP_DIR=./temp
CALLBACK_QUEUE_FILE=./temp/callback-failures.jsonl
MAX_FILE_SIZE=524288000
DIRECT_UPLOAD_LIMIT=10485760
CHUNK_SIZE=5242880
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX=60
AUTH_MODE=required
JWT_SECRET=
CORS_ORIGIN=http://localhost:5173
CALLBACK_TIMEOUT_MS=10000
```

说明：

- `AUTH_MODE=required` 时上传接口要求 `Authorization: Bearer <token>`。
- `JAVA_BACKEND_URL`、`JAVA_CALLBACK_PATH`、`CALLBACK_QUEUE_FILE` 和 `CALLBACK_TIMEOUT_MS` 仅供旧 callback 兼容代码使用，不影响 BFF 就绪状态。
- `JWT_SECRET` 留空时只校验 Bearer Token 存在。
- `JWT_SECRET` 配置后会验证 JWT，并从 `userId`、`id` 或 `sub` 提取用户标识。
- `DIRECT_UPLOAD_LIMIT` 默认 10MB；超过该大小应走分片上传。
- 旧 `CALLBACK_QUEUE_FILE` 只有失败记录写入能力，没有自动重放消费者，不得作为可靠补偿机制使用。

## 接口

### `GET /health`

基础存活检查。

### `GET /readyz`

检查：

- `UPLOAD_DIR` 可写
- `TEMP_DIR` 可写

### `GET /api/upload/check?fileHash=<hash>&totalChunks=<n>`

返回：

```json
{
  "fileHash": "abc123",
  "uploadedChunks": [0, 1],
  "missingChunks": [2]
}
```

`totalChunks` 可省略；省略时 `missingChunks` 返回空数组。

### `POST /api/upload/chunk`

`multipart/form-data` 字段：

- `chunk`: 分片文件
- `fileHash`: 文件 hash
- `chunkHash`: 分片 MD5 或 SHA-256，可选但推荐
- `index`: 分片索引，从 0 开始
- `totalChunks`: 分片总数
- `fileName`: 原始文件名
- `fileType`: `project` 或 `ppt`
- `projectId`: 项目 ID

返回：

```json
{
  "fileHash": "abc123",
  "fileName": "game.zip",
  "fileType": "project",
  "projectId": "1001",
  "uploadedChunks": [0, 1],
  "totalChunks": 3
}
```

### `POST /api/upload/direct`

`multipart/form-data` 字段：

- `file`: 上传文件
- `fileHash`: 文件 hash，可选；不传则 BFF 计算 SHA-256
- `fileName`: 原始文件名，可选；默认使用上传文件名
- `fileType`: `project` 或 `ppt`
- `projectId`: 项目 ID

成功落盘后返回文件元数据。前端在两个文件都上传完成后调用 Java `/submissions` 登记业务记录。

### `POST /api/upload/merge`

JSON 请求体：

```json
{
  "fileHash": "abc123",
  "fileName": "game-project.zip",
  "totalChunks": 3,
  "fileType": "project",
  "projectId": 1001
}
```

成功合并后返回文件元数据。当前版本尚未签发可由 Java 验证的文件回执。

## 文件规则

- 项目文件：`zip`、`rar`、`7z`
- 答辩文件：`ppt`、`pptx`、`pdf`
- `pptx` 按 zip 签名校验
- `ppt` 按 OLE 复合文档签名校验
- 分片只在第 0 片校验 Magic Number

## 快速验证

```bash
curl http://localhost:3001/health
curl http://localhost:3001/readyz
curl -i http://localhost:3001/api/upload/check?fileHash=abc
```

预期：

- `/health` 返回 `200`
- `/readyz` 在上传目录和临时目录可写时返回 `200`
- 无 Bearer Token 请求 `/api/upload/check` 返回 `401`
