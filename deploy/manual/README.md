# 手动部署（容器内构建 + upload-bff）

这个目录保留“前端 build 在 Docker 内执行”的部署方式，并带上独立的 Node.js 上传 BFF。它不消费 CI 的 `build-output` artifact，适合无 CD 环境、上传功能需要自带 BFF 的场景，或作为 CD 不可用时的备选方案。

> **当前状态（2026-12-23）**：CD 的 self-hosted runner 已废弃且暂无替代 runner，自动 CD 与 `workflow_dispatch` 回滚当前不可执行；`deploy/manual` 是当前可用的发布/回滚路径之一（另一条是 `deploy/cd` + 已验证 CI artifact，见 `docs/operations/release-rollback.md` 5.3）。`deploy/cd` 与 `deploy/manual` 互斥，不能在同一宿主机并行。

> 与 `deploy/cd` 互斥：两套 compose 共用镜像名 `gameevaluate-frontend:latest`、容器名 `gameevaluate-frontend` 和宿主机端口 `8999`，同一宿主机不能同时运行。切换前先确认并停止另一套（`docker compose down --remove-orphans`）。
>
> 发布/回滚的完整步骤和产物兼容关系见 [docs/operations/release-rollback.md](../../docs/operations/release-rollback.md)。

## 选择作业存储

**使用本地文件**时，默认的 `gameevaluate-upload-data` 是 Compose 命名卷，Java 后端的默认宿主机目录与它相互独立。部署前请将同一份原件存储以只读方式挂载给 Java，并让 `AI_SUBMISSION_UPLOAD_DIR` 指向容器内的挂载点。两端各自的默认路径不会自动共享文件。请通过授权下载验证挂载。

### 可选的 S3 存储

默认写本地卷。若使用后端仓库 `deploy/rustfs` 初始化的同机私有桶，先升级 Java 并保留旧文件读取，再将下方命令用于部署与以后每次重建。先按下一节准备业务 `.env`。仅向 BFF 注入写入账号，Nginx 只接收模板使用的 `NGINX_*` 变量。

```bash
cd deploy/manual
docker compose --env-file .env --env-file "$HOME/.gameeval-storage/writer.env" \
  -f docker-compose.yml -f compose.rustfs.yml up -d --build
```

内置 RustFS 全量切换前，可在共同父目录运行 `python3 GameEvalSys-Backend/deploy/rustfs/preflight.py` 检查两端配置。先按后端手册设置 `STORE_DIR` 和只读账号。

后端执行 `deploy/docker-single/migrate.sh all` 全量验收并切换后，在上面的 `up` 前增加 `-f compose.objects-only.yml`，解除原件卷挂载并保留临时卷。旧卷作为回退备份，不要使用 `down -v`。完整步骤见后端 `deploy/rustfs/README.md`。

外部 S3 使用相同变量和单独的写入凭据，去掉 `-f compose.rustfs.yml`。详见 [BFF 存储配置](../../upload-bff/README.md)。新写入不依赖本地原文件卷，分片和会话仍依赖临时卷。保留历史卷，勿让 Nginx 直接公开文件。重建后用合成文件完成提交和授权下载，`/readyz` 不探测桶权限。

## 用法

```bash
cd deploy/manual
cp .env.template .env   # 复制后按需修改 Nginx、Java 后端、BFF 与回执配置
# 编辑 .env（不要提交到版本库），至少确认：
#   NGINX_BACKEND_UPSTREAM、NGINX_UPLOAD_BFF_UPSTREAM、CORS_ORIGIN、
#   AUTH_MODE、JWT_SECRET、FILE_RECEIPT_SECRET（>=32 字符，随机生成且与其它环境不同）
docker compose up -d --build --remove-orphans
```

宿主机端口：

- `8999 -> 80`：前端 Nginx（`/` 静态资源 + `/api/v1/` 代理到 Java 后端 + `/api/upload/` 代理到 BFF）
- `3001 -> 3001`：`gameevaluate-upload-bff`

数据卷：`gameevaluate-upload-data`（`/app/uploads`）、`gameevaluate-upload-temp`（`/app/temp`）。卷中可能包含用户上传文件，**不要删除卷或执行 `docker compose down -v`**，除非已确认备份且获授权。

## 构建与运行

- `deploy/manual/Dockerfile`：构建阶段基于 `node:20-alpine` 执行 `npm ci` 与 `npm run build`（默认使用 `registry.npmmirror.com`，可按需改源）；运行时基于 `nginx:1.28-alpine`，拷贝 `deploy/manual/nginx.conf` 模板与构建出的 `/app/deploy/dist`。
- [上传网关镜像](../../upload-bff/Dockerfile)以 `upload-bff/` 为构建上下文。镜像当前使用 Node 20，而[锁文件](../../upload-bff/package-lock.json)中的 `file-type` 要求 Node 22 及以上。发布前请在目标镜像上核实安装、启动和文件格式校验。本地 Node 24 的测试结果不能证明该镜像兼容。
- Dockerfile 内注释保留了“直接使用本地 `deploy/dist`、不在 Docker 内 build”的备选方式：注释构建阶段相关行与 `COPY --from=build`，启用 `COPY deploy/dist /usr/share/nginx/html`。使用该方式时必须先在本地执行 `npm ci && npm run build`，且产物应与当前部署代码一致。
- 手动部署**不会生成/校验 `build-meta.json`**（`npm run build` 不写该文件）；版本由部署时仓库检出的 commit 与重新构建的产物确定。需要与 CD 相同的 SHA/元数据追溯时，可改用 `deploy/cd` + CI artifact，或在构建阶段显式增加 `npm run ci:write-build-meta`（需自行修改 Dockerfile，当前模板未包含）。

