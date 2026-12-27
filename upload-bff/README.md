# upload-bff

Node.js BFF 上传网关服务，负责作业提交中的文件流上传、分片续传、合并、校验、限流和鉴权。文件成功写入本地目录或私有 S3 桶后返回元数据和签名回执，由前端调用 Java `/submissions` 完成业务提交。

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
- 上传会话 manifest、合并重试和签名回执
- 本地与 S3 兼容存储，覆盖 direct/merge 的成功和失败测试
- 独立的语法检查、ESLint、Node 测试和 `quality:check` 脚本
- `/health` 与 `/readyz` 集成测试

暂未完成：

- 审核并退役旧 Java callback 客户端与失败队列
- upload ticket 一次性上传凭证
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
FILE_RECEIPT_SECRET=
SUBMISSION_STORAGE=local
CORS_ORIGIN=http://localhost:5173
CALLBACK_TIMEOUT_MS=10000
```

说明：

- `AUTH_MODE=required` 时上传接口要求 `Authorization: Bearer <token>`。
- `JAVA_BACKEND_URL`、`JAVA_CALLBACK_PATH`、`CALLBACK_QUEUE_FILE` 和 `CALLBACK_TIMEOUT_MS` 仅供旧 callback 兼容代码使用，不影响 BFF 就绪状态。
- 签发回执需要可验证的用户身份。请设置 `JWT_SECRET` 并使用 `AUTH_MODE=required`，另设与 Java 一致的 `FILE_RECEIPT_SECRET`（至少 32 字符）。
- `JWT_SECRET` 配置后会验证 JWT，并从 `userId`、`id` 或 `sub` 提取用户标识。
- `DIRECT_UPLOAD_LIMIT` 默认 10MB；超过该大小应走分片上传。
- 旧 `CALLBACK_QUEUE_FILE` 只有失败记录写入能力，没有自动重放消费者，不得作为可靠补偿机制使用。

## 文件存储

`SUBMISSION_STORAGE` 缺省为 `local`，原有 `/uploads/YYYY/MM/DD/文件名` 写入 `UPLOAD_DIR`。切换前先为 Java 配置同一桶的只读账号，保留旧文件目录。再设置上传服务的下列环境变量并重启。

| 变量 | S3 模式要求 |
| --- | --- |
| `SUBMISSION_STORAGE` | `s3` |
| `SUBMISSION_S3_ENDPOINT` | S3 API 地址，使用 path-style，生产用 HTTPS，仅协议、主机与端口 |
| `SUBMISSION_S3_REGION` | 与 Java 一致，缺省 `us-east-1` |
| `SUBMISSION_S3_BUCKET` | 预先创建的私有桶名 |
| `SUBMISSION_S3_ACCESS_KEY`、`SUBMISSION_S3_SECRET_KEY` | 由密钥管理系统注入，账号仅需该桶 `objects/v1/*` 的 `s3:PutObject` |

S3 回执路径为 `/uploads/objects/v1/YYYY/MM/DD/文件名`，去掉 `/uploads/` 即对象键。路径供 Java 定位，下载须经过业务授权。直传写入缓冲区内容，分片在 `TEMP_DIR/merges` 校验大小和 SHA-256 后流式 PUT，单次 PUT 超时 120 秒。分片和会话仍在 `TEMP_DIR`，同一会话需回到同一 BFF，按并发数预留分片及合并临时文件空间。

配置不合法会阻止启动。S3 模式的 `MAX_FILE_SIZE` 不能超过 5 GiB。同一进程按上传会话串行合并，重叠请求会重新检查归属并返回已完成的回执。写入失败返回 503，保留分片供重试，不签回执也不回退本地。PUT 成功后若客户端断开、会话写入失败或作业未登记，可能留下未引用对象。切回 `local` 仅改变之后的写入，须保留 Java 对已有对象的读取能力。

## 接口

### `GET /health`

基础存活检查。

### `GET /readyz`

检查：

- 本地模式检查 `UPLOAD_DIR` 可写
- 两种模式均检查 `TEMP_DIR` 可写及回执密钥长度

`/readyz` 不向桶写入探测对象。请在隔离环境执行真实上传与 Java 下载验收。

### `POST /api/upload/session`

提交项目、文件名、文件类型、哈希、文件大小、分片大小和总片数，取得 `uploadId` 供续传。

### `GET /api/upload/check?uploadId=<id>&projectId=<project>&fileType=project`

返回：

```json
{
  "fileHash": "abc123",
  "uploadedChunks": [0, 1],
  "missingChunks": [2]
}
```

分片总数来自会话。

### `POST /api/upload/chunk`

`multipart/form-data` 字段：

- `uploadId`: 上传会话标识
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

成功写入后返回文件元数据和签名回执。前端在所需文件上传完成后调用 Java `/submissions` 登记业务记录。

### `POST /api/upload/merge`

JSON 请求体：

```json
{
  "uploadId": "upload_example",
  "fileHash": "abc123",
  "fileName": "game-project.zip",
  "totalChunks": 3,
  "fileType": "project",
  "projectId": 1001
}
```

成功合并后返回文件元数据和签名回执。重试已完成的会话会返回现有结果。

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
- `/readyz` 在对应目录与回执密钥检查通过后返回 `200`
- 无 Bearer Token 请求 `/api/upload/check` 返回 `401`

### 隔离 S3 验收

`npm run quality:check` 默认使用隔离临时目录并检查 S3 断连。真实写入测试只允许在独立的 `127.0.0.1` 试验实例运行。先导出上述 S3 环境变量和与 Java 测试进程共享的随机 `SUBMISSION_SMOKE_RECEIPT_SECRET`，再指定全新的清单文件。

```bash
SUBMISSION_MANIFEST="$(mktemp -d)/manifest.json" node --test test/s3.integration.test.js
```

该测试用合成 ZIP 验证直传、分片合并和重复合并。清单包含两份签名回执，按 0600 权限新建，供 Java 交叉验证。请勿打印或提交，验收后销毁隔离环境、清单和测试凭据。

### 模板作业联调

由后端 `deploy/rustfs/smoke.sh` 在隔离测试环境调用 `node scripts/template-flow.mjs`。脚本接收 `TEMPLATE_ZIP`（大于 4 MiB 且不超过 64 MiB）和 `TEMPLATE_PDF`（不超过 10 MiB）的绝对路径，由测试启动器注入回环端口、测试账号密码和临时存储凭据。它会修改测试项目 9002，验证分片、直传、两轮下载与越权拒绝、打回重交、草稿隔离和最终成绩可见性。仅可使用一次性实例，成功标记为 `Template flow PASS`。
