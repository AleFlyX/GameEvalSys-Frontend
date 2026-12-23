# 部署目录说明

本目录包含两套**互斥**的 Docker Compose 部署方式，以及 runner 权限建议。发布/回滚的完整步骤、构建产物与部署配置兼容关系见 [docs/operations/release-rollback.md](../docs/operations/release-rollback.md)。

> **当前状态（2026-12-23）**：CD 的 self-hosted runner 已废弃且暂无替代 runner，`.github/workflows/cd.yml` 当前不可执行（触发会排队，且未在真实 runner 验证）。当前发布/回滚请走手工路径：`deploy/cd` + 已验证 CI artifact（见 `docs/operations/release-rollback.md` 5.3）或 `deploy/manual`（见 [deploy/manual/README.md](manual/README.md)）。runner 恢复后按 `docs/dev/ci-cd-alignment.md` §8 先做非生产验证再启用 CD。

| 目录 | 定位 | 是否在容器内构建前端 | 是否包含 upload-bff | 宿主机端口 | 环境文件 |
| --- | --- | --- | --- | --- | --- |
| [deploy/cd](cd) | CI 产物 + Nginx；用于 GitHub Actions CD 与手工部署 CI 产物 | 否（只拷贝 `deploy/cd/dist`） | 否（Nginx 无 `/api/upload/` 代理） | `8999 -> 8080` | 宿主机固定路径 `/opt/gameevaluate-cd/.env`（由 compose `env_file` 引用） |
| [deploy/manual](manual) | 容器内执行 `npm ci && npm run build` + 独立上传 BFF | 是（`node:20-alpine` 构建阶段） | 是（`gameevaluate-upload-bff:3001`，Nginx 代理 `/api/upload/`） | `8999 -> 80`、`3001 -> 3001` | `deploy/manual/.env`（同时提供 Nginx 与 BFF 变量） |

> 两套部署共用镜像名 `gameevaluate-frontend:latest`、容器名 `gameevaluate-frontend` 和宿主机端口 `8999`，**同一宿主机不能同时运行**。切换部署方式前先停止并移除另一套容器（`docker compose down --remove-orphans`，仅限确认目标后再执行）。

## 目录内容

- `deploy/cd/`：`Dockerfile`（`nginxinc/nginx-unprivileged:1.29-alpine`，仅拷贝预构建 `deploy/cd/dist` 与 nginx 模板）、`docker-compose.yml`（含 `org.opencontainers.image.revision` 等部署溯源标签）、`nginx.conf`、`.env.template`、`README.md`。详细自动/手工流程与回滚入口见 [deploy/cd/README.md](cd/README.md)。
- `deploy/manual/`：`Dockerfile`（Node 20 构建阶段 + `nginx:1.28-alpine` 运行时）、`docker-compose.yml`（`gameevaluate-frontend` + `gameevaluate-upload-bff`，含持久化卷）、`nginx.conf`（含 `/api/upload/` 代理与 `client_max_body_size`）、`.env.template`、`README.md`。详见 [deploy/manual/README.md](manual/README.md)。
- `deploy/dist/`：`npm run build` 的输出（`vite.config.js` 的 `outDir`），**被 `.gitignore` 忽略**，不提交；CI 将其作为 `build-output` artifact 上传。
- `deploy/cd/dist/`：CD 下载 artifact 的目标目录，同样被 gitignore；`deploy/cd/Dockerfile` 直接拷贝它，缺失会导致构建失败。
- `deploy/runner-permission-guide.md`：self-hosted runner 以专用用户运行、Docker 权限、`/opt/gameevaluate-cd/.env` 与部署目录权限建议。
- `deploy/.gitignore`：忽略 `deploy/.env` 等本机敏感文件；`.env.template` 仅含占位符/默认值。

## 构建产物与版本追溯

