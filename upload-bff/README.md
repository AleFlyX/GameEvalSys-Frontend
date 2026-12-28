# GameEvalSys 上传网关

[前端首页](../README.md) · [本地启动](#本地启动) · [文件存储](#文件存储) · [上传接口](#上传接口) · [上传时序图](FLOW.md) · [故障排查](#故障排查) · [测试](#测试)

`upload-bff` 是独立的 Node.js / Express 服务。它校验上传身份与文件内容，把文件写入本地目录或私有 S3 兼容桶（包括 RustFS），再向浏览器签发文件回执。**作业要等 Java 服务接受 `POST /submissions` 后才算提交成功。**

## 本地启动

使用 Node.js 24 和 npm。虽然 [package.json](package.json) 的 `engines` 允许 Node 20.19，但[锁文件](package-lock.json) 中的 `file-type` 要求 Node.js 22 及以上。

在前端仓库根目录执行首次安装。已有 `upload-bff/.env` 时保留现有配置。

```bash
cd upload-bff
npm ci
cp -n .env.example .env
```

在 `upload-bff/.env` 中填写以下配置，或通过服务进程的环境变量注入。两把密钥相互独立，各自与 Java 后端的同名变量一致。请勿提交 `.env` 或把密钥写入 `VITE_*`。

| 配置 | 联调要求 |
| --- | --- |
| `AUTH_MODE`、`JWT_SECRET` | 保持 `required`，配置 Java 签发访问令牌的密钥。网关验证 JWT，从 `userId`、`id` 或 `sub` 识别上传者 |
| `FILE_RECEIPT_SECRET` | 独立随机密钥，至少 32 字符。Java 在提交作业时用它验证文件回执 |
| `UPLOAD_DIR` | 默认 `./uploads`，本地模式下须与 Java 的 `AI_SUBMISSION_UPLOAD_DIR` 指向同一份文件。建议使用绝对路径 |
| `TEMP_DIR` | 默认 `./temp`，存放上传会话、分片和临时合并文件，两种存储模式都需要可写 |

保存配置后在 `upload-bff/` 启动开发服务。修改环境变量后重启进程。

```bash
npm run dev
```

在另一个终端检查默认端口。前两项应返回 HTTP 200。最后一项未携带访问令牌，在默认鉴权模式下应返回 401。

```bash
curl -i http://localhost:3001/health
curl -i http://localhost:3001/readyz
curl -i http://localhost:3001/api/upload/check
```

`/health` 检查进程存活。`/readyz` 检查临时目录、回执密钥长度，以及本地模式下的上传目录。它不验证访问令牌密钥、Java 服务连通性或桶权限。最后请用隔离账号上传一份测试作业，再从提交记录下载原件。

## 运行配置

完整模板见 [.env.example](.env.example)，默认值见 [config/index.js](src/config/index.js)。`npm start` 以普通模式运行服务，不监听文件改动。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `PORT`、`CORS_ORIGIN` | `3001`、`http://localhost:5173` | 开发时 Vite 将 `/api/upload` 原样代理至该端口 |
| `MAX_FILE_SIZE` | `524288000`（500 MiB） | 单个文件上限 |
| `DIRECT_UPLOAD_LIMIT` | `10485760`（10 MiB） | 直传上限，前端 `VITE_DIRECT_UPLOAD_LIMIT` 应小于或等于此值 |
| `CHUNK_SIZE` | `5242880`（5 MiB） | 允许的最大分片大小。前端 `VITE_UPLOAD_CHUNK_SIZE` 默认为 4 MiB |
| `RATE_LIMIT_MAX`、`RATE_LIMIT_WINDOW_MS` | `60`、`60000` | 按 IP 在时间窗口内限制上传请求数，每个分片都计入 |
| `FILE_RECEIPT_TTL_SECONDS` | `1800` | 文件回执有效期，单位为秒 |
| `FILE_RECEIPT_ISSUER`、`FILE_RECEIPT_AUDIENCE` | `upload-bff`、`game-evaluate-backend` | 改动后同步更新 Java 端对应配置 |

`JAVA_BACKEND_URL`、`JAVA_CALLBACK_PATH`、`CALLBACK_QUEUE_FILE` 和 `CALLBACK_TIMEOUT_MS` 仅供旧回调代码使用。当前前端直接向 Java 提交回执，旧失败队列没有自动重放消费者。

## 文件存储

### 本地目录

`SUBMISSION_STORAGE=local` 是默认配置。相对路径从 `upload-bff/` 解析，回执中的 `/uploads/YYYY/MM/DD/文件名` 对应 `UPLOAD_DIR` 下的日期目录。Java 下载和 AI 评分共用读取逻辑，即使关闭 AI，下载仍需读取原件。在不同容器运行时，给 Java 挂载同一份上传目录并授予只读权限。

### RustFS 或其他 S3 兼容存储

先创建私有桶，为 Java 配置 `SUBMISSION_STORAGE=s3` 和仅有 `s3:GetObject` 权限的账号，保留旧文件目录。再按下表配置并重启 BFF。两端使用不同的访问凭据。

| 变量 | S3 模式要求 |
| --- | --- |
| `SUBMISSION_STORAGE` | `s3` |
| `SUBMISSION_S3_ENDPOINT` | S3 API 根地址，只包含协议、主机与端口，使用 path-style。跨不可信网络使用 HTTPS |
| `SUBMISSION_S3_REGION` | 与 Java 一致，缺省 `us-east-1` |
| `SUBMISSION_S3_BUCKET` | 与 Java 使用同一个私有桶 |
| `SUBMISSION_S3_ACCESS_KEY`、`SUBMISSION_S3_SECRET_KEY` | 由密钥管理系统注入，BFF 账号仅需该桶 `objects/v1/*` 的 `s3:PutObject` |

- **寻址**　回执路径为 `/uploads/objects/v1/YYYY/MM/DD/文件名`，去掉 `/uploads/` 即对象键。浏览器通过 Java 按提交记录授权下载，无需访问桶。
- **容量与路由**　S3 配置不合法或 `MAX_FILE_SIZE` 超过 5 GiB 会阻止启动。直传从内存写入，分片在 `TEMP_DIR/merges` 合并并校验大小和 SHA-256 后流式 PUT，单次 PUT 超时 120 秒。按并发量同时预留分片及合并文件空间，同一会话需回到同一 BFF 实例。
- **失败处理**　PUT 失败返回 503，保留分片供重试，不签发回执，也不会回退到本地。PUT 成功后若客户端断开、会话写入失败或作业未登记，可能留下未引用对象。
- **回退**　切回 `local` 只改变后续写入。保留 Java 对已有对象的读取能力，确认 Java 允许接收本地回执（`SUBMISSION_LEGACY_STORAGE=local`）且能读取本地文件。历史附件迁移和回退顺序见后端仓库的 `deploy/rustfs/README.md`。

## 上传接口

所有上传请求使用 `/api/upload` 前缀并携带 Bearer 访问令牌。接口实现见 [routes/upload.js](src/routes/upload.js)，调用方见 [transferSubmissionFile.js](../src/pages/normal/submission/transferSubmissionFile.js)。

文件元数据包含 `projectId`（字符串）、`fileName`（原始文件名）、`fileType` 和 `fileHash`（整个文件的 SHA-256 小写十六进制）。`project` 接受 ZIP、RAR、7z，`ppt` 接受 PPT、PPTX、PDF。网关对直传文件和第 0 片检查文件签名，PPTX 按 ZIP、PPT 按 OLE 复合文档检查。

### 直传

`POST /direct` 使用 `multipart/form-data` 发送 `file` 和文件元数据。可省略 `fileName` 和 `fileHash`，网关会使用上传文件名并计算摘要。若传入摘要，必须与实际文件匹配。

### 分片与续传

| 顺序 | 请求 | 输入与结果 |
| --- | --- | --- |
| 1 | `POST /session` | JSON 发送文件元数据及字节数 `fileSize`、`chunkSize` 和片数 `totalChunks`。片数等于文件大小除以分片大小向上取整。返回 201、`uploadId` 和分片进度 |
| 2 | `GET /check` | 查询参数为 `uploadId`、`projectId`、`fileType`。响应含 `uploadId`、`fileHash`、`uploadedChunks`、`missingChunks`、`totalChunks` 和 `state` |
| 3 | `POST /chunk` | 用 `multipart/form-data` 发送文件元数据、`uploadId`、`chunk`、从 0 开始的 `index` 和 `totalChunks`。建议附上分片 SHA-256 `chunkHash`。响应中的 `uploadedChunks` 给出已上传索引 |
| 4 | `POST /merge` | 用 JSON 发送 `uploadId`。若同时发送文件元数据或 `totalChunks`，须与会话一致。合并时校验完整文件大小与摘要，成功后删除分片 |

同一用户重新请求 `/session` 时，如果项目、文件元数据、大小和分片布局相同，可复用 `created` 或 `uploading` 状态的会话。只补传缺失分片。同一进程内对相同 `uploadId` 的合并请求串行执行，已合并的会话返回已保存的结果。

### 回执与作业登记

`/direct` 和 `/merge` 成功时返回文件元数据、`uploadId`、`fileReceipt` 与 `receiptExpiresAt`。对本人的已完成会话，`POST /receipt` 接受含 `uploadId` 的 JSON，回执仍有效时返回原结果，过期后重新签发。当前网页在回执过期时提示重新上传。

浏览器按[作业提交规则](../src/domain/submissionFiles.js) 将项目文件的回执放入 `fileReceipt`，答辩材料的回执放入 `pptReceipt`，再调用 Java `POST /submissions`。重交会替换整份作业，未附选交材料会清除旧附件引用。

## 故障排查

优先查看响应的 `details[].code` 与 `requestId`，不要分享令牌、回执或完整请求头。

| 现象 | 检查与处理 |
| --- | --- |
| 401 | 检查登录是否有效、代理是否转发 Authorization，以及 Java 与 BFF 的 `JWT_SECRET` 是否一致 |
| 400 `INVALID_CHUNK_LAYOUT` | 检查前端分片大小、总片数与网关 `CHUNK_SIZE` 上限 |
| 404 `UPLOAD_SESSION_NOT_FOUND` | 确认会话归属、实例路由与 `TEMP_DIR` 持久化 |
| 413 或 429 | 分别检查文件大小与代理请求体限制，或等待限流窗口结束再续传 |
| 503 `FILE_RECEIPT_USER_UNAVAILABLE` | 保持 `AUTH_MODE=required` 并配置 `JWT_SECRET`。缺少密钥时即使携带 Bearer 头也无法识别已验证用户 |
| 503 `FILE_RECEIPT_SECRET_INVALID` | 确认回执密钥已注入且不少于 32 字符 |
| 503 `SUBMISSION_STORAGE_UNAVAILABLE` | 检查桶、端点、区域和写权限，恢复后重试合并 |

## 测试

在 `upload-bff/` 执行。前端仓库根目录的质量检查不运行网关的 Node 测试。

```bash
npm test
npm run quality:check
```

`npm test` 使用 Node 测试运行器。`npm run quality:check` 依次执行语法检查、ESLint 和测试。

### 隔离 S3 验收

`npm run quality:check` 默认使用隔离临时目录并检查 S3 断连。真实写入测试只允许在独立的 `127.0.0.1` 试验实例运行。先导出上述 S3 环境变量和与 Java 测试进程共享的随机 `SUBMISSION_SMOKE_RECEIPT_SECRET`，再指定全新的清单文件。

```bash
SUBMISSION_MANIFEST="$(mktemp -d)/manifest.json" node --test test/s3.integration.test.js
```

该测试用合成 ZIP 验证直传、分片合并和重复合并。清单包含两份签名回执，按 0600 权限新建，供 Java 交叉验证。请勿打印或提交，验收后销毁隔离环境、清单和测试凭据。

### 模板作业联调

由后端 `deploy/rustfs/smoke.sh` 在隔离测试环境调用 `node scripts/template-flow.mjs`。脚本接收 `TEMPLATE_ZIP`（大于 4 MiB 且不超过 64 MiB）和 `TEMPLATE_PDF`（不超过 10 MiB）的绝对路径，由测试启动器注入回环端口、测试账号密码和临时存储凭据。它会修改测试项目 9002，验证分片、直传、两轮下载与越权拒绝、打回重交、草稿隔离和最终成绩可见性。仅可使用一次性实例，成功标记为 `Template flow PASS`。