## 环境变量（`.env`）

`deploy/manual/.env.template` 同时提供 Nginx 与 BFF 变量，当前包含：

- Nginx：`NGINX_LISTEN_PORT`、`NGINX_SERVER_NAME`、`NGINX_REAL_IP_*`、`NGINX_KEEPALIVE_TIMEOUT`、`NGINX_SERVER_TOKENS`、`NGINX_GZIP*`、`NGINX_CLIENT_MAX_BODY_SIZE`（`600m`）、`NGINX_BACKEND_UPSTREAM`（模板默认 `http://host.docker.internal:8080`）、`NGINX_UPLOAD_BFF_UPSTREAM`（默认 `http://gameevaluate-upload-bff:3001`）、`NGINX_PROXY_*`、`NGINX_UPLOAD_PROXY_TIMEOUT`（`3600s`）。
- BFF：`PORT`、`JAVA_BACKEND_URL`、`JAVA_CALLBACK_PATH`、`UPLOAD_DIR`、`TEMP_DIR`、`CALLBACK_QUEUE_FILE`、`MAX_FILE_SIZE`、`DIRECT_UPLOAD_LIMIT`、`CHUNK_SIZE`、`RATE_LIMIT_WINDOW_MS`、`RATE_LIMIT_MAX`、`AUTH_MODE`、`JWT_SECRET`、`CORS_ORIGIN`、`CALLBACK_TIMEOUT_MS`。

**部署前填写回执密钥**，并核对模板中的签发方、接收方和有效期。

```env
# 文件回执签名密钥：随机生成，至少 32 字符；与 JWT_SECRET 分开生成，只存宿主机/密钥管理
FILE_RECEIPT_SECRET=<replace-with-random-secret-at-least-32-chars>
FILE_RECEIPT_TTL_SECONDS=1800
FILE_RECEIPT_ISSUER=upload-bff
FILE_RECEIPT_AUDIENCE=game-evaluate-backend
```

说明：

- BFF 在 `POST /api/upload/direct` 与 `/api/upload/merge` 成功后会签发 `fileReceipt`。若 `FILE_RECEIPT_SECRET` 缺失或短于 32 字符，签发会抛 `503 FILE_RECEIPT_SECRET_INVALID`，前端提交链路中断（旧版 Java/前端若不需要回执，也不应依赖该失败行为）。
- `AUTH_MODE=required`（默认）要求所有 `/api/upload/*` 请求携带 `Authorization: Bearer <token>`；`JWT_SECRET` 留空时仅校验 Bearer token 是否存在，建议生产配置与 Java 后端一致的密钥以校验 JWT，并确保 `userId`/`id`/`sub` 可提取。
- `CORS_ORIGIN` 应为浏览器实际访问的前端源（例如 `http://<host>:8999`），不要留默认 `http://localhost:8999` 用于生产。
- `JAVA_BACKEND_URL`、`JAVA_CALLBACK_PATH`、`CALLBACK_QUEUE_FILE`、`CALLBACK_TIMEOUT_MS` 仅旧 callback 兼容代码使用；当前主链路为“BFF 落盘返回元数据/回执 → 前端调用 Java `/submissions`”。
- `.env` 与其中的所有密钥不得提交到仓库；`deploy/.gitignore` 已忽略 `.env`。`.env.template` 仅保留占位符/默认值。

## 验证

```bash
# 容器与端口
docker compose ps
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8999/
curl -fsS http://127.0.0.1:3001/health
curl -fsS http://127.0.0.1:3001/readyz

# SPA 回退（history 模式）
curl -fsS -o /dev/null -w '%{http_code} %{content_type}\n' http://127.0.0.1:8999/admin/project

# 上传代理是否到达 BFF（无 token 时应为 401，而不是返回 SPA HTML）
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' 'http://127.0.0.1:8999/api/upload/check?uploadId=x'

# 后端代理（路径经 rewrite 去掉 /api/v1 前缀）
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8999/api/v1/auth/routes
```

注意：`try_files $uri $uri/ /index.html` 会让不存在的路径（包括 `/api/upload/` 未命中代理时）返回 `index.html`（200、`text/html`）；验证代理/资源是否真正生效要看状态码 + Content-Type + 响应内容，不能只看 200。

## 回滚（手动部署）

手动部署没有 artifact 切换入口，回滚 = 回到上一已验证 commit 重新构建/启动：

1. 确认目标 commit（曾通过 CI/人工验证，且与当前 `deploy/manual/.env` 兼容）。
2. 在**独立目录**检出目标 commit（如 `git worktree add /opt/gameevaluate-manual-<sha> <sha>` 或单独 clone），复制当前的 `deploy/manual/.env`（不要提交/外传），避免直接切换共享工作树影响他人。
3. 在目标 commit 的 `deploy/manual` 下执行 `docker compose up -d --build --remove-orphans`；如果使用 Dockerfile 的“本地 dist”备选方式，则在目标 commit 上 `npm ci && npm run build` 后再构建镜像。
4. 验证：`docker compose ps`、`curl` 首页与已加载的 JS/CSS 资源（比对内容/hash）、`/health`、`/readyz`、登录与关键路由；若上传功能受影响，确认 `FILE_RECEIPT_SECRET` 与 BFF 版本匹配。
5. 保留回滚前镜像/产物备份（如 `docker tag gameevaluate-frontend:latest gameevaluate-frontend:before-rollback-<时间>`）以便再次切换。

更完整的回滚矩阵、隔离演练步骤与发布检查清单见 [docs/operations/release-rollback.md](../../docs/operations/release-rollback.md)。