- 前端产物是静态文件（`index.html` + 带 hash 的 `assets/`），**与运行环境无关**；`VITE_*` 在构建期注入，改变 `VITE_*` 必须重新构建，不能复用旧产物。
- CI（`ci.yml`）在可信 `main` 的 `push`/手动触发时生成 `deploy/dist/build-meta.json` 并校验，再上传 `build-output` artifact（保留 30 天）；PR 只跑质量门禁，不生成可部署产物。
- CD（`cd.yml`，**当前 runner 已废弃、不可执行，配置保留待恢复，未在真实 runner 验证**）的目标行为：按 CI run 的 `head_sha` 检出部署配置与产物，校验 `git HEAD == build-meta.json.commitSha == CI run head_sha`、`repository`、`ref=refs/heads/main`、`runId` 一致后才执行 `docker compose up -d --build --remove-orphans`，并校验运行容器标签 `org.opencontainers.image.revision`；部署记录写入 Step Summary 与宿主机 `/opt/gameevaluate-cd/deploy-history/YYYYMMDDTHHMMSSZ-<sha前12位>.json`（目录不可写时仅 warning）。手工部署 `deploy/cd` 时同样可用 `DEPLOY_COMMIT_SHA`/`DEPLOY_RUN_ID` 注入标签。
- 镜像名保持 `gameevaluate-frontend:latest`（未改为 SHA tag，兼容既有脚本）；版本识别依赖容器标签、`build-meta.json`、部署历史与 CI run，不要用 `latest` 判断版本。
- 手动部署（`deploy/manual`）在容器内构建，不生成/校验 `build-meta.json`；版本由部署时检出的 commit 与重新构建的产物确定，回滚需回到上一已验证 commit 重新构建或按 Dockerfile 注释使用本地 `deploy/dist`（详见 `docs/operations/release-rollback.md`）。

## 快速命令

```bash
# CD 方式（使用 CI 产物；正常由 CD workflow 执行，当前 runner 不可用，需手工按 release-rollback 5.3 准备 deploy/cd/dist）
# 准备：/opt/gameevaluate-cd/.env 存在；deploy/cd/dist 已由 CD 下载或手工放入（含 index.html/assets/build-meta.json）
cd deploy/cd
DEPLOY_COMMIT_SHA=<40位SHA> DEPLOY_RUN_ID=<CI_RUN_ID> \
  docker compose up -d --build --remove-orphans

# manual 方式（容器内构建 + 上传 BFF；当前可用）
cd deploy/manual
cp .env.template .env   # 按需修改，勿提交；补充 FILE_RECEIPT_SECRET 等
docker compose up -d --build --remove-orphans
```

自动部署与回滚（runner 恢复后可用；**当前不要触发**）：

```bash
# 仅 runner 在线且 F02 已合并且 production environment 保护配置完成后使用
gh workflow run cd.yml --ref main
gh workflow run cd.yml --ref main -f run_id=<上一已验证的 CI run id> -f commit_sha=<期望的完整 40 位 SHA>
```

CD 会重新校验该 run（可信仓库、`push`、`main`、`success`、`head_repository` 为可信仓库）并下载对应 artifact；**F02 合并前的历史 CI run 不含 `build-meta.json`，CD 会拒绝部署**，这类版本只能按 manual 方式重新构建或先回滚代码再走 CI。当前 runner 不可用期间，用 `gh run download <run_id> -n build-output -D <dir>` + `node scripts/ci/verify-build-meta.mjs` 手工取用已验证 artifact（命令见 `docs/operations/release-rollback.md` 5.3）。

## nginx 配置项

各子目录的 `.env.template` 会通过 compose `env_file` 注入容器，由官方 nginx 镜像启动时渲染 `/etc/nginx/templates/default.conf.template`（源文件 `deploy/{cd,manual}/nginx.conf`）。nginx 模板引用的变量：

