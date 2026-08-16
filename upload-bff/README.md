# upload-bff

Node.js BFF 上传网关服务。

当前阶段为 Phase1 基础骨架，只完成服务启动、基础中间件、健康检查、就绪检查、请求上下文和 `/api/upload/*` 占位路由，尚未进入真实上传接口实现。

## 当前状态

已完成：

- 独立 Node 服务骨架
- `Express + ESM` 启动方式
- 基础中间件：`helmet`、`cors`、`morgan`
- `requestId` 注入与响应头透传
- `Authorization` 请求头解析并挂载到 `req.auth`
- `GET /health`
- `GET /readyz`
- `/api/upload/*` 占位路由，统一返回 `501`

暂未完成：

- 分片上传
- 小文件直传
- 合并分片
- 文件校验
- 限流
- JWT/Token 真校验
- Java 回调
- 审计与补偿机制

## 目录结构

```text
upload-bff/
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
├── src/
│   ├── app.js
│   ├── index.js
│   ├── config/
│   │   └── index.js
│   ├── middleware/
│   │   ├── auth.js
│   │   ├── error-handler.js
│   │   └── request-id.js
│   ├── routes/
│   │   ├── health.js
│   │   └── upload.js
│   ├── services/
│   │   └── .gitkeep
│   └── utils/
│       ├── fs.js
│       └── logger.js
├── temp/
│   └── .gitkeep
└── uploads/
    └── .gitkeep
```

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

默认监听端口：

- `3001`

## 环境变量

参考 `.env.example`：

```env
PORT=3001
JAVA_BACKEND_URL=http://localhost:8080
UPLOAD_DIR=./uploads
TEMP_DIR=./temp
CALLBACK_TIMEOUT_MS=10000
```

说明：

- `PORT`: BFF 服务端口
- `JAVA_BACKEND_URL`: Java 后端地址；`/readyz` 会检查该配置是否存在
- `UPLOAD_DIR`: 合并后文件目录
- `TEMP_DIR`: 分片临时目录
- `CALLBACK_TIMEOUT_MS`: 后续 Java 回调用超时时间，Phase1 仅保留配置项

## 已实现接口

### `GET /health`

用途：

- 基础存活检查

成功响应示例：

```json
{
  "status": "ok",
  "service": "upload-bff",
  "time": "2026-06-18T14:09:42.425Z"
}
```

### `GET /readyz`

用途：

- 就绪检查
- 检查 `UPLOAD_DIR`
- 检查 `TEMP_DIR`
- 检查 `JAVA_BACKEND_URL` 是否配置

成功响应示例：

```json
{
  "status": "ok",
  "service": "upload-bff",
  "time": "2026-06-18T14:09:42.530Z",
  "details": [
    {
      "field": "UPLOAD_DIR",
      "path": "E:\\A study\\HTML\\GameEvaluate-frontend\\upload-bff\\uploads",
      "ok": true
    },
    {
      "field": "TEMP_DIR",
      "path": "E:\\A study\\HTML\\GameEvaluate-frontend\\upload-bff\\temp",
      "ok": true
    },
    {
      "field": "JAVA_BACKEND_URL",
      "value": "http://localhost:8080",
      "ok": true
    }
  ]
}
```

失败响应示例：

```json
{
  "status": "error",
  "message": "Service is not ready",
  "details": [
    {
      "code": "MISSING_CONFIG",
      "field": "JAVA_BACKEND_URL",
      "message": "JAVA_BACKEND_URL is required for readiness"
    }
  ],
  "requestId": "ff7872e1-ec74-4ac7-b853-7bad5b90e7f9"
}
```

### `/api/upload/*`

当前 Phase1 仅为占位路由。

任意请求都会返回：

- HTTP `501`

响应示例：

```json
{
  "status": "error",
  "message": "Upload endpoints are not implemented in Phase1",
  "details": [
    {
      "code": "UPLOAD_ENDPOINT_NOT_IMPLEMENTED",
      "path": "/api/upload/check",
      "method": "GET"
    }
  ],
  "requestId": "33a58372-fc04-4c2f-a56c-40f63f1c5870"
}
```

## 请求上下文约定

### `req.requestId`

每个请求都会自动分配 `requestId`：

- 优先使用请求头 `X-Request-Id`
- 若未传入，则服务端自动生成 UUID

响应头中会回写：

- `X-Request-Id`

日志中也会打印该值，便于排查问题。

### `req.auth`

Phase1 不做真实鉴权，只解析 `Authorization` 请求头并挂到请求上下文：

```js
req.auth = {
  present: true,
  scheme: "Bearer",
  token: "<token>",
  raw: "Bearer <token>",
};
```

后续上传接口可直接复用该上下文。

## 错误返回格式

统一错误结构：

```json
{
  "status": "error",
  "message": "Route not found",
  "details": [],
  "requestId": "..."
}
```

当前包含两类基础错误：

- 路由不存在：`404`
- 上传接口未实现：`501`

## 已接入中间件

- `helmet`
- `cors`
- `express.json()`
- `express.urlencoded()`
- `morgan`
- `requestIdMiddleware`
- `authMiddleware`
- `notFoundHandler`
- `errorHandler`

## 开发说明

当前 BFF 仅提供稳定骨架，方便后续直接扩展到 Phase B2：

计划中的后续接口包括：

- `GET /api/upload/check`
- `POST /api/upload/chunk`
- `POST /api/upload/direct`
- `POST /api/upload/merge`

建议下一阶段补充：

- 分片管理服务
- 文件校验服务
- Java 回调服务
- 限流中间件
- 上传审计日志

## 快速验证

启动服务后可手工验证：

```bash
curl http://localhost:3001/health
curl http://localhost:3001/readyz
curl http://localhost:3001/api/upload/check
```

预期：

- `/health` 返回 `200`
- `/readyz` 在未配置 `JAVA_BACKEND_URL` 时返回 `503`
- `/api/upload/check` 返回 `501`

## 与前端/后端的边界

前端 -> BFF：

- 文件流上传
- 上传进度
- 断点续传
- 合并触发

BFF -> Java：

- 后续仅回调文件元数据和上传结果

Java -> 前端：

- 继续负责业务记录、权限校验、提交历史、评分结果

## 备注

当前 README 对应的是 Phase1 骨架实现，而不是完整上传网关能力。
如果后续进入 Phase B2/B3，需要同步更新本文件中的接口、配置项和联调说明。