- 公共：`NGINX_LISTEN_PORT`、`NGINX_SERVER_NAME`、`NGINX_REAL_IP_FROM`、`NGINX_REAL_IP_HEADER`、`NGINX_REAL_IP_RECURSIVE`、`NGINX_KEEPALIVE_TIMEOUT`、`NGINX_SERVER_TOKENS`、`NGINX_GZIP`、`NGINX_GZIP_TYPES`、`NGINX_GZIP_MIN_LENGTH`、`NGINX_BACKEND_UPSTREAM`、`NGINX_PROXY_CONNECT_TIMEOUT`、`NGINX_PROXY_SEND_TIMEOUT`、`NGINX_PROXY_READ_TIMEOUT`
- manual 额外：`NGINX_CLIENT_MAX_BODY_SIZE`、`NGINX_UPLOAD_BFF_UPSTREAM`、`NGINX_UPLOAD_PROXY_TIMEOUT`
- manual 的 BFF 变量：`PORT`、`JAVA_BACKEND_URL`、`JAVA_CALLBACK_PATH`、`UPLOAD_DIR`、`TEMP_DIR`、`CALLBACK_QUEUE_FILE`、`MAX_FILE_SIZE`、`DIRECT_UPLOAD_LIMIT`、`CHUNK_SIZE`、`RATE_LIMIT_WINDOW_MS`、`RATE_LIMIT_MAX`、`AUTH_MODE`、`JWT_SECRET`、`CORS_ORIGIN`、`CALLBACK_TIMEOUT_MS` 以及回执签发所需的 `FILE_RECEIPT_SECRET`/`FILE_RECEIPT_TTL_SECONDS`/`FILE_RECEIPT_ISSUER`/`FILE_RECEIPT_AUDIENCE`（后四项在 `upload-bff/.env.example` 中定义，`deploy/manual/.env.template` 当前未包含）。

注意事项：

- 模板变量的值必须完整匹配 `nginx.conf` 中出现的 `${...}`，不要随意删减；改后端地址、监听端口、真实客户端 IP 信任源或上传代理时，编辑对应目录的 `.env`（从 `.env.template` 复制），修改后需重新创建容器生效。
- `deploy/cd` 的 `env_file` 固定为 `/opt/gameevaluate-cd/.env`，由 CD runner 宿主机维护；不要提交到仓库。`deploy/manual` 使用 `deploy/manual/.env`。
- `deploy/cd` 不含 `/api/upload/` 代理与 BFF：若启用作业提交上传，需改用 `deploy/manual` 或另行部署并代理 BFF（当前 `deploy/cd/nginx.conf` 不会转发 `/api/upload/`，请求会落到 SPA 的 `index.html`）。
- `deploy/manual/.env.template` 缺少 `FILE_RECEIPT_SECRET` 等回执配置；BFF 签发文件回执时要求 `FILE_RECEIPT_SECRET` 至少 32 字符，否则 direct/merge 返回 503 `FILE_RECEIPT_SECRET_INVALID`。部署前必须在 `.env` 中补充随机密钥（只放宿主机，不入库）。
- `package.json`/`package-lock.json` 的基础设施变更（Node 版本、锁文件源、脚本）见 `docs/dev/ci-baseline.md`（由 `frontend-infra` 输出）；本目录文档不重复其细节。

## 镜像与 npm 源

若拉取 Docker 镜像缓慢，请修改 Docker 镜像源或手动提前下载：

```text
node:20-alpine
nginx:1.28-alpine
nginxinc/nginx-unprivileged:1.29-alpine
```

若 `npm ci` 缓慢，可在 Dockerfile 中切换 npm 源（手动部署 `deploy/manual/Dockerfile` 默认使用 `https://registry.npmmirror.com`）：

```dockerfile
# 官方源
# RUN npm config set registry https://registry.npmjs.org/

# 腾讯云
RUN npm config set registry https://mirrors.cloud.tencent.com/npm/

# 华为云
RUN npm config set registry https://mirrors.huaweicloud.com/repository/npm/
```

- 仅调试时可将 `npm ci` 换成 `npm install`；正式部署保持 `npm ci`。
- 修改 Dockerfile 时注意不要破坏 `deploy/cd` 的“仅拷贝产物”与 `deploy/manual` 的“容器内构建”两种流程。

## 发布前/回滚

- 发布检查清单、产物与配置兼容矩阵、回滚到上一已验证产物的可执行步骤、隔离环境演练记录：见 [docs/operations/release-rollback.md](../docs/operations/release-rollback.md)。
- runner 用户与 `.env` 权限加固：见 [deploy/runner-permission-guide.md](runner-permission-guide.md)。
- CD 自动/手工流程细节：见 [deploy/cd/README.md](cd/README.md)。
- manual 部署细节：见 [deploy/manual/README.md](manual/README.md)。
